import assert from 'node:assert';
import { parseRawInput } from '../electron/services/rawInput.ts';

const HEADER = 24;

function rawBuffer(type: number, size: number): Buffer {
  const buffer = Buffer.alloc(size);
  buffer.writeUInt32LE(type, 0);
  buffer.writeUInt32LE(size, 4);
  return buffer;
}

// 1) 键盘 A 按下
const keyboard = rawBuffer(1, HEADER + 16);
keyboard.writeUInt16LE(0x1e, HEADER + 0);
keyboard.writeUInt16LE(0, HEADER + 2);
keyboard.writeUInt16LE(0x41, HEADER + 6);
keyboard.writeUInt32LE(0x0100, HEADER + 8);
const keyEvents = parseRawInput(keyboard, HEADER, { x: 0, y: 0 }, 1000);
assert.equal(keyEvents.length, 1);
assert.equal(keyEvents[0].kind, 'key');
assert.equal((keyEvents[0] as any).vk, 0x41);

// 2) 鼠标左键按下 + 相对移动 (10, -5)
const mouse = rawBuffer(0, HEADER + 24);
mouse.writeUInt16LE(0x0001, HEADER + 4);
mouse.writeInt32LE(10, HEADER + 12);
mouse.writeInt32LE(-5, HEADER + 16);
const mouseEvents = parseRawInput(mouse, HEADER, { x: 100, y: 200 }, 1000);
const move = mouseEvents.find((e) => e.kind === 'move') as any;
const button = mouseEvents.find((e) => e.kind === 'button') as any;
assert.ok(move);
assert.ok(Math.abs(move.distance - Math.hypot(10, 5)) < 0.001);
assert.equal(button.button, 'left');
assert.equal(button.down, true);
assert.equal(button.x, 100);
assert.equal(button.y, 200);

// 3) 滚轮 +120
const wheel = rawBuffer(0, HEADER + 24);
wheel.writeUInt16LE(0x0400, HEADER + 4);
wheel.writeInt16LE(120, HEADER + 6);
const wheelEvents = parseRawInput(wheel, HEADER, { x: 0, y: 0 }, 1000);
assert.equal(wheelEvents.length, 1);
assert.equal(wheelEvents[0].kind, 'wheel');
assert.equal((wheelEvents[0] as any).delta, 120);

// 4) 键盘抬起：解析为 down=false（统计层不计数，实时键盘用它结束按住点亮）
const keyUp = rawBuffer(1, HEADER + 16);
keyUp.writeUInt16LE(0x01, HEADER + 2);
keyUp.writeUInt16LE(0x41, HEADER + 6);
keyUp.writeUInt32LE(0x0101, HEADER + 8);
const upEvents = parseRawInput(keyUp, HEADER, { x: 0, y: 0 }, 1000);
assert.equal(upEvents.length, 1);
assert.equal(upEvents[0].kind, 'key');
assert.equal((upEvents[0] as any).vk, 0x41);
assert.equal((upEvents[0] as any).down, false);

console.log('PASS rawInput parser: key / mouse / wheel / keyup');
