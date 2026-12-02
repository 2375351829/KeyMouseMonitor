/**
 * 键盘布局几何工具：1u 坐标 → 百分比样式、0.25u 吸附、草稿归一化。
 * 编辑器与 KeyboardBoard 共用，避免两套换算漂移。
 */
import type { KeyCap, KeyboardLayout } from '../api/types';

export const UNIT = 0.25;

let capSeq = 0;

export function snapUnit(value: number): number {
  return Math.round(value / UNIT) * UNIT;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 按键在布局板内的百分比定位（left/top/width/height）。 */
export function capBoxStyle(
  cap: Pick<KeyCap, 'x' | 'y' | 'w' | 'h'>,
  width: number,
  height: number,
): { left: string; top: string; width: string; height: string } {
  const safeW = Math.max(0.25, width);
  const safeH = Math.max(0.25, height);
  return {
    left: `${(cap.x / safeW) * 100}%`,
    top: `${(cap.y / safeH) * 100}%`,
    width: `${(cap.w / safeW) * 100}%`,
    height: `${(cap.h / safeH) * 100}%`,
  };
}

export function nextCapId(): string {
  capSeq += 1;
  return `c-${Date.now().toString(36)}-${capSeq}`;
}

export function createCap(
  x: number,
  y: number,
  options: Partial<Omit<KeyCap, 'x' | 'y'>> = {},
): KeyCap {
  return {
    id: options.id || nextCapId(),
    vk: options.vk ?? 0,
    label: options.label ?? '',
    group: options.group ?? 'alpha',
    w: snapUnit(options.w ?? 1),
    h: snapUnit(options.h ?? 1),
    x: snapUnit(x),
    y: snapUnit(y),
  };
}

export function cloneCaps(caps: KeyCap[]): KeyCap[] {
  return caps.map((cap) => ({ ...cap }));
}

/** 由按键外接矩形反推布局宽高，保证保存前后一致。 */
export function normalizeCaps(caps: KeyCap[]): { width: number; height: number } {
  let width = 1;
  let height = 1;
  for (const cap of caps) {
    width = Math.max(width, snapUnit(cap.x + cap.w));
    height = Math.max(height, snapUnit(cap.y + cap.h));
  }
  return { width, height };
}

/** 预设布局 → 编辑器草稿（深拷贝，避免改动内置布局）。 */
export function layoutToDraftCaps(layout: KeyboardLayout): KeyCap[] {
  return layout.caps.map((cap) => ({
    ...cap,
    id: cap.id || nextCapId(),
    group: cap.group ?? 'alpha',
  }));
}
