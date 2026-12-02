import fs from 'node:fs';
import path from 'node:path';

export type MacroAction = 'down' | 'up' | 'tap';

/** 宏步骤：delayMs 表示"执行本步之前等待多久"。 */
export interface MacroStep {
  vk: number;
  action: MacroAction;
  delayMs: number;
}

export interface KeyMapProfile {
  name: string;
  enabled: boolean;
  mappings: Record<string, number[]>;
  macros: Record<string, MacroStep[]>;
}

/** 键盘设备 → 布局绑定（deviceId 为 Raw Input 设备路径）。 */
export interface KeyboardBinding {
  deviceId: string;
  deviceName: string;
  layoutId: string;
}

export interface HotkeyAction {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  win: boolean;
  keyCode: number;
}

export interface AppConfig {
  captureEnabled: boolean;
  idleThresholdSec: number;
  excludedApps: string[];
  maskWindowTitles: boolean;

  overlayEnabled: boolean;
  overlayShowClicks: boolean;
  overlayHidePlainKeys: boolean;
  overlayLeft: number;
  overlayTop: number;
  overlayScale: number;

  keyMapProfiles: KeyMapProfile[];
  activeKeyMapProfile: string;
  /** 全局默认键盘布局；auto 表示按设备自动推断。 */
  keyboardLayoutId: string;
  keyboardBindings: KeyboardBinding[];

  hotkeyTogglePanel: HotkeyAction;
  hotkeyToggleCapture: HotkeyAction;
  hotkeyGenerateReport: HotkeyAction;

  autoStart: boolean;
  retentionDays: number;
  dbSizeWarnMb: number;
  theme: 'light' | 'dark';
  securityGuideConfirmed: boolean;
  /** 启动后默认打开的页面（前台路由 key）。 */
  startupPage: string;

  aiEnabled: boolean;
  aiBaseUrl: string;
  aiApiKeyCipher: string;
  aiModel: string;
}

/** 允许作为启动页的路由 key。 */
export const STARTUP_PAGES = ['dashboard', 'trends', 'heatmap', 'apps', 'sessions', 'reports', 'settings'] as const;

const DEFAULT_HOTKEY = (keyCode: number): HotkeyAction => ({
  ctrl: true,
  alt: false,
  shift: true,
  win: false,
  keyCode,
});

/** 快捷键默认值（重置时使用，注意调用方需自行克隆）。 */
export function defaultHotkeys(): {
  panel: HotkeyAction;
  capture: HotkeyAction;
  report: HotkeyAction;
} {
  return {
    panel: DEFAULT_HOTKEY(0x4b),
    capture: DEFAULT_HOTKEY(0x7b),
    report: DEFAULT_HOTKEY(0x52),
  };
}

export const DEFAULT_HOTKEYS = defaultHotkeys();

export function defaultConfig(): AppConfig {
  return {
    captureEnabled: true,
    idleThresholdSec: 300,
    excludedApps: ['1password', 'keepassxc', 'keepass'],
    maskWindowTitles: false,

    overlayEnabled: true,
    overlayShowClicks: true,
    overlayHidePlainKeys: false,
    overlayLeft: Number.NaN,
    overlayTop: Number.NaN,
    overlayScale: 1,

    keyMapProfiles: [{ name: '默认', enabled: true, mappings: {}, macros: {} }],
    activeKeyMapProfile: '默认',
    keyboardLayoutId: 'auto',
    keyboardBindings: [],

    hotkeyTogglePanel: DEFAULT_HOTKEY(0x4b),
    hotkeyToggleCapture: DEFAULT_HOTKEY(0x7b),
    hotkeyGenerateReport: DEFAULT_HOTKEY(0x52),

    autoStart: false,
    retentionDays: 90,
    dbSizeWarnMb: 500,
    theme: 'light',
    securityGuideConfirmed: false,
    startupPage: 'dashboard',

    aiEnabled: false,
    aiBaseUrl: 'https://api.deepseek.com',
    aiApiKeyCipher: '',
    aiModel: 'deepseek-chat',
  };
}

function toNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value === 'NaN') return Number.NaN;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isVk(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= 0xff;
}

/** 校验并归一化单个全局快捷键，不合法时回退默认值。 */
function sanitizeHotkey(raw: unknown, fallback: HotkeyAction): HotkeyAction {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const src = raw as Record<string, any>;
  const keyCode = Number(src.keyCode);
  if (!isVk(keyCode)) return { ...fallback };
  return {
    ctrl: src.ctrl === true,
    alt: src.alt === true,
    shift: src.shift === true,
    win: src.win === true,
    keyCode,
  };
}

export function sanitizeMacro(raw: unknown): MacroStep[] {
  if (!Array.isArray(raw)) return [];
  const steps: MacroStep[] = [];
  for (const item of raw.slice(0, 64)) {
    const vk = Number(item?.vk);
    if (!isVk(vk)) continue;
    const action: MacroAction =
      item?.action === 'down' || item?.action === 'up' ? item.action : 'tap';
    const delayMs = Math.max(0, Math.min(5000, Math.round(Number(item?.delayMs) || 0)));
    steps.push({ vk, action, delayMs });
  }
  return steps;
}

