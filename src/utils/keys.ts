/** 虚拟键码 ↔ 名称 / 浏览器键盘事件映射（与 Core/KeyNameHelper.cs 保持同名口径）。 */

const NAMES: Record<number, string> = {
  0x08: 'Backspace',
  0x09: 'Tab',
  0x0d: 'Enter',
  0x10: 'Shift',
  0x11: 'Ctrl',
  0x12: 'Alt',
  0x13: 'Pause',
  0x14: 'CapsLock',
  0x1b: 'Esc',
  0x20: 'Space',
  0x21: 'PageUp',
  0x22: 'PageDown',
  0x23: 'End',
  0x24: 'Home',
  0x25: '←',
  0x26: '↑',
  0x27: '→',
  0x28: '↓',
  0x2c: 'PrintScreen',
  0x2d: 'Insert',
  0x2e: 'Delete',
  0x5b: 'Win',
  0x5c: 'RWin',
  0x5d: 'Menu',
  0x60: 'Num0',
  0x61: 'Num1',
  0x62: 'Num2',
  0x63: 'Num3',
  0x64: 'Num4',
  0x65: 'Num5',
  0x66: 'Num6',
  0x67: 'Num7',
  0x68: 'Num8',
  0x69: 'Num9',
  0x6a: 'Num*',
  0x6b: 'Num+',
  0x6d: 'Num-',
  0x6e: 'Num.',
  0x6f: 'Num/',
  0x70: 'F1',
  0x71: 'F2',
  0x72: 'F3',
  0x73: 'F4',
  0x74: 'F5',
  0x75: 'F6',
  0x76: 'F7',
  0x77: 'F8',
  0x78: 'F9',
  0x79: 'F10',
  0x7a: 'F11',
  0x7b: 'F12',
  0x7c: 'F13',
  0x7d: 'F14',
  0x7e: 'F15',
  0x7f: 'F16',
  0x80: 'F17',
  0x81: 'F18',
  0x82: 'F19',
  0x83: 'F20',
  0x84: 'F21',
  0x85: 'F22',
  0x86: 'F23',
  0x87: 'F24',
  0x90: 'NumLock',
  0x91: 'ScrollLock',
  0xa0: 'LShift',
  0xa1: 'RShift',
  0xa2: 'LCtrl',
  0xa3: 'RCtrl',
  0xa4: 'LAlt',
  0xa5: 'RAlt',
  0xa6: '浏览器后退',
  0xa7: '浏览器前进',
  0xa8: '浏览器刷新',
  0xa9: '浏览器停止',
  0xaa: '浏览器搜索',
  0xab: '浏览器收藏',
  0xac: '浏览器主页',
  0xad: '静音',
  0xae: '音量-',
  0xaf: '音量+',
  0xb0: '上一曲',
  0xb1: '下一曲',
  0xb2: '停止播放',
  0xb3: '播放/暂停',
  0xb4: '邮件',
  0xb5: '媒体选择',
  0xb6: '应用1',
  0xb7: '计算器',
  0x5f: 'Sleep',
  0xba: ';',
  0xbb: '=',
  0xbc: ',',
  0xbd: '-',
  0xbe: '.',
  0xbf: '/',
  0xc0: '`',
  0xdb: '[',
  0xdc: '\\',
  0xdd: ']',
  0xde: "'",
};

export function keyName(vk: number): string {
  if (NAMES[vk]) return NAMES[vk];
  if (vk >= 0x30 && vk <= 0x39) return String.fromCharCode(vk);
  if (vk >= 0x41 && vk <= 0x5a) return String.fromCharCode(vk);
  return `VK${vk}`;
}

export function isModifierVk(vk: number): boolean {
  return [0x10, 0x11, 0x12, 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0x5b, 0x5c].includes(vk);
}

/** 主键 vk → Shift 上档字符（键帽上排印字）；字母/功能键不在此表。 */
const SHIFT_LEGENDS: Record<number, string> = {
  0x30: ')',
  0x31: '!',
  0x32: '@',
  0x33: '#',
  0x34: '$',
  0x35: '%',
  0x36: '^',
  0x37: '&',
  0x38: '*',
  0x39: '(',
  0xba: ':',
  0xbb: '+',
  0xbc: '<',
  0xbd: '_',
  0xbe: '>',
  0xbf: '?',
  0xc0: '~',
  0xdb: '{',
  0xdc: '|',
  0xdd: '}',
  0xde: '"',
};

/** 按住 Shift 时该物理键输出的字符；无对应字符（字母/功能键）返回 null。 */
export function shiftCharOf(vk: number): string | null {
  return SHIFT_LEGENDS[vk] ?? null;
}

/** 浏览器 KeyboardEvent.key 是否为修饰键（区分左右由 vkOfEvent 负责）。 */
export function isModifierKeyName(key: string): boolean {
  return key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta';
}

/** 键帽标签是否为占位/空（照片识别未匹配时写入 '?'）。 */
export function isPlaceholderLabel(label: string | undefined): boolean {
  const text = (label ?? '').trim();
  return !text || text === '?' || text === '？';
}

/**
 * 由实际输入值推导键帽标签（以浏览器 KeyboardEvent.key 为准）：
 * - 单字符输入（含 Shift 后的 ! ? { 等）直接用输入值，字母统一大写；
 * - 空格、Enter、方向键等多字符用键名。
 */
export function labelOfInput(input: string, vk: number): string {
  if (input && input.length === 1 && input !== ' ') {
    return /[a-z]/.test(input) ? input.toUpperCase() : input;
  }
  return keyName(vk);
}

/** 浏览器键盘事件 → Windows 虚拟键码（keyCode 在 Chromium 中仍可用于字母/数字/功能键）。 */
export function vkOfEvent(e: KeyboardEvent): number {
  switch (e.key) {
    case 'Control':
      return e.location === 2 ? 0xa3 : 0xa2;
    case 'Shift':
      return e.location === 2 ? 0xa1 : 0xa0;
    case 'Alt':
      return e.location === 2 ? 0xa5 : 0xa4;
    case 'Meta':
      return e.location === 2 ? 0x5c : 0x5b;
    default:
      return e.keyCode || 0;
  }
}

/** 目标键序列：修饰键（Ctrl/Alt/Shift/Win）+ 主键，与 WPF 捕获口径一致。 */
export function targetKeysOfEvent(e: KeyboardEvent, mainVk: number): number[] {
  const keys: number[] = [];
  if (e.ctrlKey) keys.push(0xa2);
  if (e.altKey) keys.push(0xa4);
  if (e.shiftKey) keys.push(0xa0);
  if (e.metaKey) keys.push(0x5b);
  if (!isModifierVk(mainVk)) keys.push(mainVk);
  return keys.length ? keys : [mainVk];
}
