import type { CollectorEvent } from '../../shared/types';

/**
 * 解析 GetRawInputData 返回的原始缓冲区（纯函数，便于单测）。
 * RAWINPUTHEADER 在 x64 下为 24 字节；由调用方传入 koffi.sizeof(RAWINPUTHEADER)。
 */
export function parseRawInput(
  data: Buffer,
  headerSize: number,
  cursor: { x: number; y: number },
  ts: number,
  deviceId = '',
): CollectorEvent[] {
  const events: CollectorEvent[] = [];
  if (data.length < headerSize) return events;
  const type = data.readUInt32LE(0);
  const offset = headerSize;

  if (type === 1) {
    // RAWKEYBOARD
    if (data.length < offset + 16) return events;
    const scanCode = data.readUInt16LE(offset);
    const flags = data.readUInt16LE(offset + 2);
    const rawVk = data.readUInt16LE(offset + 6);
    const message = data.readUInt32LE(offset + 8);
    const isDown = message === 0x0100 || message === 0x0104;
    if (rawVk !== 0) {
      // Raw Input 对修饰键只给通用码；结合扫描码/E0 标志还原左右键，才能对上布局
      const e0 = (flags & 0x02) !== 0;
      let vk = rawVk;
      if (rawVk === 0x10) vk = scanCode === 0x36 ? 0xa1 : 0xa0;
      else if (rawVk === 0x11) vk = e0 ? 0xa3 : 0xa2;
      else if (rawVk === 0x12) vk = e0 ? 0xa5 : 0xa4;

      if (isDown && (flags & 0x01) === 0) {
        events.push({ kind: 'key', vk, scanCode, ts, deviceId, down: true });
      } else if (!isDown) {
        // 抬起统一上报：修饰键用于清理组合状态，其余键用于结束实时键盘的按住点亮
        events.push({ kind: 'key', vk, scanCode, ts, deviceId, down: false });
      }
    }
    return events;
  }

  if (type === 0) {
    // RAWMOUSE
    if (data.length < offset + 24) return events;
    const buttonFlags = data.readUInt16LE(offset + 4);
    const buttonData = data.readInt16LE(offset + 6);
    const dx = data.readInt32LE(offset + 12);
    const dy = data.readInt32LE(offset + 16);

    if (dx !== 0 || dy !== 0) {
      events.push({
        kind: 'move',
        distance: Math.hypot(dx, dy),
        x: cursor.x,
        y: cursor.y,
        ts,
      });
    }

    const buttons: Array<[number, 'left' | 'right' | 'middle' | 'x1' | 'x2']> = [
      [0x0001, 'left'],
      [0x0004, 'right'],
      [0x0010, 'middle'],
      [0x0040, 'x1'],
      [0x0100, 'x2'],
    ];
    for (const [flag, name] of buttons) {
      if (buttonFlags & flag) {
        events.push({ kind: 'button', button: name, down: true, x: cursor.x, y: cursor.y, ts });
      }
      if (buttonFlags & (flag << 1)) {
        events.push({ kind: 'button', button: name, down: false, x: cursor.x, y: cursor.y, ts });
      }
    }
    if (buttonFlags & 0x0400) {
      events.push({ kind: 'wheel', delta: buttonData, ts });
    }
    if (buttonFlags & 0x0800) {
      events.push({ kind: 'wheel', delta: buttonData, ts });
    }
  }

  return events;
}