function normalize(raw: unknown): AppConfig {
  const base = defaultConfig();
  if (!raw || typeof raw !== 'object') return base;
  const src = raw as Record<string, any>;
  const cfg: AppConfig = {
    ...base,
    ...src,
    idleThresholdSec: toNumber(src.idleThresholdSec, base.idleThresholdSec),
    overlayLeft: toNumber(src.overlayLeft, Number.NaN),
    overlayTop: toNumber(src.overlayTop, Number.NaN),
    overlayScale: toNumber(src.overlayScale, 1),
    retentionDays: toNumber(src.retentionDays, base.retentionDays),
    dbSizeWarnMb: toNumber(src.dbSizeWarnMb, base.dbSizeWarnMb),
    theme: src.theme === 'dark' ? 'dark' : 'light',
    excludedApps: Array.isArray(src.excludedApps)
      ? src.excludedApps.map((v: unknown) => String(v)).filter(Boolean)
      : base.excludedApps,
  };
  if (!Array.isArray(cfg.keyMapProfiles) || cfg.keyMapProfiles.length === 0) {
    cfg.keyMapProfiles = [{ name: '默认', enabled: true, mappings: {}, macros: {} }];
  }
  cfg.keyMapProfiles = cfg.keyMapProfiles.map((profile: KeyMapProfile) => ({
    name: String(profile?.name || '默认'),
    enabled: profile?.enabled !== false,
    mappings:
      profile?.mappings && typeof profile.mappings === 'object'
        ? Object.fromEntries(
            Object.entries(profile.mappings)
              .map(([key, value]) => [key, Array.isArray(value) ? value.map(Number).filter(isVk) : []])
              .filter(([, value]) => (value as number[]).length > 0),
          )
        : {},
    macros:
      profile?.macros && typeof profile.macros === 'object'
        ? Object.fromEntries(
            Object.entries(profile.macros)
              .map(([key, value]) => [key, sanitizeMacro(value)])
              .filter(([, value]) => (value as MacroStep[]).length > 0),
          )
        : {},
  }));
  if (!cfg.keyMapProfiles.some((p) => p.name === cfg.activeKeyMapProfile)) {
    cfg.activeKeyMapProfile = cfg.keyMapProfiles[0].name;
  }
  cfg.keyboardLayoutId = typeof src.keyboardLayoutId === 'string' ? src.keyboardLayoutId : 'auto';
  cfg.keyboardBindings = Array.isArray(src.keyboardBindings)
    ? src.keyboardBindings
        .map((item: any) => ({
          deviceId: String(item?.deviceId || ''),
          deviceName: String(item?.deviceName || ''),
          layoutId: String(item?.layoutId || 'auto'),
        }))
        .filter((item: KeyboardBinding) => item.deviceId && item.layoutId)
    : [];
  cfg.hotkeyTogglePanel = sanitizeHotkey(src.hotkeyTogglePanel, base.hotkeyTogglePanel);
  cfg.hotkeyToggleCapture = sanitizeHotkey(src.hotkeyToggleCapture, base.hotkeyToggleCapture);
  cfg.hotkeyGenerateReport = sanitizeHotkey(src.hotkeyGenerateReport, base.hotkeyGenerateReport);
  cfg.startupPage = STARTUP_PAGES.includes(src.startupPage) ? src.startupPage : 'dashboard';
  return cfg;
}

export function loadConfig(file: string): AppConfig {
  try {
    if (!fs.existsSync(file)) return defaultConfig();
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return normalize(JSON.parse(text));
  } catch {
    return defaultConfig();
  }
}

export function saveConfig(file: string, cfg: AppConfig): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const json = JSON.stringify(
    cfg,
    (_key, value) => {
      if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
      return value;
    },
    2,
  );
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, json, 'utf8');
  fs.renameSync(tmp, file);
}

export function activeMappings(cfg: AppConfig): Record<number, number[]> {
  const profile = cfg.keyMapProfiles.find((p) => p.name === cfg.activeKeyMapProfile);
  if (!profile || !profile.enabled) return {};
  const result: Record<number, number[]> = {};
  for (const [key, value] of Object.entries(profile.mappings || {})) {
    const vk = Number(key);
    if (Number.isFinite(vk) && Array.isArray(value)) result[vk] = value.map(Number);
  }
  return result;
}

export function activeMacros(cfg: AppConfig): Record<number, MacroStep[]> {
  const profile = cfg.keyMapProfiles.find((p) => p.name === cfg.activeKeyMapProfile);
  if (!profile || !profile.enabled) return {};
  const result: Record<number, MacroStep[]> = {};
  for (const [key, value] of Object.entries(profile.macros || {})) {
    const vk = Number(key);
    if (Number.isFinite(vk) && Array.isArray(value) && value.length > 0) result[vk] = value;
  }
  return result;
}

export function hotkeyText(hotkey: HotkeyAction, keyName: (vk: number) => string): string {
  const parts: string[] = [];
  if (hotkey.ctrl) parts.push('Ctrl');
  if (hotkey.alt) parts.push('Alt');
  if (hotkey.shift) parts.push('Shift');
  if (hotkey.win) parts.push('Win');
  parts.push(keyName(hotkey.keyCode));
  return parts.join('+');
}
