/** 虚拟键码 → 友好键名（含多媒体键与扩展功能键）。 */

const NAMES: Record<number, string> = {
  0x08: 'Backspace', 0x09: 'Tab', 0x0d: 'Enter', 0x10: 'Shift',
  0x11: 'Ctrl', 0x12: 'Alt', 0x13: 'Pause', 0x14: 'CapsLock',
  0x1b: 'Esc', 0x20: 'Space', 0x21: 'PageUp', 0x22: 'PageDown',
  0x23: 'End', 0x24: 'Home', 0x25: '←', 0x26: '↑',
  0x27: '→', 0x28: '↓', 0x2c: 'PrintScreen', 0x2d: 'Insert',
  0x2e: 'Delete', 0x5b: 'Win', 0x5c: 'RWin', 0x5d: 'Menu',
  0x60: 'Num0', 0x61: 'Num1', 0x62: 'Num2', 0x63: 'Num3',
  0x64: 'Num4', 0x65: 'Num5', 0x66: 'Num6', 0x67: 'Num7',
  0x68: 'Num8', 0x69: 'Num9', 0x6a: 'Num*', 0x6b: 'Num+',
  0x6d: 'Num-', 0x6e: 'Num.', 0x6f: 'Num/',
  0x70: 'F1', 0x71: 'F2', 0x72: 'F3', 0x73: 'F4',
  0x74: 'F5', 0x75: 'F6', 0x76: 'F7', 0x77: 'F8',
  0x78: 'F9', 0x79: 'F10', 0x7a: 'F11', 0x7b: 'F12',
  0x7c: 'F13', 0x7d: 'F14', 0x7e: 'F15', 0x7f: 'F16',
  0x80: 'F17', 0x81: 'F18', 0x82: 'F19', 0x83: 'F20',
  0x84: 'F21', 0x85: 'F22', 0x86: 'F23', 0x87: 'F24',
  0x90: 'NumLock', 0x91: 'ScrollLock',
  0xa0: 'LShift', 0xa1: 'RShift', 0xa2: 'LCtrl', 0xa3: 'RCtrl',
  0xa4: 'LAlt', 0xa5: 'RAlt',
  0xa6: '浏览器后退', 0xa7: '浏览器前进', 0xa8: '浏览器刷新',
  0xa9: '浏览器停止', 0xaa: '浏览器搜索', 0xab: '浏览器收藏',
  0xac: '浏览器主页', 0xad: '静音', 0xae: '音量-', 0xaf: '音量+',
  0xb0: '上一曲', 0xb1: '下一曲', 0xb2: '停止播放', 0xb3: '播放/暂停',
  0xb4: '邮件', 0xb5: '媒体选择', 0xb6: '应用1', 0xb7: '计算器',
  0xba: ';', 0xbb: '=', 0xbc: ',', 0xbd: '-',
  0xbe: '.', 0xbf: '/', 0xc0: '`', 0xdb: '[',
  0xdc: '\\', 0xdd: ']', 0xde: "'",
  0x5f: 'Sleep',
};

export function getKeyName(vk: number): string {
  const known = NAMES[vk];
  if (known) return known;
  if (vk >= 0x30 && vk <= 0x39) return String.fromCharCode(vk);
  if (vk >= 0x41 && vk <= 0x5a) return String.fromCharCode(vk);
  return `VK${vk}`;
}

/** 是否属于"字符键"（隐私模式悬浮窗只显示组合键/功能键）。 */
export function isPlainCharKey(vk: number): boolean {
  return (
    (vk >= 0x30 && vk <= 0x39) ||
    (vk >= 0x41 && vk <= 0x5a) ||
    (vk >= 0xba && vk <= 0xde) ||
    (vk >= 0x60 && vk <= 0x6f)
  );
}

export function modifierText(modifiers: number): string {
  const parts: string[] = [];
  if (modifiers & 1) parts.push('Ctrl');
  if (modifiers & 2) parts.push('Alt');
  if (modifiers & 4) parts.push('Shift');
  if (modifiers & 8) parts.push('Win');
  return parts.join('+');
}
