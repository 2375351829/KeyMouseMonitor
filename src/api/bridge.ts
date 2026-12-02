/**
 * Electron 消息桥：preload 暴露 window.kmm，页面通过 invoke/on 访问主进程。
 * 主进程实现见 electron/preload.ts 与 electron/ipc/router.ts。
 */
import { getKeyboardLayout, layoutMetas } from '../../electron/services/keyboardLayouts';
import { getKeyName } from '../../electron/services/keyNames';

interface KmmHost {
  invoke: (method: string, payload?: unknown) => Promise<unknown>;
  on: (event: string, callback: (data: unknown) => void) => () => void;
}

/** 浏览器预览复用同一套键盘布局定义，保证调试与桌面端一致。 */
const DEMO_LAYOUT = getKeyboardLayout('full-104');
const DEMO_CAPS = DEMO_LAYOUT.caps;
const DEMO_KEY_COUNTS = Object.fromEntries(
  DEMO_CAPS.map((c, i) => [String(c.vk), Math.round(Math.abs(Math.sin(i * 1.7)) * 900)]),
);

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function demoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function demoMmdd(date: Date): string {
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 演示用：把热键原始值拼成 Ctrl+Shift+K 形式。 */
function demoHotkeyText(value: any, fallbackCode: number): string {
  const parts: string[] = [];
  if (value?.ctrl) parts.push('Ctrl');
  if (value?.alt) parts.push('Alt');
  if (value?.shift) parts.push('Shift');
  if (value?.win) parts.push('Win');
  const keyCode = Number(value?.keyCode);
  parts.push(getKeyName(Number.isInteger(keyCode) && keyCode > 0 ? keyCode : fallbackCode));
  return parts.join('+');
}

/** 演示报告：固定 7 章结构，便于浏览器预览排版。 */
function demoReportMarkdown(label: string, periodName: string, aiText?: string): string {
  const lines = [
    `# 工作状态综合报告（${label} · ${periodName}）`,
    '',
    `> 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}　｜　本报告由本地规则引擎生成，数据未离开本机`,
    '',
    '## 一、概览',
    '',
    '| 指标 | 数值 |',
    '|---|---|',
    '| 效率评分 | **82.4** / 100 |',
    '| 评分等级 | 优秀 |',
    '| 活跃时长 | 7 小时 20 分钟 |',
    '| 按键总数 | 18,420 次 |',
    '| 点击总数 | 3,821 次 |',
    '| 滚轮圈数 | 246 圈 |',
    '| 鼠标移动距离 | 862 米 |',
    '| 窗口切换 | 1,248 次（每小时 170 次） |',
    '| 最长专注 | 1 小时 35 分钟 |',
    '| 锁屏次数 | 2 次 |',
    '| 作息区间 | 09:12 ~ 20:38 |',
    '',
    '## 二、键盘与鼠标',
    '',
    '本周期共记录按键 18,420 次、鼠标点击 3,821 次、滚轮 246 圈，鼠标移动约 862 米。',
    '',
    '高频组合键 Top5：',
    '',
    '1. Ctrl+C：1,284 次',
    '2. Ctrl+V：1,102 次',
    '3. Ctrl+Shift+S：486 次',
    '4. Ctrl+Z：412 次',
    '5. Alt+Tab：388 次',
    '',
    '## 三、时间与专注',
    '',
    '- 活跃时长：7 小时 20 分钟',
    '- 最长连续专注：1 小时 35 分钟',
    '- 每小时切换：170 次',
    '- 作息区间：09:12 ~ 20:38',
    '- 23 点后活跃时长：18 分钟',
    '',
    '## 四、应用使用',
    '',
    '- **Code**：3 小时 30 分钟（占比 45%）',
    '- **chrome**：2 小时（占比 26%）',
    '- **explorer**：1 小时（占比 13%）',
    '- **WeChat**：40 分钟（占比 9%）',
    '- **Trae CN**：30 分钟（占比 7%）',
    '',
    '## 五、行为诊断',
    '',
    '- 活跃使用 7 小时 20 分钟，期间产生按键 18,420 次、点击 3,821 次',
    '- 应用/窗口切换 1,248 次（平均每小时 170 次）',
    '- 最长连续专注 1 小时 35 分钟，深度工作能力良好',
    '- 作息区间 09:12 ~ 20:38',
    '',
    '## 六、优化建议',
    '',
    '- **【专注】** 窗口切换较频繁（每小时 170 次），建议用番茄工作法保持单任务专注，减少上下文切换损耗',
    '- **【健康】** 本周期几乎未锁屏休息，建议每小时起身活动 5 分钟，保护颈椎与视力',
    '',
    '## 七、AI 深度建议',
    '',
    aiText || '本报告由本地规则引擎生成，尚未生成 AI 深度建议。如需更具体的分析，可在报告页启用 AI 增强后重新生成。',
    '',
  ];
  return lines.join('\n');
}

const DEMO_AI_TEXT =
  '1. 把每天 10:00-12:00 固定为深度工作时段，期间关闭即时通讯通知。\n2. 每小时窗口切换超过 150 次，建议用番茄工作法把单任务时长拉到 25 分钟以上。\n3. 连续工作 4 小时以上时安排一次 5 分钟起身活动，缓解颈肩压力。';

/** 演示应用列表：应用明细页与趋势页共用，保证切换页面时数值一致。 */
const DEMO_APPS = [
  { exe: 'Code', totalSec: 12600, activeSec: 9800, wheel: 46 },
  { exe: 'chrome', totalSec: 7200, activeSec: 6100, wheel: 32 },
  { exe: 'explorer', totalSec: 3600, activeSec: 2400, wheel: 18 },
  { exe: 'WeChat', totalSec: 2400, activeSec: 1800, wheel: 12 },
  { exe: 'Trae CN', totalSec: 1800, activeSec: 1500, wheel: 9 },
  { exe: 'Notion', totalSec: 900, activeSec: 700, wheel: 4 },
];

/** 演示用：模拟键位键码，判断是否为修饰键。 */
function isModifierVk(vk: number): boolean {
  return [0x10, 0x11, 0x12, 0x5b, 0x5c].includes(vk);
}

type EventHandler = (data: unknown) => void;

function host(): KmmHost | undefined {
  return (window as unknown as { kmm?: KmmHost }).kmm;
}

/** 是否运行在 Electron 宿主内（浏览器预览时为 false，走演示数据）。 */
export const hasBridge = (): boolean => !!host();

const demoData: Record<string, unknown> = {
  'app.status': {
    paused: false,
    elevated: false,
    version: '3.0.0',
    dataDir: 'G:\\open\\鼠标键盘监控\\发布输出-publish\\KeyMouseMonitor\\data',
    captureEnabled: true,
    maskTitles: false,
    aiEnabled: true,
    overlayEnabled: true,
    overlayShowClicks: true,
    overlayHidePlainKeys: false,
    autoStart: false,
    retentionDays: 90,
    idleThresholdSec: 300,
    dbSizeMb: 2.4,
    startupPage: 'dashboard',
    hotkeys: { panel: 'Ctrl+Shift+K', capture: 'Ctrl+Shift+F12', report: 'Ctrl+Shift+R' },
    theme: 'light',
  },
  'settings.get': {
    maskTitles: false,
    idleMinutes: 5,
    retentionDays: 90,
    overlayEnabled: true,
    overlayShowClicks: true,
    overlayHidePlainKeys: false,
    autoStart: false,
    aiEnabled: true,
    aiBaseUrl: 'https://api.deepseek.com',
    aiModel: 'deepseek-chat',
    aiKeySet: false,
    dbSizeMb: 2.4,
    version: '3.0.0',
    dataDir: 'G:\\open\\鼠标键盘监控\\发布输出-publish\\KeyMouseMonitor\\data',
    elevated: false,
    excludes: ['1password', 'keepass'],
    profiles: [{ name: '默认', enabled: true, mappings: [], macros: [] }],
    activeProfile: '默认',
    keyboardLayoutId: 'auto',
    keyboardBindings: [],
    hotkeys: { panel: 'Ctrl+Shift+K', capture: 'Ctrl+Shift+F12', report: 'Ctrl+Shift+R' },
    hotkeyValues: {
      panel: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x4b },
      capture: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x7b },
      report: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x52 },
    },
    startupPage: 'dashboard',
  },
  'meta.keyboardLayout': DEMO_LAYOUT,
  'meta.keyboards': {
    devices: [
      {
        id: 'HID#VID_046D&PID_C08B&MI_01&Col01',
        name: '罗技 键盘（046D:C08B）',
        vendor: '罗技',
        product: '接口 01',
        vid: '046D',
        pid: 'C08B',
        isLaptop: false,
        keyCount: 104,
        connected: true,
        autoLayoutId: 'full-104',
        layoutId: 'auto',
        resolvedLayoutId: 'full-104',
      },
      {
        id: 'ACPI#MSFT0001#4&28a91747&0',
        name: '笔记本内置键盘',
        vendor: '',
        product: '',
        vid: '',
        pid: '',
        isLaptop: true,
        keyCount: 78,
        connected: true,
        autoLayoutId: 'laptop-78',
        layoutId: 'auto',
        resolvedLayoutId: 'laptop-78',
      },
    ],
    layouts: layoutMetas(),
    defaultLayoutId: 'auto',
    activeLayoutId: 'full-104',
    activeLayout: DEMO_LAYOUT,
    desktopBindings: [],
  },
  'dashboard.snapshot': {
    todayKeys: 18420,
    todayClicks: 3821,
    todayWheel: 246,
    todayDistancePx: 32600,
    activeSec: 26400,
    hourly: Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      keyCount: Math.max(0, Math.round(900 * Math.sin(((h - 6) / 14) * Math.PI))),
      clickCount: Math.max(0, Math.round(220 * Math.sin(((h - 7) / 13) * Math.PI))),
    })),
    topApps: [
      { exe: 'Code', totalSec: 12600, activeSec: 9800 },
      { exe: 'chrome', totalSec: 7200, activeSec: 6100 },
      { exe: 'explorer', totalSec: 3600, activeSec: 2400 },
      { exe: 'WeChat', totalSec: 2400, activeSec: 1800 },
      { exe: 'Trae CN', totalSec: 1800, activeSec: 1500 },
    ],
    locks: 2,
    boots: 1,
    sessionTotal: 9,
    currentApp: 'Code',
    currentTitle: 'KeyMouseMonitor.sln - Visual Studio Code',
  },
};

