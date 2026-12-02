import { DatabaseService, AppDuration, MouseTotals } from './db';
import { dayRangeBucket, dayRangeUnix, formatDuration, localDateStr } from './time';
import { getKeyName, modifierText } from './keyNames';

/** 高频组合键统计。 */
export interface HotkeyStat {
  name: string;
  count: number;
}

export type FindingCategory = '专注' | '作息' | '健康' | '工具';

/** 带类别的建议条目，用于报告按类别分组展示。 */
export interface FindingItem {
  category: FindingCategory;
  text: string;
}

export interface TopAppItem {
  exe: string;
  totalSec: number;
  /** 占 Top5 总时长的比例（0~1）。 */
  share: number;
}

export interface AnalysisResult {
  periodLabel: string;
  activeSeconds: number;
  totalKeys: number;
  totalClicks: number;
  /** 滚轮圈数（120 增量 = 1 圈）。 */
  wheel: number;
  /** 鼠标移动距离（像素）。 */
  distancePx: number;
  switchCount: number;
  switchesPerActiveHour: number;
  focusMaxSeconds: number;
  firstInputTime: string | null;
  lastInputTime: string | null;
  lockCount: number;
  /** 23 点后（含 0-5 点）的活跃秒数。 */
  lateNightSeconds: number;
  efficiencyScore: number;
  scoreGrade: string;
  topApps: string[];
  topAppItems: TopAppItem[];
  hotkeys: HotkeyStat[];
  findings: string[];
  suggestions: string[];
  suggestionItems: FindingItem[];
}

const CATEGORY_ORDER: FindingCategory[] = ['专注', '作息', '健康', '工具'];

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function timeText(date: Date | null): string | null {
  return date ? `${pad2(date.getHours())}:${pad2(date.getMinutes())}` : null;
}

function scoreGradeOf(score: number): string {
  if (score >= 80) return '优秀';
  if (score >= 60) return '良好';
  if (score >= 40) return '一般';
  return '偏低';
}

