/** 桥接 API 数据契约：与 C# Bridge/ApiRouter 的返回结构一一对应（camelCase）。 */

/** 全局快捷键的原始键位（用于设置页回显与重新录入）。 */
export interface HotkeyValue {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  win: boolean;
  keyCode: number;
}

export interface AppStatus {
  paused: boolean;
  elevated: boolean;
  version: string;
  dataDir: string;
  captureEnabled: boolean;
  maskTitles: boolean;
  aiEnabled: boolean;
  overlayEnabled: boolean;
  overlayShowClicks: boolean;
  overlayHidePlainKeys: boolean;
  autoStart: boolean;
  retentionDays: number;
  idleThresholdSec: number;
  dbSizeMb: number;
  startupPage: string;
  hotkeys: { panel: string; capture: string; report: string };
  theme: 'light' | 'dark';
}

export interface HourPoint {
  hour: number;
  keyCount: number;
  clickCount: number;
}

export interface AppDuration {
  exe: string;
  totalSec: number;
  activeSec: number;
  wheel?: number;
}

export interface DashboardSnapshot {
  todayKeys: number;
  todayClicks: number;
  todayWheel: number;
  todayDistancePx: number;
  activeSec: number;
  hourly: HourPoint[];
  topApps: AppDuration[];
  locks: number;
  boots: number;
  sessionTotal: number;
  currentApp: string;
  currentTitle: string;
}

/** 实时轨迹点（最近 60 秒，不落库）。 */
export interface LiveTrackPoint {
  x: number;
  y: number;
  t: number;
}

/** 最近按键流（含映射结果）。 */
export interface RecentKey {
  vk: number;
  key: string;
  modifiers: number;
  modText: string;
  mapped: number[];
  mappedText: string;
  exe: string;
  ts: number;
}

export interface LiveSnapshot {
  keys: number[];
  clicks: number[];
  wheels: number[];
  currentApp: string;
  currentTitle: string;
  track: LiveTrackPoint[];
  recentKeys: RecentKey[];
}

/** 实时键盘脉冲：键码 + 服务器毫秒时间（增量拉取用）。 */
export interface KeyPulse {
  vk: number;
  ms: number;
}

export interface KeyPulseSnapshot {
  /** 服务器毫秒时间，作为下次游标 */
  now: number;
  pulses: KeyPulse[];
}

export interface TrendPoint {
  label: string;
  keys: number;
  clicks: number;
  wheel?: number;
}

export interface TrendSnapshot {
  totalKeys: number;
  totalClicks: number;
  totalWheel: number;
  activeSec: number;
  distancePx: number;
  perDay: boolean;
  series: TrendPoint[];
  topApps: AppDuration[];
  hourAvg: number[];
}

export interface KeyCap {
  /** 同一 vk 可能出现多次（主回车 / 小键盘回车） */
  id?: string;
  vk: number;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  group?: 'alpha' | 'fn' | 'nav' | 'arrow' | 'numpad' | 'media';
}

export type LayoutKind = 'full' | 'tkl' | 'compact' | 'laptop' | 'mini' | 'custom';

export interface KeyboardLayout {
  id: string;
  name: string;
  kind: LayoutKind;
  totalKeys: number;
  width: number;
  height: number;
  hasNumpad: boolean;
  caps: KeyCap[];
}

export interface KeyboardLayoutMeta {
  id: string;
  name: string;
  kind: LayoutKind;
  totalKeys: number;
  hasNumpad: boolean;
  isCustom?: boolean;
}

export interface KeyboardDevice {
  id: string;
  name: string;
  vendor: string;
  product: string;
  vid: string;
  pid: string;
  isLaptop: boolean;
  keyCount: number;
  connected: boolean;
  autoLayoutId: string;
  layoutId: string;
  resolvedLayoutId: string;
}

export interface KeyboardBinding {
  deviceId: string;
  deviceName: string;
  layoutId: string;
}

export interface KeyboardMeta {
  devices: KeyboardDevice[];
  layouts: KeyboardLayoutMeta[];
  defaultLayoutId: string;
  activeLayoutId: string;
  activeLayout: KeyboardLayout;
  desktopBindings: KeyboardBinding[];
}

