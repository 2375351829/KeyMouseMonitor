import { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Database,
  Download,
  FolderOpen,
  ImagePlus,
  Info,
  Keyboard,
  ListChecks,
  MonitorPlay,
  Plus,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { invoke, on } from '../api/bridge';
import type {
  ExportResult,
  HotkeyValue,
  KeyboardLayout,
  KeyboardLayoutDeleteResult,
  KeyboardMeta,
  LiveKeyEvent,
  MacroStep,
  SettingsData,
} from '../api/types';
import { Card, EmptyState, PageHeader } from '../components/Card';
import { KeyboardBoard } from '../components/KeyboardBoard';
import { KeyboardLayoutWizard } from '../components/keyboard-editor/KeyboardLayoutWizard';
import { Modal } from '../components/Modal';
import { Segmented } from '../components/Segmented';
import { Switch } from '../components/Switch';
import { useApp } from '../context';
import { isModifierKeyName, keyName, targetKeysOfEvent, vkOfEvent } from '../utils/keys';

type Section = 'capture' | 'keyboard' | 'overlay' | 'data' | 'ai' | 'about';
type Listening = 'from' | 'to' | 'macro-trigger' | { step: number } | null;

interface ConfirmState {
  title: string;
  body: string;
  okText: string;
  danger?: boolean;
  action: () => Promise<void>;
}

const SECTIONS: Array<{ key: Section; label: string; desc: string; icon: LucideIcon }> = [
  { key: 'capture', label: '采集与隐私', desc: '权限、脱敏、保留、排除名单', icon: SlidersHorizontal },
  { key: 'keyboard', label: '键盘与宏', desc: '设备、布局、映射、宏', icon: Keyboard },
  { key: 'overlay', label: '外观与快捷键', desc: '主题、悬浮窗、全局快捷键', icon: MonitorPlay },
  { key: 'data', label: '数据与导出', desc: '自启、保留、清理、导出', icon: Database },
  { key: 'ai', label: 'AI 与报告', desc: '模型、密钥、使用范围', icon: Sparkles },
  { key: 'about', label: '关于与合规', desc: '版本、路径、许可证', icon: Info },
];

type HotkeyKey = 'panel' | 'capture' | 'report';

const HOTKEY_ROWS: Array<{ key: HotkeyKey; title: string; desc: string }> = [
  { key: 'panel', title: '打开面板', desc: '任意界面下唤起键鼠监控主窗口' },
  { key: 'capture', title: '暂停或恢复采集', desc: '一键暂停或恢复键盘、鼠标与窗口采集' },
  { key: 'report', title: '生成今日报告', desc: '立即生成今天的日报、导出文件并弹出系统通知' },
];

/** 启动页选项：value 与后端 STARTUP_PAGES / 路由 key 保持一致。 */
const STARTUP_OPTIONS = [
  { value: 'dashboard', label: '仪表盘' },
  { value: 'trends', label: '趋势分析' },
  { value: 'heatmap', label: '键盘热力图' },
  { value: 'apps', label: '应用明细' },
  { value: 'sessions', label: '会话记录' },
  { value: 'reports', label: '分析报告' },
  { value: 'settings', label: '设置' },
];

/** 热键可读文本：Ctrl / Alt / Shift / Win 顺序 + 主键名。 */
function hotkeyText(value: HotkeyValue | null | undefined): string {
  if (!value || !value.keyCode) return '未设置';
  const parts: string[] = [];
  if (value.ctrl) parts.push('Ctrl');
  if (value.alt) parts.push('Alt');
  if (value.shift) parts.push('Shift');
  if (value.win) parts.push('Win');
  parts.push(keyName(value.keyCode));
  return parts.join(' + ');
}

/** 只按下修饰键时的预览文本（继续等待主键）。 */
function modifierPreview(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Win');
  return parts.join(' + ');
}

function emptyStep(): MacroStep {
  return { vk: 0, action: 'tap', delayMs: 20 };
}

function SettingRow({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="setting-row">
      <div className="setting-text">
        <div className="t">{title}</div>
        {desc && <div className="d">{desc}</div>}
      </div>
      {children && <div className="setting-control">{children}</div>}
    </div>
  );
}

function SectionTitle({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="settings-section-title">
      <h2>{title}</h2>
      {desc && <p>{desc}</p>}
    </div>
  );
}

export function SettingsPage() {
  const { toast, refreshStatus, theme, setTheme } = useApp();
  const [section, setSection] = useState<Section>('capture');
  const [data, setData] = useState<SettingsData | null>(null);
  const [keyboardMeta, setKeyboardMeta] = useState<KeyboardMeta | null>(null);
  const [layoutWizardOpen, setLayoutWizardOpen] = useState(false);
  const [editingLayout, setEditingLayout] = useState<KeyboardLayout | null>(null);
  const [maskTitles, setMaskTitles] = useState(false);
  const [idleMinutes, setIdleMinutes] = useState('5');
  const [retentionDays, setRetentionDays] = useState('90');
  const [overlayEnabled, setOverlayEnabled] = useState(true);
  const [overlayClicks, setOverlayClicks] = useState(true);
  const [overlayPrivacy, setOverlayPrivacy] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiKey, setAiKey] = useState('');
  const [excludeInput, setExcludeInput] = useState('');
  const [profile, setProfile] = useState('');
  const [fromVk, setFromVk] = useState<number | null>(null);
  const [fromLabel, setFromLabel] = useState('点击后按源键');
  const [toKeys, setToKeys] = useState<number[]>([]);
  const [toLabel, setToLabel] = useState('点击后按目标键');
  const [listening, setListening] = useState<Listening>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [wipeStep, setWipeStep] = useState<0 | 1 | 2>(0);
  const [exportRange, setExportRange] = useState('7');
  const [fmtCsv, setFmtCsv] = useState(true);
  const [fmtJson, setFmtJson] = useState(true);
  const [fmtMd, setFmtMd] = useState(false);
  const [exportResult, setExportResult] = useState('');

  // 全局快捷键：本地草稿 + 独立录入状态（与映射/宏的 listening 互不干扰）
  const [hotkeys, setHotkeys] = useState<SettingsData['hotkeyValues'] | null>(null);
  const [hotkeyListening, setHotkeyListening] = useState<HotkeyKey | null>(null);
  const [hotkeyPreview, setHotkeyPreview] = useState('');
  const [startupPage, setStartupPage] = useState('dashboard');

  // 宏编辑器
  const [macroOpen, setMacroOpen] = useState(false);
  const [macroEditKey, setMacroEditKey] = useState<number | null>(null);
  const [macroFrom, setMacroFrom] = useState<number | null>(null);
  const [macroSteps, setMacroSteps] = useState<MacroStep[]>([]);

  // 设备按键识别：按下键盘时对应设备闪灯
  const [deviceHits, setDeviceHits] = useState<Record<string, number>>({});

  const load = async () => {
    const s = await invoke<SettingsData>('settings.get');
    setData(s);
    setMaskTitles(s.maskTitles);
    setIdleMinutes(String(s.idleMinutes));
    setRetentionDays(String(s.retentionDays));
    setOverlayEnabled(s.overlayEnabled);
    setOverlayClicks(s.overlayShowClicks);
    setOverlayPrivacy(s.overlayHidePlainKeys);
    setAiEnabled(s.aiEnabled);
    setAiBaseUrl(s.aiBaseUrl);
    setAiModel(s.aiModel);
    setProfile(
      s.profiles.some((p) => p.name === s.activeProfile) ? s.activeProfile : s.profiles[0]?.name ?? '',
    );
    setHotkeys(s.hotkeyValues);
    setStartupPage(s.startupPage || 'dashboard');
  };

  const refreshKeyboards = async () => {
    try {
      setKeyboardMeta(await invoke<KeyboardMeta>('meta.keyboards'));
    } catch {
      /* 采集线程未就绪时静默 */
    }
  };

  useEffect(() => {
    load().catch((e) => toast(`加载设置失败：${(e as Error).message}`, 'error'));
    void refreshKeyboards();
    const offKeyboards = on('keyboards', () => void refreshKeyboards());
    const offLive = on('live.key', (raw) => {
      const ev = raw as LiveKeyEvent;
      if (!ev?.deviceId) return;
      setDeviceHits((prev) => ({ ...prev, [ev.deviceId]: Date.now() + 550 }));
    });
    const timer = window.setInterval(() => {
      setDeviceHits((prev) => {
        let changed = false;
        const next: Record<string, number> = {};
        const now = Date.now();
        for (const [key, expire] of Object.entries(prev)) {
          if (expire > now) next[key] = expire;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 280);
    return () => {
      offKeyboards();
      offLive();
      window.clearInterval(timer);
    };
  }, []);

  // 全局按键捕获：映射源/目标与宏步骤共用
  useEffect(() => {
    if (!listening) return;
    const isModifierKey = (key: string) =>
      key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta';
    // 组合键捕获时需要等主键，避免 Shift 先按下就提前结束监听
    let mainCaptured = false;

    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setListening(null);
        return;
      }
      const vk = vkOfEvent(e);
      if (listening === 'to' && isModifierKey(e.key)) {
        // 修饰键先到时只更新预览，继续等主键（如 Shift+数字键输出特殊字符）
        const preview = targetKeysOfEvent(e, vk);
        setToLabel(`${preview.map(keyName).join(' + ')} + …`);
        return;
      }
      if (listening === 'from') {
        setFromVk(vk);
        setFromLabel(keyName(vk));
      } else if (listening === 'to') {
        mainCaptured = true;
        const keys = targetKeysOfEvent(e, vk);
        setToKeys(keys);
        setToLabel(keys.map(keyName).join(' + '));
      } else if (listening === 'macro-trigger') {
        setMacroFrom(vk);
      } else if (typeof listening === 'object') {
        const index = listening.step;
        setMacroSteps((prev) =>
          prev.map((step, i) => (i === index ? { ...step, vk } : step)),
        );
      }
      setListening(null);
    };

    // 只按一个修饰键就松开时，允许 Ctrl / Shift / Alt / Win 单独作为目标键
    const releaseHandler = (e: KeyboardEvent) => {
      if (listening !== 'to' || mainCaptured || !isModifierKey(e.key)) return;
      if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      const keys = targetKeysOfEvent(e, vkOfEvent(e));
      setToKeys(keys);
      setToLabel(keys.map(keyName).join(' + '));
      setListening(null);
    };

    window.addEventListener('keydown', handler, true);
    window.addEventListener('keyup', releaseHandler, true);
    return () => {
      window.removeEventListener('keydown', handler, true);
      window.removeEventListener('keyup', releaseHandler, true);
    };
  }, [listening]);

  // 全局快捷键录入：修饰键单独按下只更新预览，主键到达后写入草稿
  useEffect(() => {
    if (!hotkeyListening) return;
    const target = hotkeyListening;

    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setHotkeyListening(null);
        setHotkeyPreview('');
        return;
      }
      if (isModifierKeyName(e.key)) {
        setHotkeyPreview(modifierPreview(e));
        return;
      }
      const value: HotkeyValue = {
        ctrl: e.ctrlKey,
        alt: e.altKey,
        shift: e.shiftKey,
        win: e.metaKey,
        keyCode: vkOfEvent(e),
      };
      setHotkeys((prev) => (prev ? { ...prev, [target]: value } : prev));
      setHotkeyListening(null);
      setHotkeyPreview('');
    };

    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [hotkeyListening]);

  const currentProfile = useMemo(
    () => data?.profiles?.find((p) => p.name === profile) ?? null,
    [data, profile],
  );

  const run = async (fn: () => Promise<unknown>, okMessage: string) => {
    try {
      await fn();
      await load();
      await refreshStatus();
      toast(okMessage, 'ok');
      return true;
    } catch (e) {
      toast(`操作失败：${(e as Error).message}`, 'error');
      return false;
    }
  };

  const saveBasic = () =>
    run(
      () =>
        invoke('settings.basic.save', {
          maskTitles,
          idleMinutes: Number(idleMinutes) || 5,
          retentionDays: Number(retentionDays) || 90,
        }),
      '采集与保留设置已保存',
    );

  const saveOverlay = () =>
    run(
      () =>
        invoke('settings.overlay.save', {
          enabled: overlayEnabled,
          showClicks: overlayClicks,
          hidePlainKeys: overlayPrivacy,
        }),
      '悬浮窗设置已保存',
    );

  const saveHotkeys = async () => {
    if (!hotkeys) return;
    try {
      await invoke('settings.hotkeys.save', {
        panel: hotkeys.panel,
        capture: hotkeys.capture,
        report: hotkeys.report,
      });
      await load();
      await refreshStatus();
      toast('全局快捷键已保存', 'ok');
    } catch (e) {
      toast(`保存快捷键失败：${(e as Error).message}`, 'error');
    }
  };

  const resetHotkeys = async () => {
    try {
      await invoke('settings.hotkeys.reset');
      await load();
      await refreshStatus();
      toast('已恢复默认快捷键', 'ok');
    } catch (e) {
      toast(`恢复默认失败：${(e as Error).message}`, 'error');
    }
  };

  const changeStartupPage = async (page: string) => {
    const prev = startupPage;
    setStartupPage(page);
    try {
      await invoke('settings.startup.save', { page });
      await load();
      toast('启动页已保存', 'ok');
    } catch (e) {
      setStartupPage(prev);
      toast(`保存启动页失败：${(e as Error).message}`, 'error');
    }
  };

  const addExclude = async () => {
    const name = excludeInput.trim();
    if (!name) return;
    if (await run(() => invoke('settings.excludes.add', { name }), '已加入排除名单')) {
      setExcludeInput('');
    }
  };

  const saveAi = () =>
    run(
      () =>
        invoke('settings.ai.save', {
          enabled: aiEnabled,
          baseUrl: aiBaseUrl.trim(),
          model: aiModel.trim(),
          key: aiKey.trim() ? aiKey.trim() : null,
        }),
      'AI 设置已保存',
    ).then((ok) => {
      if (ok) setAiKey('');
    });

  const clearAiKey = () =>
    run(
      () =>
        invoke('settings.ai.save', {
          enabled: aiEnabled,
          baseUrl: aiBaseUrl.trim(),
          model: aiModel.trim(),
          clearKey: true,
        }),
      'API Key 已清除，将按免鉴权方式调用',
    );

  const addMapping = async () => {
    if (fromVk === null || toKeys.length === 0) {
      toast('请先捕获源键与目标键', 'error');
      return;
    }
    if (await run(() => invoke('settings.mapping.add', { from: fromVk, to: toKeys }), '映射已添加')) {
      setFromVk(null);
      setToKeys([]);
      setFromLabel('点击后按源键');
      setToLabel('点击后按目标键');
    }
  };

  const bindLayout = async (deviceId: string, layoutId: string) => {
    try {
      await invoke('settings.keyboard.save', { deviceId, layoutId });
      await refreshKeyboards();
      toast(layoutId === 'auto' ? '已恢复自动识别' : '布局绑定已保存', 'ok');
    } catch (e) {
      toast(`保存布局失败：${(e as Error).message}`, 'error');
    }
  };

  const createLayout = () => {
    setEditingLayout(null);
    setLayoutWizardOpen(true);
  };

  const editLayout = async (id: string) => {
    try {
      const layout = await invoke<KeyboardLayout>('meta.keyboardLayout', { layoutId: id });
      setEditingLayout(layout);
      setLayoutWizardOpen(true);
    } catch (e) {
      toast(`加载布局失败：${(e as Error).message}`, 'error');
    }
  };

  const deleteLayout = (id: string, name: string) => {
    setConfirm({
      title: '删除自定义布局',
      body: `确定删除「${name}」？绑定到该布局的设备会恢复自动识别，此操作不可恢复。`,
      okText: '删除',
      danger: true,
      action: async () => {
        try {
          const result = await invoke<KeyboardLayoutDeleteResult>('keyboard.layout.delete', { id });
          await refreshKeyboards();
          toast(
            result.unboundDevices.length
              ? `布局已删除，已解绑 ${result.unboundDevices.length} 个设备`
              : '布局已删除',
            'ok',
          );
        } catch (e) {
          toast(`删除布局失败：${(e as Error).message}`, 'error');
        }
      },
    });
  };

  const openMacroEditor = (from?: number, steps?: MacroStep[]) => {
    setMacroEditKey(from ?? null);
    setMacroFrom(from ?? null);
    setMacroSteps(steps && steps.length ? steps.map((step) => ({ ...step })) : [emptyStep()]);
    setMacroOpen(true);
  };

  const saveMacro = async () => {
    if (macroFrom === null) {
      toast('请先捕获触发键', 'error');
      return;
    }
    const steps = macroSteps.filter((step) => step.vk > 0);
    if (steps.length === 0) {
      toast('请至少添加一个有效步骤', 'error');
      return;
    }
    try {
      await invoke('settings.macro.add', { from: macroFrom, steps });
      setMacroOpen(false);
      await load();
      toast(macroEditKey ? '宏已更新' : '宏已添加', 'ok');
    } catch (e) {
      toast(`保存宏失败：${(e as Error).message}`, 'error');
    }
  };

  const testMacro = async () => {
    const steps = macroSteps.filter((step) => step.vk > 0);
    if (steps.length === 0) {
      toast('没有可执行的步骤', 'error');
      return;
    }
    try {
      await invoke('settings.macro.test', { steps });
      toast('测试宏已发送，请留意当前焦点窗口', 'ok');
    } catch (e) {
      toast(`测试失败：${(e as Error).message}`, 'error');
    }
  };

  const doExport = async () => {
    if (!fmtCsv && !fmtJson && !fmtMd) {
      toast('请至少选择一种导出格式', 'error');
      return;
    }
    try {
      const result = await invoke<ExportResult>('settings.export', {
        range: Number(exportRange),
        csv: fmtCsv,
        json: fmtJson,
        markdown: fmtMd,
      });
      setExportResult(result.files.length ? result.files.join('\n') : '没有可导出的数据');
      toast(result.files.length ? `已导出 ${result.files.length} 个文件` : '没有可导出的数据', 'ok');
    } catch (e) {
      toast(`导出失败：${(e as Error).message}`, 'error');
    }
  };

  const executeWipe = async () => {
    setWipeStep(0);
    await run(() => invoke('settings.wipe'), '已清空全部监控数据');
    setExportResult('已清空全部监控数据（含历史报告与日聚合快照）。');
  };

  const cleanup = async () => {
    try {
      const result = await invoke<{ affected: number; dbSizeMb: number }>('settings.cleanup');
      await load();
      toast(`已清理 ${result.affected} 条，数据库 ${result.dbSizeMb.toFixed(1)} MB`, 'ok');
    } catch (e) {
      toast(`清理失败：${(e as Error).message}`, 'error');
    }
  };

  if (!data) {
    return (
      <div className="page">
        <PageHeader title="设置" subtitle="加载中…" />
        <EmptyState text="正在读取配置…" />
      </div>
    );
  }

  const current = SECTIONS.find((item) => item.key === section) ?? SECTIONS[0];

  return (
    <div className="page settings-page">
      <PageHeader title="设置" subtitle="采集、键盘与宏、外观与快捷键、数据与合规" />

      <div className="settings-shell">
        <aside className="settings-nav">
          {SECTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                className={`settings-nav-item ${section === item.key ? 'active' : ''}`}
                onClick={() => setSection(item.key)}
              >
                <span className="sn-icon">
                  <Icon size={15} strokeWidth={1.9} />
                </span>
                <span className="sn-text">
                  <span className="sn-label">{item.label}</span>
                  <span className="sn-desc">{item.desc}</span>
                </span>
              </button>
            );
          })}
          <div className="settings-nav-foot">
            键鼠监控 {data.version}
            <br />
            便携版 · 数据仅存本机
          </div>
        </aside>

        <div className="settings-panels">
          <SectionTitle title={current.label} desc={current.desc} />

          {section === 'capture' && (
            <>
              <div className="settings-metric-grid">
                <div className="settings-metric">
                  <span className="sm-label">运行权限</span>
                  <span className="sm-value">
                    {data.elevated ? (
                      <>
                        <BadgeCheck size={15} /> 管理员
                      </>
                    ) : (
                      <>
                        <Shield size={15} /> 普通用户
                      </>
                    )}
                  </span>
                  <span className="sm-hint">
                    {data.elevated ? '可采集提权应用' : '推荐；提权应用需管理员重启'}
                  </span>
                </div>
                <div className="settings-metric">
                  <span className="sm-label">明细保留</span>
                  <span className="sm-value">{data.retentionDays} 天</span>
                  <span className="sm-hint">聚合快照与报告永久保留</span>
                </div>
                <div className="settings-metric">
                  <span className="sm-label">排除名单</span>
                  <span className="sm-value">{data.excludes.length} 个应用</span>
                  <span className="sm-hint">命中应用完全不落库</span>
                </div>
                <div className="settings-metric">
                  <span className="sm-label">数据库</span>
                  <span className="sm-value">{data.dbSizeMb.toFixed(1)} MB</span>
                  <span className="sm-hint">{data.dataDir}</span>
                </div>
              </div>

              <Card title="采集与隐私" sub="窗口标题脱敏在采集源头生效，暂停时所有采集同时停止">
                <SettingRow title="窗口标题脱敏" desc="开启后只保留应用名，标题在采集源头丢弃">
                  <Switch checked={maskTitles} onChange={setMaskTitles} />
                </SettingRow>
                <SettingRow title="空闲判定阈值" desc="超过该时长无输入则不计入活跃时长（分钟）">
                  <input
                    className="input"
                    style={{ width: 84 }}
                    value={idleMinutes}
                    onChange={(e) => setIdleMinutes(e.target.value.replace(/\D/g, ''))}
                  />
                </SettingRow>
                <SettingRow title="明细数据保留天数" desc="到期自动滚动清理；聚合与报告永久保留">
                  <input
                    className="input"
                    style={{ width: 84 }}
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(e.target.value.replace(/\D/g, ''))}
                  />
                </SettingRow>
                <div className="settings-actions">
                  <button className="btn btn-primary btn-sm" onClick={saveBasic}>
                    保存
                  </button>
                </div>
              </Card>

              <Card title="排除名单" sub="命中的应用不记录应用名、标题、时段与按键">
                <div className="inline-form">
                  <input
                    className="input"
                    placeholder="输入进程名，如 1password 或 keepass.exe"
                    value={excludeInput}
                    onChange={(e) => setExcludeInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void addExclude()}
                  />
                  <button className="btn btn-secondary btn-sm" onClick={() => void addExclude()}>
                    <Plus size={13} /> 添加
                  </button>
                </div>
                <div className="chip-list">
                  {data.excludes.length === 0 && <span className="hint">暂无排除项</span>}
                  {data.excludes.map((name) => (
                    <span className="chip" key={name}>
                      {name}
                      <button
                        title="移出名单"
                        onClick={() => run(() => invoke('settings.excludes.remove', { name }), `已移除 ${name}`)}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              </Card>

              <Card title="运行权限" sub="普通权限更安全；需要统计管理员程序时再提权">
                <SettingRow
                  title={data.elevated ? '当前以管理员权限运行' : '当前以普通权限运行（推荐）'}
                  desc={
                    data.elevated
                      ? '可读取提权应用的窗口标题并统计其输入'
                      : '普通权限无法统计以管理员运行的程序'
                  }
                >
                  <span className={`tag ${data.elevated ? 'tag-ok' : ''}`}>
                    {data.elevated ? <BadgeCheck size={12} /> : <Shield size={12} />}
                    {data.elevated ? '已提权' : 'asInvoker'}
                  </span>
                </SettingRow>
                <div className="settings-actions">
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={data.elevated}
                    onClick={() =>
                      setConfirm({
                        title: '以管理员身份重启',
                        body:
                          '将以管理员身份重启应用，采集会中断数秒。\n\n提权后可统计“以管理员运行的程序”的键鼠与窗口标题；开机自启仍为普通权限。是否继续？',
                        okText: '提权重启',
                        action: async () => {
                          await invoke('settings.elevate');
                        },
                      })
                    }
                  >
                    提权重启
                  </button>
                </div>
              </Card>
            </>
          )}

          {section === 'keyboard' && (
            <>
              <Card
                title="键盘设备与键位布局"
                sub="启动时自动识别内置与外接键盘；按设备绑定真实键位，实时/统计都使用该布局"
                extra={
                  keyboardMeta ? (
                    <span className="tag">
                      {keyboardMeta.devices.filter((d) => d.connected).length} 个已连接
                    </span>
                  ) : undefined
                }
              >
                <div className="device-list">
                  <div className="device-row default">
                    <span className="device-dot" />
                    <div className="device-main">
                      <div className="device-name">全部设备 / 未识别设备</div>
                      <div className="device-meta">合计视图的默认布局，不影响已单独绑定的设备</div>
                    </div>
                    <select
                      className="select"
                      value={keyboardMeta?.defaultLayoutId ?? 'auto'}
                      onChange={(e) => void bindLayout('', e.target.value)}
                    >
                      <option value="auto">自动识别</option>
                      {(keyboardMeta?.layouts ?? []).map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {(keyboardMeta?.devices ?? []).length === 0 ? (
                    <EmptyState text="暂未识别到键盘设备，按任意键后刷新" />
                  ) : (
                    keyboardMeta?.devices.map((device) => {
                      const hit = (deviceHits[device.id] ?? 0) > Date.now();
                      return (
                        <div
                          className={`device-row ${hit ? 'is-hit' : ''} ${device.connected ? '' : 'is-offline'}`}
                          key={device.id}
                          title={device.id}
                        >
                          <span className="device-dot" />
                          <div className="device-main">
                            <div className="device-name">
                              {device.name}
                              {device.isLaptop && <span className="mini-tag">笔记本内置</span>}
                              {!device.connected && <span className="mini-tag">未连接</span>}
                            </div>
                            <div className="device-meta">
                              {device.vid ? `${device.vid}:${device.pid}` : '系统内置设备'}
                              {device.keyCount > 0 ? ` · 驱动报告 ${device.keyCount} 键` : ''}
                              {' · '}
                              {device.layoutId === 'auto'
                                ? `自动 → ${keyboardMeta?.layouts.find((l) => l.id === device.resolvedLayoutId)?.name ?? device.resolvedLayoutId}`
                                : '手动绑定'}
                            </div>
                          </div>
                          <select
                            className="select"
                            value={device.layoutId}
                            onChange={(e) => void bindLayout(device.id, e.target.value)}
                          >
                            <option value="auto">自动识别</option>
                            {(keyboardMeta?.layouts ?? []).map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="inline-form" style={{ marginTop: 10 }}>
                  <button className="btn btn-primary btn-sm" onClick={createLayout}>
                    <ImagePlus size={13} /> 从照片创建布局
                  </button>
                  <span className="hint">
                    上传键盘照片自动识别键位，识别后可拖动微调；没有照片也可以从预设起步。
                  </span>
                </div>
                <p className="hint">
                  按下键盘时，对应设备左侧圆点会闪绿，可据此确认哪一行是正在使用的键盘。
                  笔记本内置键盘常见 78/84 键，外接键盘可按实物选择 104/108/87 等。
                </p>
              </Card>

              {keyboardMeta?.activeLayout && (
                <Card title="布局预览" sub={`默认布局：${keyboardMeta.activeLayout.name}`}>
                  <KeyboardBoard layout={keyboardMeta.activeLayout} mode="plain" counts={{}} />
                </Card>
              )}

              {(() => {
                const customs = (keyboardMeta?.layouts ?? []).filter((item) => item.isCustom);
                if (!customs.length) return null;
                return (
                  <Card
                    title="自定义布局"
                    sub="照片识别或手工微调的布局；可编辑、删除，或在上方设备列表里绑定"
                  >
                    <div className="device-list">
                      {customs.map((item) => {
                        const bound = (keyboardMeta?.devices ?? []).filter(
                          (device) => device.layoutId === item.id,
                        );
                        return (
                          <div className="device-row" key={item.id}>
                            <span className="device-dot" />
                            <div className="device-main">
                              <div className="device-name">{item.name}</div>
                              <div className="device-meta">
                                {item.totalKeys} 键 ·{' '}
                                {bound.length
                                  ? `已绑定：${bound.map((device) => device.name).join('、')}`
                                  : '未绑定设备'}
                              </div>
                            </div>
                            <div className="inline-form">
                              <button
                                className="btn btn-ghost btn-sm"
                                onClick={() => void editLayout(item.id)}
                              >
                                编辑
                              </button>
                              <button
                                className="btn btn-danger btn-sm"
                                onClick={() => deleteLayout(item.id, item.name)}
                              >
                                <Trash2 size={12} /> 删除
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                );
              })()}

              <Card title="按键映射" sub="单键映射：按下源键时输出一组目标键（组合键按顺序按下、逆序抬起）">
                <div className="inline-form" style={{ marginBottom: 8 }}>
                  <select
                    className="select"
                    style={{ maxWidth: 200 }}
                    value={profile}
                    onChange={(e) => {
                      setProfile(e.target.value);
                      run(
                        () => invoke('settings.profile.select', { name: e.target.value }),
                        `已切换到方案「${e.target.value}」`,
                      );
                    }}
                  >
                    {data.profiles.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => run(() => invoke('settings.profile.create'), '已新建方案')}
                  >
                    <Plus size={13} /> 新建方案
                  </button>
                  <button
                    className="btn btn-danger btn-sm"
                    disabled={data.profiles.length <= 1}
                    onClick={() => {
                      const target = currentProfile;
                      if (!target) return;
                      setConfirm({
                        title: '删除方案',
                        body: `确定删除方案「${target.name}」？其下全部映射与宏将一并删除。`,
                        okText: '删除',
                        danger: true,
                        action: async () => {
                          await invoke('settings.profile.delete', { name: target.name });
                        },
                      });
                    }}
                  >
                    <Trash2 size={13} /> 删除方案
                  </button>
                  <span className="hint" style={{ marginLeft: 'auto' }}>
                    {currentProfile?.enabled ? '方案已启用' : '方案未启用'} · 面板热键 {data.hotkeys.panel}
                  </span>
                </div>

                {!currentProfile?.mappings?.length ? (
                  <EmptyState text="当前方案还没有按键映射" />
                ) : (
                  <div className="page-scroll" style={{ maxHeight: 240 }}>
                    {currentProfile.mappings.map((m) => (
                      <div className="mapping-row" key={m.fromKey}>
                        <span className="from">{m.fromText}</span>
                        <span className="arrow">→</span>
                        <span className="to">{m.toText}</span>
                        <span className="grow" />
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            run(() => invoke('settings.mapping.remove', { fromKey: m.fromKey }), '映射已删除')
                          }
                        >
                          <Trash2 size={12} /> 删除
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="capture-row">
                  <button
                    className={`btn btn-ghost btn-sm capture-btn ${listening === 'from' ? 'listening' : ''}`}
                    onClick={() => setListening('from')}
                  >
                    <Keyboard size={13} /> {listening === 'from' ? '请按下源键…' : fromLabel}
                  </button>
                  <span className="arrow" style={{ color: 'var(--text-tertiary)' }}>
                    →
                  </span>
                  <button
                    className={`btn btn-ghost btn-sm capture-btn ${listening === 'to' ? 'listening' : ''}`}
                    onClick={() => setListening('to')}
                  >
                    <RefreshCw size={13} />
                    {listening === 'to' ? '请按下目标键…' : toLabel}
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => void addMapping()}>
                    添加映射
                  </button>
                  <span className="hint">按 Esc 取消；目标键可带 Ctrl / Alt / Shift / Win</span>
                </div>
              </Card>

              <Card
                title="键盘宏"
                sub="一个触发键按顺序执行多步：支持点击、按下、抬起与每步延时"
                extra={
                  <button className="btn btn-primary btn-sm" onClick={() => openMacroEditor()}>
                    <Plus size={13} /> 新建宏
                  </button>
                }
              >
                {!currentProfile?.macros?.length ? (
                  <EmptyState text="当前方案还没有宏" />
                ) : (
                  <div className="macro-list">
                    {currentProfile.macros.map((macro) => (
                      <div className="macro-row" key={macro.fromKey}>
                        <span className="macro-trigger">{macro.fromText}</span>
                        <span className="macro-arrow">→</span>
                        <span className="macro-seq" title={macro.text}>
                          {macro.text || `${macro.steps.length} 步`}
                        </span>
                        <span className="macro-steps-count">{macro.steps.length} 步</span>
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => openMacroEditor(macro.fromKey, macro.steps)}
                        >
                          编辑
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            run(() => invoke('settings.macro.remove', { fromKey: macro.fromKey }), '宏已删除')
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="settings-note">
                  <Info size={13} />
                  <div>
                    <b>媒体键：</b>静音、音量±、播放/暂停、上一曲/下一曲、计算器等已内置键名，可直接作为触发键或宏步骤；
                    <b> G1–G6 / Fn 组合：</b>多数品牌由厂商驱动在固件层处理，Windows 不会产生独立键码，
                    系统层无法捕获。若厂商把它映射成 F13–F24 或普通按键，即可正常使用。
                  </div>
                </div>
              </Card>
            </>
          )}

          {section === 'overlay' && (
            <>
              <Card title="悬浮窗" sub="按键时在右下角浮出键名；点击时显示涟漪反馈">
                <SettingRow title="显示按键气泡悬浮窗" desc="按键时在右下角浮出键名">
                  <Switch checked={overlayEnabled} onChange={setOverlayEnabled} />
                </SettingRow>
                <SettingRow title="显示点击波纹" desc="鼠标点击时显示涟漪反馈">
                  <Switch checked={overlayClicks} onChange={setOverlayClicks} />
                </SettingRow>
                <SettingRow title="隐私模式" desc="只显示组合键，不显示普通字符键">
                  <Switch checked={overlayPrivacy} onChange={setOverlayPrivacy} />
                </SettingRow>
                <div className="settings-actions">
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      invoke('settings.overlay.editPosition').catch((e) => toast((e as Error).message, 'error'))
                    }
                  >
                    调整悬浮窗位置
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={saveOverlay}>
                    保存
                  </button>
                </div>
              </Card>

              <Card title="外观与启动" sub="主题与启动页立即生效并写入配置">
                <SettingRow title="界面主题" desc="浅色（白色为主）为默认，可随时切回暗色">
                  <Segmented
                    value={theme}
                    options={[
                      { value: 'light', label: '浅色' },
                      { value: 'dark', label: '暗色' },
                    ]}
                    onChange={setTheme}
                  />
                </SettingRow>
                <SettingRow title="启动页" desc="应用启动后默认打开的页面">
                  <select
                    className="select startup-select"
                    value={startupPage}
                    onChange={(e) => void changeStartupPage(e.target.value)}
                  >
                    {STARTUP_OPTIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </SettingRow>
              </Card>

              <Card title="全局快捷键" sub="保存后立即重新注册；至少包含一个修饰键">
                <div className="settings-hotkeys">
                  {HOTKEY_ROWS.map((row) => {
                    const listening = hotkeyListening === row.key;
                    return (
                      <div className="hotkey-row" key={row.key}>
                        <div className="setting-text">
                          <div className="t">{row.title}</div>
                          <div className="d">{row.desc}</div>
                        </div>
                        <div className="hotkey-actions">
                          <span className={`hotkey-combo ${listening ? 'is-listening' : ''}`}>
                            {listening
                              ? hotkeyPreview || '请按下组合键…'
                              : hotkeyText(hotkeys?.[row.key])}
                          </span>
                          <button
                            className={`btn btn-ghost btn-sm ${listening ? 'listening' : ''}`}
                            onClick={() => {
                              setHotkeyListening(row.key);
                              setHotkeyPreview('');
                            }}
                          >
                            重新录入
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="settings-actions">
                  <button className="btn btn-ghost btn-sm" onClick={() => void resetHotkeys()}>
                    恢复默认
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => void saveHotkeys()}>
                    保存快捷键
                  </button>
                </div>
                <p className="hint">录入时按 Esc 取消；仅按修饰键会显示预览，需再按一个普通按键才生效。</p>
              </Card>
            </>
          )}

          {section === 'data' && (
            <>
              <Card title="启动与数据保留" sub="自启为普通权限；清理只影响明细">
                <SettingRow title="开机自启" desc="写入当前用户启动项，普通权限启动">
                  <Switch
                    checked={data.autoStart}
                    onChange={(v) =>
                      run(
                        () => invoke('settings.autostart', { enabled: v }),
                        v ? '已开启开机自启' : '已关闭开机自启',
                      )
                    }
                  />
                </SettingRow>
                <SettingRow title="立即清理过期明细" desc={`当前数据库 ${data.dbSizeMb.toFixed(1)} MB`}>
                  <button className="btn btn-ghost btn-sm" onClick={() => void cleanup()}>
                    <Trash2 size={13} /> 立即清理
                  </button>
                </SettingRow>
                <p className="hint">保留策略只清理键鼠明细、窗口段与会话；日聚合快照与历史报告永久保留。</p>
              </Card>

              <Card title="数据导出" sub="CSV / JSON / Markdown，输出到 data\exports">
                <div className="setting-row">
                  <div className="setting-text">
                    <div className="t">导出范围</div>
                    <div className="d">导出后可在输出目录直接打开</div>
                  </div>
                  <select
                    className="select"
                    style={{ width: 130 }}
                    value={exportRange}
                    onChange={(e) => setExportRange(e.target.value)}
                  >
                    <option value="1">今天</option>
                    <option value="-1">昨天</option>
                    <option value="7">近 7 天</option>
                    <option value="30">近 30 天</option>
                  </select>
                </div>
                <div className="capture-row" style={{ paddingTop: 4 }}>
                  <label className="hint">
                    <input type="checkbox" checked={fmtCsv} onChange={(e) => setFmtCsv(e.target.checked)} /> CSV
                  </label>
                  <label className="hint">
                    <input type="checkbox" checked={fmtJson} onChange={(e) => setFmtJson(e.target.checked)} /> JSON
                  </label>
                  <label className="hint">
                    <input type="checkbox" checked={fmtMd} onChange={(e) => setFmtMd(e.target.checked)} /> Markdown
                  </label>
                  <span className="grow" style={{ flex: 1 }} />
                  <button className="btn btn-secondary btn-sm" onClick={() => void doExport()}>
                    <Download size={13} /> 导出
                  </button>
                </div>
                {exportResult && <pre className="ai-summary">{exportResult}</pre>}
              </Card>

              <Card title="数据管理" className="danger-zone">
                <SettingRow title="清空全部数据" desc="删除统计明细、窗口段、会话、日报与日聚合快照，不可恢复">
                  <button className="btn btn-danger btn-sm" onClick={() => setWipeStep(1)}>
                    <Trash2 size={13} /> 清空
                  </button>
                </SettingRow>
                <p className="hint">配置、按键映射、宏与已导出的外部文件不受影响。</p>
              </Card>
            </>
          )}

          {section === 'ai' && (
            <Card title="AI 增强" sub="仅发送脱敏统计摘要，发送前在报告页确认">
              <SettingRow title="启用 AI 增强" desc="使用兼容 OpenAI 协议的接口，默认 DeepSeek">
                <Switch checked={aiEnabled} onChange={setAiEnabled} />
              </SettingRow>
              <div className="inline-form" style={{ marginTop: 8, marginBottom: 8 }}>
                <input
                  className="input"
                  placeholder="Base URL"
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                />
                <input
                  className="input"
                  style={{ maxWidth: 160 }}
                  placeholder="模型名"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                />
              </div>
              <input
                className="input"
                style={{ width: '100%', marginBottom: 4 }}
                type="password"
                placeholder={
                  data.aiKeySet
                    ? 'API Key 已配置，留空则不修改'
                    : '输入 API Key（DPAPI 加密存储，本地免鉴权服务可留空）'
                }
                value={aiKey}
                onChange={(e) => setAiKey(e.target.value)}
              />
              <div className="settings-actions">
                <button className="btn btn-primary btn-sm" onClick={saveAi}>
                  保存
                </button>
                {data.aiKeySet && (
                  <button className="btn btn-secondary btn-sm" onClick={clearAiKey}>
                    清除密钥
                  </button>
                )}
              </div>
              <div className="settings-note">
                <Sparkles size={13} />
                <div>AI 只接收按键次数、应用时长、高频快捷键等脱敏摘要，不包含窗口标题与输入内容。</div>
              </div>
            </Card>
          )}

          {section === 'about' && (
            <>
              <Card title="关于" sub="版本、数据目录与全局热键">
                <div className="list">
                  <div className="list-row">
                    <span className="row-main">版本</span>
                    <span className="row-value">键鼠监控 {data.version}（便携版）</span>
                  </div>
                  <div className="list-row">
                    <span className="row-main">数据目录</span>
                    <span className="mono" style={{ textAlign: 'right' }}>
                      {data.dataDir}
                    </span>
                  </div>
                  <div className="list-row">
                    <span className="row-main">全局热键</span>
                    <span className="row-value">
                      面板 {data.hotkeys.panel} · 暂停 {data.hotkeys.capture} · 报告 {data.hotkeys.report}
                    </span>
                  </div>
                </div>
                <div className="settings-actions">
                  <button className="btn btn-ghost btn-sm" onClick={() => invoke('settings.consent')}>
                    查看采集说明
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => invoke('settings.openDataDir')}>
                    <FolderOpen size={13} /> 打开数据目录
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => invoke('settings.openLicenses')}>
                    第三方许可证
                  </button>
                </div>
              </Card>

              <Card title="隐私与合规" sub="本地优先，无遥测、无后台上传">
                <ul className="compliance-list">
                  <li>仅统计按键次数（键码计数），绝不记录输入的文字内容。</li>
                  <li>所有数据存储在应用同级 data 目录；无遥测、无后台上传。</li>
                  <li>排除名单在采集源头生效，命中应用的应用名、标题、时段与按键均不落库。</li>
                  <li>窗口标题脱敏开启后，标题在采集源头即被丢弃。</li>
                  <li>暂停采集时键盘、鼠标与窗口时段同时停止；数据可随时导出或彻底删除。</li>
                  <li>第三方组件许可证见发布目录 THIRD-PARTY-NOTICES.md。</li>
                </ul>
              </Card>
            </>
          )}
        </div>
      </div>

      <Modal
        open={macroOpen}
        wide
        title={macroEditKey ? '编辑宏' : '新建宏'}
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setMacroOpen(false)}>
              取消
            </button>
            <button className="btn btn-ghost" onClick={() => void testMacro()}>
              测试执行
            </button>
            <button className="btn btn-primary" onClick={() => void saveMacro()}>
              保存宏
            </button>
          </>
        }
        onClose={() => setMacroOpen(false)}
      >
        <div className="macro-editor">
          <div className="macro-trigger-row">
            <span className="mt-label">触发键</span>
            <button
              className={`btn btn-ghost btn-sm capture-btn ${listening === 'macro-trigger' ? 'listening' : ''}`}
              onClick={() => setListening('macro-trigger')}
            >
              <Keyboard size={13} />
              {macroFrom !== null
                ? keyName(macroFrom)
                : listening === 'macro-trigger'
                  ? '请按下触发键…'
                  : '点击捕获'}
            </button>
          </div>

          <div className="macro-steps-editor">
            {macroSteps.map((step, index) => (
              <div className="macro-step-row" key={index}>
                <span className="ms-index">{index + 1}</span>
                <button
                  className={`btn btn-ghost btn-sm ms-key ${typeof listening === 'object' && listening?.step === index ? 'listening' : ''}`}
                  onClick={() => setListening({ step: index })}
                >
                  {typeof listening === 'object' && listening?.step === index
                    ? '请按键…'
                    : step.vk > 0
                      ? keyName(step.vk)
                      : '捕获按键'}
                </button>
                <select
                  className="select ms-action"
                  value={step.action}
                  onChange={(e) =>
                    setMacroSteps((prev) =>
                      prev.map((item, i) =>
                        i === index ? { ...item, action: e.target.value as MacroStep['action'] } : item,
                      ),
                    )
                  }
                >
                  <option value="tap">点击</option>
                  <option value="down">按下</option>
                  <option value="up">抬起</option>
                </select>
                <label className="ms-delay">
                  延时
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={5000}
                    step={10}
                    value={step.delayMs}
                    onChange={(e) =>
                      setMacroSteps((prev) =>
                        prev.map((item, i) =>
                          i === index
                            ? { ...item, delayMs: Math.max(0, Math.min(5000, Number(e.target.value) || 0)) }
                            : item,
                        ),
                      )
                    }
                  />
                  ms
                </label>
                <button
                  className="btn btn-ghost btn-sm"
                  title="删除该步骤"
                  onClick={() => setMacroSteps((prev) => prev.filter((_, i) => i !== index))}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>

          <div className="macro-editor-actions">
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setMacroSteps((prev) => [...prev, emptyStep()])}
            >
              <Plus size={13} /> 添加步骤
            </button>
            <span className="hint">延时 = 执行该步骤前等待的毫秒数；组合键请按“按下 Ctrl → 点击 C → 抬起 Ctrl”拆步</span>
          </div>

          <div className="settings-note">
            <ListChecks size={13} />
            <div>
              触发键按下时原键会被拦截，只执行宏。测试执行会真的向当前焦点窗口发送按键，请先确认光标位置。
            </div>
          </div>
        </div>
      </Modal>

      <KeyboardLayoutWizard
        open={layoutWizardOpen}
        initialLayout={editingLayout}
        devices={keyboardMeta?.devices ?? []}
        layouts={keyboardMeta?.layouts ?? []}
        onClose={() => {
          setLayoutWizardOpen(false);
          setEditingLayout(null);
        }}
        onSaved={() => void refreshKeyboards()}
      />

      <Modal
        open={!!confirm}
        title={confirm?.title ?? ''}
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setConfirm(null)}>
              取消
            </button>
            <button
              className={`btn ${confirm?.danger ? 'btn-danger' : 'btn-primary'}`}
              onClick={async () => {
                const action = confirm?.action;
                setConfirm(null);
                if (action) await action();
              }}
            >
              {confirm?.okText ?? '确定'}
            </button>
          </>
        }
        onClose={() => setConfirm(null)}
      >
        {confirm?.body}
      </Modal>

      <Modal
        open={wipeStep > 0}
        title={wipeStep === 1 ? '危险操作确认' : '最后确认'}
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setWipeStep(0)}>
              取消
            </button>
            <button
              className="btn btn-danger"
              onClick={() => (wipeStep === 1 ? setWipeStep(2) : void executeWipe())}
            >
              {wipeStep === 1 ? '继续' : '确认清空'}
            </button>
          </>
        }
        onClose={() => setWipeStep(0)}
      >
        {wipeStep === 1
          ? '将彻底删除本机全部监控数据（统计明细、窗口段、会话、日报与日聚合快照），此操作不可恢复！\n\n配置、映射与已导出的外部文件不受影响。确定继续吗？'
          : '最后确认：删除后历史报表将全部清空，是否继续？'}
      </Modal>
    </div>
  );
}