/** 像素 → 米（96 DPI，与前端 formatDistance 口径一致）。 */
function distanceText(px: number): string {
  const meters = (px / 96) * 0.0254;
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${Math.round(meters)} 米`;
}

/** Markdown 表格单元格转义，避免值中的 | 破坏表格。 */
function cell(value: string): string {
  return value.replace(/\|/g, '\\|');
}

export function analyzeRules(
  periodLabel: string,
  activeSeconds: number,
  totalKeys: number,
  totalClicks: number,
  switchCount: number,
  focusMaxSeconds: number,
  firstInput: Date | null,
  lastInput: Date | null,
  lockCount: number,
  topApps: AppDuration[],
  lateNightSeconds: number,
  wheel = 0,
  distancePx = 0,
  hotkeys: HotkeyStat[] = [],
): AnalysisResult {
  const activeHours = activeSeconds / 3600;
  const switchesPerHour = activeHours > 0.1 ? switchCount / activeHours : 0;
  const keysPerHour = activeHours > 0.1 ? totalKeys / activeHours : 0;

  const switchPenalty = Math.max(0, switchesPerHour - 30) * 1.2;
  const intensityBonus = Math.min(15, keysPerHour / 400);
  const focusBonus = Math.min(15, (focusMaxSeconds / 3600) * 10);
  const score = Math.max(0, Math.min(100, 70 - switchPenalty + intensityBonus + focusBonus));

  const top = topApps.slice(0, 5);
  const topTotal = top.reduce((sum, app) => sum + app.totalSec, 0);

  const result: AnalysisResult = {
    periodLabel,
    activeSeconds,
    totalKeys,
    totalClicks,
    wheel,
    distancePx,
    switchCount,
    switchesPerActiveHour: Math.round(switchesPerHour * 10) / 10,
    focusMaxSeconds,
    firstInputTime: timeText(firstInput),
    lastInputTime: timeText(lastInput),
    lockCount,
    lateNightSeconds,
    efficiencyScore: Math.round(score * 10) / 10,
    scoreGrade: scoreGradeOf(score),
    topApps: top.map((a) => `${a.exe}（${formatDuration(a.totalSec)}）`),
    topAppItems: top.map((a) => ({
      exe: a.exe,
      totalSec: a.totalSec,
      share: topTotal > 0 ? a.totalSec / topTotal : 0,
    })),
    hotkeys: hotkeys.slice(0, 5),
    findings: [],
    suggestions: [],
    suggestionItems: [],
  };

  if (activeHours >= 0.1) {
    result.findings.push(`活跃使用 ${formatDuration(activeSeconds)}，期间产生按键 ${totalKeys.toLocaleString()} 次、点击 ${totalClicks.toLocaleString()} 次`);
    result.findings.push(`应用/窗口切换 ${switchCount} 次（平均每小时 ${result.switchesPerActiveHour} 次）`);
    if (focusMaxSeconds >= 1800) result.findings.push(`最长连续专注 ${formatDuration(focusMaxSeconds)}，深度工作能力良好`);
    if (firstInput && lastInput) result.findings.push(`作息区间 ${result.firstInputTime} ~ ${result.lastInputTime}`);
  } else {
    result.findings.push('数据量不足，无法进行有效分析（活跃时间少于 6 分钟）');
  }

  const addSuggestion = (category: FindingCategory, text: string): void => {
    if (result.suggestions.includes(text)) return;
    result.suggestions.push(text);
    result.suggestionItems.push({ category, text });
  };

  if (switchesPerHour > 60) {
    addSuggestion(
      '专注',
      `窗口切换较频繁（每小时 ${result.switchesPerActiveHour} 次），建议用番茄工作法保持单任务专注，减少上下文切换损耗`,
    );
  }
  if (lateNightSeconds >= 1800) {
    addSuggestion('作息', `23 点后仍有 ${formatDuration(lateNightSeconds)} 活跃使用，长期熬夜影响次日效率，建议设定就寝提醒`);
  }
  if (lockCount === 0 && activeHours > 4) {
    addSuggestion('健康', '本周期几乎未锁屏休息，建议每小时起身活动 5 分钟，保护颈椎与视力');
  }
  if (top.length > 0 && topTotal > 0) {
    const first = top[0];
    if (first.totalSec / topTotal > 0.7 && activeHours > 2) {
      addSuggestion(
        '工具',
        `应用使用高度集中于 ${first.exe}（占比 ${Math.round((first.totalSec * 100) / topTotal)}%），如非工作状态请留意时间分配`,
      );
    }
  }
  if (score >= 80) {
    addSuggestion('专注', '本周期效率评分优秀，保持当前节奏');
  } else if (score < 50 && activeHours >= 1) {
    addSuggestion('专注', '效率评分偏低，可尝试：关闭非必要通知、批量处理消息、规划深度工作时段');
  }
  if (result.suggestionItems.length === 0) {
    addSuggestion('健康', '行为习惯整体健康，继续保持');
  }
  return result;
}

export function analyzePeriod(
  db: DatabaseService,
  label: string,
  from: Date,
  toExclusive: Date,
): AnalysisResult {
  const [fromB] = dayRangeBucket(from);
  const [toB] = dayRangeBucket(toExclusive);
  const [fromTs] = dayRangeUnix(from);
  const [toTs] = dayRangeUnix(toExclusive);

  const totalKeys = db.queryTotalKeys(fromB, toB);
  const mouse: MouseTotals = db.queryMouseTotals(fromB, toB);
  const segments = db.queryUsageSegments(null, fromTs, toTs, 100000);
  const sessions = db.querySessionEvents(fromTs, toTs);
  const apps = db.queryAppDurations(fromTs, toTs, 50);

  const activeSec = segments.reduce((sum, s) => sum + s.activeSec, 0);
  const focusMax = segments.length > 0 ? Math.max(...segments.map((s) => s.endTs - s.startTs)) : 0;
  const lockCount = sessions.filter((s) => s.type === 'lock').length;

  const firstInput = segments.length > 0 ? new Date(segments[0].startTs * 1000) : null;
  const lastInput = segments.length > 0 ? new Date(segments[segments.length - 1].endTs * 1000) : null;

  const lateNightSec = segments
    .filter((s) => {
      const h = new Date(s.startTs * 1000).getHours();
      return h >= 23 || h < 5;
    })
    .reduce((sum, s) => sum + s.activeSec, 0);

  // 带修饰键的组合操作 Top5（不含单独按下的修饰键）
  const hotkeys: HotkeyStat[] = db
    .queryKeyCounts(fromB, toB)
    .filter((row) => row.modifiers > 0)
    .slice(0, 5)
    .map((row) => ({
      name: `${modifierText(row.modifiers)}+${getKeyName(row.keyCode)}`,
      count: Number(row.count) || 0,
    }));

  return analyzeRules(
    label,
    activeSec,
    totalKeys,
    mouse.clicksL + mouse.clicksR + mouse.clicksM,
    segments.length,
    focusMax,
    firstInput,
    lastInput,
    lockCount,
    apps,
    lateNightSec,
    mouse.wheel,
    mouse.distancePx,
    hotkeys,
  );
}

/**
 * 生成固定 7 章 Markdown 报告。
 * 新代码请先 analyzePeriod 一次，再把结果传入；旧签名为兼容 export.ts 保留（内部会自行分析一次）。
 */
export function buildMarkdownReport(result: AnalysisResult, periodName: string): string;
/** @deprecated 兼容旧调用，新代码请使用 (result, periodName)。 */
export function buildMarkdownReport(
  db: DatabaseService,
  label: string,
  from: Date,
  toExclusive: Date,
): string;
export function buildMarkdownReport(
  input: AnalysisResult | DatabaseService,
  second: string,
  from?: Date,
  toExclusive?: Date,
): string {
  let result: AnalysisResult;
  let periodName: string;
  if (input instanceof DatabaseService) {
    result = analyzePeriod(input, second, from as Date, toExclusive as Date);
    periodName = second.includes('~') ? '周期' : '日报';
  } else {
    result = input;
    periodName = second;
  }

  const lines: string[] = [];
  lines.push(`# 工作状态综合报告（${result.periodLabel} · ${periodName}）`);
  lines.push('');
  lines.push(`> 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}　｜　本报告由本地规则引擎生成，数据未离开本机`);
  lines.push('');
  lines.push('## 一、概览');
  lines.push('');
  lines.push('| 指标 | 数值 |');
  lines.push('|---|---|');
  lines.push(`| 效率评分 | **${result.efficiencyScore}** / 100 |`);
  lines.push(`| 评分等级 | ${cell(result.scoreGrade)} |`);
  lines.push(`| 活跃时长 | ${cell(formatDuration(result.activeSeconds))} |`);
  lines.push(`| 按键总数 | ${result.totalKeys.toLocaleString()} 次 |`);
  lines.push(`| 点击总数 | ${result.totalClicks.toLocaleString()} 次 |`);
  lines.push(`| 滚轮圈数 | ${result.wheel.toLocaleString()} 圈 |`);
  lines.push(`| 鼠标移动距离 | ${distanceText(result.distancePx)} |`);
  lines.push(`| 窗口切换 | ${result.switchCount} 次（每小时 ${result.switchesPerActiveHour} 次） |`);
  lines.push(`| 最长专注 | ${cell(formatDuration(result.focusMaxSeconds))} |`);
  lines.push(`| 锁屏次数 | ${result.lockCount} 次 |`);
  if (result.firstInputTime) {
    lines.push(`| 作息区间 | ${result.firstInputTime} ~ ${result.lastInputTime} |`);
  }
  lines.push('');

  lines.push('## 二、键盘与鼠标');
  lines.push('');
  lines.push(
    `本周期共记录按键 ${result.totalKeys.toLocaleString()} 次、鼠标点击 ${result.totalClicks.toLocaleString()} 次、滚轮 ${result.wheel.toLocaleString()} 圈，鼠标移动约 ${distanceText(result.distancePx)}。`,
  );
  lines.push('');
  if (result.hotkeys.length > 0) {
    lines.push('高频组合键 Top5：');
    lines.push('');
    result.hotkeys.forEach((item, index) => {
      lines.push(`${index + 1}. ${cell(item.name)}：${item.count.toLocaleString()} 次`);
    });
  } else {
    lines.push('本周期未记录带修饰键的组合操作。');
  }
  lines.push('');

  lines.push('## 三、时间与专注');
  lines.push('');
  lines.push(`- 活跃时长：${formatDuration(result.activeSeconds)}`);
  lines.push(`- 最长连续专注：${formatDuration(result.focusMaxSeconds)}`);
  lines.push(`- 每小时切换：${result.switchesPerActiveHour} 次`);
  if (result.firstInputTime) {
    lines.push(`- 作息区间：${result.firstInputTime} ~ ${result.lastInputTime}`);
  }
  if (result.lateNightSeconds > 0) {
    lines.push(`- 23 点后活跃时长：${formatDuration(result.lateNightSeconds)}`);
  }
  lines.push('');

  lines.push('## 四、应用使用');
  lines.push('');
  if (result.topAppItems.length > 0) {
    for (const app of result.topAppItems) {
      lines.push(`- **${cell(app.exe)}**：${formatDuration(app.totalSec)}（占比 ${Math.round(app.share * 100)}%）`);
    }
  } else {
    lines.push('本周期未记录应用使用数据。');
  }
  lines.push('');

  lines.push('## 五、行为诊断');
  lines.push('');
  for (const finding of result.findings) lines.push(`- ${finding}`);
  lines.push('');

  lines.push('## 六、优化建议');
  lines.push('');
  const groups = new Map<FindingCategory, string[]>();
  for (const item of result.suggestionItems) {
    const list = groups.get(item.category) ?? [];
    list.push(item.text);
    groups.set(item.category, list);
  }
  for (const category of CATEGORY_ORDER) {
    for (const text of groups.get(category) ?? []) {
      lines.push(`- **【${category}】** ${text}`);
    }
  }
  lines.push('');

  lines.push('## 七、AI 深度建议');
  lines.push('');
  lines.push('本报告由本地规则引擎生成，尚未生成 AI 深度建议。如需更具体的分析，可在报告页启用 AI 增强后重新生成。');
  lines.push('');
  return lines.join('\n');
}

export function buildSanitizedSummary(result: AnalysisResult): string {
  return JSON.stringify({
    周期: result.periodLabel,
    活跃分钟数: Math.floor(result.activeSeconds / 60),
    按键总数: result.totalKeys,
    点击总数: result.totalClicks,
    滚轮圈数: result.wheel,
    鼠标移动米: Math.round((result.distancePx / 96) * 0.0254),
    窗口切换次数: result.switchCount,
    每小时切换: result.switchesPerActiveHour,
    最长专注分钟: Math.floor(result.focusMaxSeconds / 60),
    首次输入: result.firstInputTime,
    末次输入: result.lastInputTime,
    锁屏次数: result.lockCount,
    效率评分: result.efficiencyScore,
    评分等级: result.scoreGrade,
    高频组合键: result.hotkeys,
    应用Top: result.topApps,
  });
}

export function rangeLabel(from: Date, toExclusive: Date): string {
  const last = new Date(toExclusive.getTime() - 24 * 3600 * 1000);
  return localDateStr(from) === localDateStr(last)
    ? localDateStr(from)
    : `${localDateStr(from)} ~ ${localDateStr(last)}`;
}