/** 保存自定义布局的提交参数；带 id 表示覆盖更新。 */
export interface KeyboardLayoutSavePayload {
  id?: string | null;
  name: string;
  caps: KeyCap[];
  bindDeviceId?: string | null;
}

export interface KeyboardLayoutSaveResult {
  ok: boolean;
  layout: KeyboardLayout;
  activeLayoutId: string;
}

export interface KeyboardLayoutDeleteResult {
  ok: boolean;
  unboundDevices: string[];
}

export interface LiveKeyEvent {
  vk: number;
  deviceId: string;
  ms: number;
  /** 该次按键发生时仍按住的修饰键（左右分开），用于补亮订阅前已按下的 Shift/Ctrl/Alt/Win。 */
  modVks?: number[];
}

export interface KeyRank {
  key: string;
  count: number;
}

/** 虚拟屏边界（多显示器归一化用）。 */
export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 当日轨迹分钟段（采样点 [x, y]）。 */
export interface TrackSegment {
  minute: number;
  points: number[][];
}

export interface HeatmapSnapshot {
  apps: string[];
  selectedApp: string;
  selectedDevice: string;
  devices: Array<{ id: string; name: string; count: number }>;
  keyCounts: Record<string, number>;
  mouseHeat: Record<string, number>;
  keyRanks: KeyRank[];
  totalKeys: number;
  totalClicks: number;
  screen: ScreenRect;
  track: TrackSegment[];
}

export interface TitleDuration {
  title: string;
  totalSec: number;
}

export interface UsageSegment {
  startTs: number;
  endTs: number;
  activeSec: number;
  title: string;
}

export interface AppDetail {
  exe: string;
  totalSec: number;
  activeSec: number;
  wheel: number;
  clicks: number;
  distancePx: number;
  totalKeys: number;
  titles: TitleDuration[];
  segments: UsageSegment[];
  keys: KeyRank[];
}

export type SessionEventType = 'lock' | 'unlock' | 'boot' | 'shutdown' | 'sleep' | 'resume' | 'other';

export interface SessionEvent {
  ts: number;
  type: SessionEventType;
  note: string;
}

export interface SessionsSnapshot {
  lockToday: number;
  lockWeek: number;
  bootToday: string;
  events: SessionEvent[];
}

export interface ReportItem {
  id: number;
  date: string;
  period: string;
  periodText: string;
  createdTs: number;
  content: string;
}

export interface GeneratedReport {
  label: string;
  period: string;
  markdown: string;
  aiSummary: string;
  aiEnabled: boolean;
}

export interface MappingItem {
  fromKey: number;
  fromText: string;
  toKeys: number[];
  toText: string;
}

export type MacroAction = 'down' | 'up' | 'tap';

export interface MacroStep {
  vk: number;
  action: MacroAction;
  delayMs: number;
}

export interface MacroItem {
  fromKey: number;
  fromText: string;
  steps: MacroStep[];
  text: string;
}

export interface ProfileItem {
  name: string;
  enabled: boolean;
  mappings: MappingItem[];
  macros: MacroItem[];
}

export interface SettingsData {
  maskTitles: boolean;
  idleMinutes: number;
  retentionDays: number;
  overlayEnabled: boolean;
  overlayShowClicks: boolean;
  overlayHidePlainKeys: boolean;
  autoStart: boolean;
  aiEnabled: boolean;
  aiBaseUrl: string;
  aiModel: string;
  aiKeySet: boolean;
  dbSizeMb: number;
  version: string;
  dataDir: string;
  elevated: boolean;
  excludes: string[];
  profiles: ProfileItem[];
  activeProfile: string;
  keyboardLayoutId: string;
  keyboardBindings: KeyboardBinding[];
  hotkeys: { panel: string; capture: string; report: string };
  hotkeyValues: { panel: HotkeyValue; capture: HotkeyValue; report: HotkeyValue };
  startupPage: string;
}

export interface ExportResult {
  files: string[];
}
