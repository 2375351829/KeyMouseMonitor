/** 采集线程 → 主进程的事件协议。 */

export interface CollectorKeyEvent {
  kind: 'key';
  vk: number;
  scanCode: number;
  ts: number;
  /** Raw Input 设备路径；钩子注入或旧数据可能为空。 */
  deviceId?: string;
  /** false 表示修饰键抬起（仅用于清理组合键状态，不计数）。 */
  down?: boolean;
}

export interface CollectorButtonEvent {
  kind: 'button';
  button: 'left' | 'right' | 'middle' | 'x1' | 'x2';
  down: boolean;
  x: number;
  y: number;
  ts: number;
}

export interface CollectorWheelEvent {
  kind: 'wheel';
  delta: number;
  ts: number;
}

export interface CollectorMoveEvent {
  kind: 'move';
  distance: number;
  x: number;
  y: number;
  ts: number;
}

export interface CollectorForegroundEvent {
  kind: 'foreground';
  exe: string;
  title: string;
  ts: number;
}

export interface CollectorIdleEvent {
  kind: 'idle';
  idle: boolean;
  idleSec: number;
  ts: number;
}

export interface CollectorSessionEvent {
  kind: 'session';
  type: 'lock' | 'unlock' | 'boot' | 'shutdown' | 'sleep' | 'resume';
  ts: number;
}

export type CollectorEvent =
  | CollectorKeyEvent
  | CollectorButtonEvent
  | CollectorWheelEvent
  | CollectorMoveEvent
  | CollectorForegroundEvent
  | CollectorIdleEvent
  | CollectorSessionEvent;

export type CollectorToMain =
  | { type: 'events'; events: CollectorEvent[] }
  | { type: 'status'; ok: boolean; message: string; hwnd?: string }
  | { type: 'devices'; devices: KeyboardDeviceInfo[] }
  | { type: 'keydown'; vk: number; deviceId: string; ms: number; modVks?: number[] }
  | { type: 'keyup'; vk: number; deviceId: string; ms: number; modVks?: number[] }
  /** 录入拦截模式下被吞掉的按键（含媒体键），由 UI 用于逐行录入 */
  | { type: 'capture-key'; vk: number; shifted: boolean; ms: number }
  | { type: 'ready' };

export type MainToCollector =
  | { type: 'stop' }
  | { type: 'config'; idleThresholdSec: number; allowInjectedMapping?: boolean }
  | { type: 'mapping'; mappings: Record<number, number[]>; macros: Record<number, MacroStep[]> }
  | { type: 'capture-mode'; enabled: boolean }
  | { type: 'macro-test'; steps: MacroStep[] };

/** Raw Input 枚举到的键盘设备（用于按设备绑定布局）。 */
export interface KeyboardDeviceInfo {
  /** 稳定 id：去掉 \\?\ 前缀的设备路径 */
  id: string;
  name: string;
  vendor: string;
  product: string;
  vid: string;
  pid: string;
  isLaptop: boolean;
  /** 驱动报告的按键总数，仅作提示 */
  keyCount: number;
  connected: boolean;
}

export interface MacroStep {
  vk: number;
  action: 'down' | 'up' | 'tap';
  delayMs: number;
}

export interface TrackPoint {
  x: number;
  y: number;
  ts: number;
}

export interface RecentKey {
  vk: number;
  modifiers: number;
  mapped: number[];
  ts: number;
  exe: string;
}

export interface LiveSnapshot {
  keys: number[];
  clicks: number[];
  wheels: number[];
  currentApp: string;
  currentTitle: string;
  track: TrackPoint[];
  recentKeys: RecentKey[];
}