/** 浏览器预览下的实时曲线：每次拉取窗口左移 1 秒，模拟真实滚动数据。 */
let demoLiveTick = 0;

/** 浏览器预览下的可变设置：保存后回读保持一致，避免误以为保存失败。 */
let demoStartupPage = 'dashboard';
let demoHotkeyValues: Record<'panel' | 'capture' | 'report', { ctrl: boolean; alt: boolean; shift: boolean; win: boolean; keyCode: number }> = {
  panel: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x4b },
  capture: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x7b },
  report: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x52 },
};

function demoHotkeysOf(): Record<'panel' | 'capture' | 'report', { ctrl: boolean; alt: boolean; shift: boolean; win: boolean; keyCode: number }> {
  return JSON.parse(JSON.stringify(demoHotkeyValues));
}

function demoHotkeyTexts() {
  return {
    panel: demoHotkeyText(demoHotkeyValues.panel, 0x4b),
    capture: demoHotkeyText(demoHotkeyValues.capture, 0x7b),
    report: demoHotkeyText(demoHotkeyValues.report, 0x52),
  };
}

function demo<T>(method: string, payload?: any): T {
  if (method === 'app.status') {
    return { ...(demoData['app.status'] as object), hotkeys: demoHotkeyTexts(), startupPage: demoStartupPage } as T;
  }
  if (method === 'settings.get') {
    return {
      ...(demoData['settings.get'] as object),
      hotkeys: demoHotkeyTexts(),
      hotkeyValues: demoHotkeysOf(),
      startupPage: demoStartupPage,
    } as T;
  }
  // 实时键盘脉冲：浏览器预览时随机产生按键，验证高亮效果
  if (method === 'live.keyPulses') {
    const now = Date.now();
    const pool = [0x41, 0x53, 0x44, 0x46, 0x47, 0x20, 0x0D, 0x09, 0x1B, 0x11, 0x12];
    const pulses =
      Math.random() < 0.75
        ? [{ vk: pool[Math.floor(Math.random() * pool.length)], ms: now }]
        : [];
    return { now, pulses } as T;
  }
  if (method === 'meta.keyboardLayout') {
    return getKeyboardLayout(payload?.layoutId || 'full-104') as T;
  }
  if (method === 'settings.keyboard.save') {
    return { ok: true, activeLayoutId: payload?.layoutId || 'auto' } as T;
  }
  if (method === 'keyboard.layout.save') {
    const caps = Array.isArray(payload?.caps) ? payload.caps : [];
    return {
      ok: true,
      layout: {
        id: payload?.id || 'custom-demo-layout',
        name: payload?.name || '自定义布局',
        kind: 'custom',
        totalKeys: caps.length,
        width: 15,
        height: 5,
        hasNumpad: false,
        caps,
      },
      activeLayoutId: 'full-104',
    } as T;
  }
  if (method === 'keyboard.layout.delete') {
    return { ok: true, unboundDevices: [] } as T;
  }
  if (method === 'settings.macro.test') {
    return { ok: true, steps: Array.isArray(payload?.steps) ? payload.steps.length : 0 } as T;
  }
  if (method === 'trends.snapshot') {
    const today = new Date();
    const keys = [6800, 9200, 7600, 10100, 8900, 4200, 5900];
    const clicks = [1500, 2100, 1700, 2400, 1900, 900, 1300];
    const wheels = [28, 41, 33, 47, 36, 18, 26];
    const series = Array.from({ length: 7 }, (_, i) => {
      const day = new Date(today);
      day.setDate(today.getDate() - (6 - i));
      return { label: demoMmdd(day), keys: keys[i], clicks: clicks[i], wheel: wheels[i] };
    });
    return {
      totalKeys: 58451,
      totalClicks: 12821,
      totalWheel: 246,
      activeSec: 184800,
      distancePx: 126000,
      perDay: true,
      series,
      topApps: DEMO_APPS,
      hourAvg: Array.from({ length: 24 }, (_, h) =>
        Math.max(0, Math.round(520 * Math.sin(((h - 5) / 15) * Math.PI) + 30)),
      ),
    } as T;
  }
  if (method === 'apps.list') {
    return DEMO_APPS as T;
  }
  if (method === 'apps.detail') {
    const exe = String(payload?.exe || '');
    const app = DEMO_APPS.find((item) => item.exe === exe) || DEMO_APPS[0];
    const nowSec = Math.floor(Date.now() / 1000);
    const titles = [
      { title: `${app.exe} - 工作区主窗口`, totalSec: Math.round(app.totalSec * 0.3) },
      { title: `${app.exe} - 代码编辑`, totalSec: Math.round(app.totalSec * 0.22) },
      { title: `${app.exe} - 调试控制台`, totalSec: Math.round(app.totalSec * 0.16) },
      { title: `${app.exe} - 文档预览`, totalSec: Math.round(app.totalSec * 0.12) },
      { title: `${app.exe} - 设置`, totalSec: Math.round(app.totalSec * 0.1) },
      { title: `${app.exe} - 其他窗口`, totalSec: Math.round(app.totalSec * 0.08) },
    ];
    const segments = Array.from({ length: 6 }, (_, i) => {
      const startTs = nowSec - (i + 1) * 3 * 3600 - i * 900;
      const duration = Math.round(app.totalSec / 8) + (5 - i) * 240;
      return {
        startTs,
        endTs: startTs + duration,
        activeSec: Math.round(duration * 0.82),
        title: `${app.exe} - 使用时段 ${i + 1}`,
      };
    });
    const keys = Object.entries(DEMO_KEY_COUNTS)
      .map(([vk, count]) => ({ key: getKeyName(Number(vk)), count: Number(count) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
    return {
      exe: app.exe,
      totalSec: app.totalSec,
      activeSec: app.activeSec,
      wheel: app.wheel,
      clicks: Math.round(app.totalSec / 15),
      distancePx: app.totalSec * 10,
      totalKeys: app.totalSec * 2,
      titles,
      segments,
      keys,
    } as T;
  }
  if (method === 'sessions.snapshot') {
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      lockToday: 2,
      lockWeek: 9,
      bootToday: '08:12:34',
      events: [
        { ts: nowSec - 8 * 60, type: 'unlock', note: '' },
        { ts: nowSec - 23 * 60, type: 'lock', note: '本次锁屏持续 15 分钟' },
        { ts: nowSec - 2 * 3600, type: 'resume', note: '' },
        { ts: nowSec - 2 * 3600 - 80 * 60, type: 'sleep', note: '本次睡眠持续 80 分钟' },
        { ts: nowSec - 25 * 3600, type: 'shutdown', note: '' },
        { ts: nowSec - 32 * 3600, type: 'boot', note: '' },
        { ts: nowSec - 50 * 3600, type: 'unlock', note: '' },
        { ts: nowSec - 50 * 3600 - 42 * 60, type: 'lock', note: '本次锁屏持续 42 分钟' },
        { ts: nowSec - 74 * 3600, type: 'resume', note: '' },
        { ts: nowSec - 74 * 3600 - 65 * 60, type: 'sleep', note: '本次睡眠持续 65 分钟' },
      ],
    } as T;
  }
  if (method === 'heatmap.snapshot') {
    const keyRanks = Object.entries(DEMO_KEY_COUNTS)
      .map(([vk, count]) => ({ key: getKeyName(Number(vk)), count: Number(count) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);
    const cells = [60, 61, 62, 109, 110, 158, 159, 207, 208, 256, 300, 350];
    const counts = [12, 9, 15, 7, 11, 6, 13, 8, 10, 5, 14, 4];
    const mouseHeat: Record<string, number> = {};
    cells.forEach((cell, i) => {
      mouseHeat[String(cell)] = counts[i];
    });
    return {
      apps: ['Code', 'chrome', 'explorer', 'WeChat'],
      selectedApp: '',
      selectedDevice: '',
      devices: [
        { id: 'HID#VID_046D&PID_C08B&MI_01&Col01', name: '罗技 键盘（046D:C08B）', count: 31200 },
        { id: 'ACPI#MSFT0001#4&28a91747&0', name: '笔记本内置键盘', count: 13800 },
      ],
      keyCounts: DEMO_KEY_COUNTS,
      mouseHeat,
      keyRanks,
      totalKeys: Object.values(DEMO_KEY_COUNTS).reduce((a, b) => a + b, 0),
      totalClicks: counts.reduce((a, b) => a + b, 0),
      screen: { left: 0, top: 0, width: 1920, height: 1080 },
      track: [],
    } as T;
  }
  if (method === 'dashboard.live') {
    const now = Date.now();
    // 以绝对秒为基准生成波形，每次拉取 tick +1，同一秒的数据在新数组中左移一位，
    // 浏览器预览也能看到连续左移的曲线，而不是每秒整体换一组随机数。
    const tick = demoLiveTick++;
    const secondAt = (index: number) => tick - (119 - index);
    return {
      keys: Array.from({ length: 120 }, (_, index) => {
        const t = secondAt(index);
        const wave = 3.2 + Math.sin(t / 5.5) * 2.1 + Math.sin(t / 2.1) * 1.1;
        const burst = ((t % 37) + 37) % 37 < 6 ? 2.5 : 0;
        return Math.max(0, Math.round(wave + burst));
      }),
      clicks: Array.from({ length: 120 }, (_, index) => {
        const t = secondAt(index);
        return Math.max(0, Math.round(1.1 + Math.sin(t / 7) * 0.8 + (((t % 23) + 23) % 23 < 3 ? 1.4 : 0)));
      }),
      wheels: Array.from({ length: 120 }, (_, index) => {
        const t = secondAt(index);
        return Math.max(0, Math.round(26 + Math.sin(t / 9) * 18 + (((t % 31) + 31) % 31 < 4 ? 24 : 0)));
      }),
      currentApp: 'Code',
      currentTitle: 'KeyMouseMonitor.sln - Visual Studio Code',
      track: Array.from({ length: 40 }, (_, i) => ({
        x: 900 + Math.round(Math.sin(i / 4) * 180) + Math.round(Math.random() * 40),
        y: 480 + Math.round(Math.cos(i / 5) * 120) + Math.round(Math.random() * 40),
        t: now - (40 - i) * 1000,
      })),
      recentKeys: [0x11, 0x43, 0x56, 0x53, 0x41, 0x0d].map((vk, i) => {
        const modifier = isModifierVk(vk);
        return {
          vk,
          key: getKeyName(vk),
          modifiers: modifier ? 0 : 1,
          modText: modifier ? '' : 'Ctrl',
          mapped: [] as number[],
          mappedText: '',
          exe: 'code',
          ts: Math.floor(now / 1000) - i * 3,
        };
      }),
    } as T;
  }
  if (method === 'reports.list') {
    const today = new Date();
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - 6);
    const monthStart = new Date(today);
    monthStart.setDate(today.getDate() - 29);
    const nowSec = Math.floor(Date.now() / 1000);
    const dayLabel = demoDate(today);
    const weekLabel = `${demoMmdd(weekStart)} ~ ${demoMmdd(today)}`;
    const monthLabel = `${demoMmdd(monthStart)} ~ ${demoMmdd(today)}`;
    return [
      { id: 3, date: dayLabel, period: 'day', periodText: '日报', createdTs: nowSec, content: demoReportMarkdown(dayLabel, '日报') },
      { id: 2, date: weekLabel, period: 'week', periodText: '周报', createdTs: nowSec - 3600, content: demoReportMarkdown(weekLabel, '周报') },
      { id: 1, date: monthLabel, period: 'month', periodText: '月报', createdTs: nowSec - 7200, content: demoReportMarkdown(monthLabel, '月报') },
    ] as T;
  }
  if (method === 'reports.generate') {
    const period = payload?.period === 'week' ? 'week' : payload?.period === 'month' ? 'month' : 'day';
    const today = new Date();
    const start = new Date(today);
    if (period === 'week') start.setDate(today.getDate() - 6);
    if (period === 'month') start.setDate(today.getDate() - 29);
    const label = period === 'day' ? demoDate(today) : `${demoMmdd(start)} ~ ${demoMmdd(today)}`;
    const periodName = period === 'week' ? '周报' : period === 'month' ? '月报' : '日报';
    return {
      label,
      period,
      markdown: demoReportMarkdown(label, periodName),
      aiSummary: JSON.stringify({ 周期: label, 效率评分: 82.4, 评分等级: '优秀' }),
      aiEnabled: true,
    } as T;
  }
  if (method === 'reports.ai') {
    const markdown = String(payload?.markdown || '');
    const marker = '## 七、AI 深度建议';
    const index = markdown.indexOf(marker);
    const base = (index >= 0 ? markdown.slice(0, index) : markdown).replace(/\s+$/, '');
    return { markdown: `${base}\n\n---\n\n## 七、AI 深度建议\n\n${DEMO_AI_TEXT}\n` } as T;
  }
  if (method === 'settings.hotkeys.save') {
    const next = demoHotkeysOf();
    for (const key of ['panel', 'capture', 'report'] as const) {
      const value = payload?.[key];
      if (value && typeof value.keyCode === 'number') {
        next[key] = {
          ctrl: !!value.ctrl,
          alt: !!value.alt,
          shift: !!value.shift,
          win: !!value.win,
          keyCode: value.keyCode,
        };
      }
    }
    demoHotkeyValues = next;
    return { ok: true, hotkeys: demoHotkeyTexts() } as T;
  }
  if (method === 'settings.hotkeys.reset') {
    demoHotkeyValues = {
      panel: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x4b },
      capture: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x7b },
      report: { ctrl: true, alt: false, shift: true, win: false, keyCode: 0x52 },
    };
    return { ok: true, hotkeys: demoHotkeyTexts() } as T;
  }
  if (method === 'settings.startup.save') {
    demoStartupPage = String(payload?.page || 'dashboard');
    return { ok: true, startupPage: demoStartupPage } as T;
  }
  if (method === 'reports.export') {
    return { path: `G:\\open\\鼠标键盘监控\\发布输出-publish\\KeyMouseMonitor\\data\\exports\\报告-demo-${Date.now()}.md` } as T;
  }
  if (method === 'settings.export') {
    const stamp = Date.now();
    return {
      files: [
        `G:\\open\\鼠标键盘监控\\发布输出-publish\\KeyMouseMonitor\\data\\exports\\键鼠明细-${stamp}.csv`,
        `G:\\open\\鼠标键盘监控\\发布输出-publish\\KeyMouseMonitor\\data\\exports\\键鼠明细-${stamp}.json`,
      ],
    } as T;
  }
  if (method in demoData) {
    return demoData[method] as T;
  }
  return {} as T;
}

/** 调用后端方法；浏览器预览时返回演示数据。 */
export function invoke<T>(method: string, payload?: unknown, timeoutMs = 20000): Promise<T> {
  const h = host();
  if (!h) return Promise.resolve(demo<T>(method, payload));
  return Promise.race([
    h.invoke(method, payload ?? null) as Promise<T>,
    new Promise<T>((_, reject) => {
      window.setTimeout(() => reject(new Error(`接口超时：${method}`)), timeoutMs);
    }),
  ]);
}

/** 订阅后端推送事件（如采集状态变化）。 */
export function on(event: string, cb: EventHandler): () => void {
  const h = host();
  if (!h) return () => undefined;
  return h.on(event, cb);
}

export const win = {
  minimize: () => invoke<void>('win.minimize'),
  toggleMaximize: () => invoke<boolean>('win.toggleMaximize'),
  close: () => invoke<void>('win.close'),
};
