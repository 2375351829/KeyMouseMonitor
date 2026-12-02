/**
 * 自定义键盘布局持久化：data\layouts\custom-*.json
 * 仅在主进程使用；校验、原子写、损坏文件容错都在这里完成。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { KeyboardLayout, LayoutCap } from './keyboardLayouts';
import { CUSTOM_LAYOUT_ID_PATTERN, isCustomLayoutId } from './keyboardLayouts';

const SCHEMA_VERSION = 1;
const GROUP_SET = new Set(['alpha', 'fn', 'nav', 'arrow', 'numpad', 'media']);
const UNIT = 0.25;

interface LayoutFile {
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  layout: KeyboardLayout;
}

function snap(value: number): number {
  return Math.round(value / UNIT) * UNIT;
}

function num(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeCap(raw: unknown, index: number): LayoutCap | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const vk = Math.trunc(num(src.vk, 0));
  if (vk < 0 || vk > 0xff) return null;
  const groupRaw = String(src.group || 'alpha');
  const group = (GROUP_SET.has(groupRaw) ? groupRaw : 'alpha') as LayoutCap['group'];
  const w = clamp(snap(num(src.w, 1)), UNIT, 8);
  const h = clamp(snap(num(src.h, 1)), UNIT, 8);
  const x = clamp(snap(num(src.x, 0)), 0, 256);
  const y = clamp(snap(num(src.y, 0)), 0, 256);
  const label = String(src.label ?? '').trim().slice(0, 12);
  const id = typeof src.id === 'string' && src.id ? src.id.slice(0, 32) : `c-${index}-${vk}`;
  return { id, vk, label, x, y, w, h, group };
}

/**
 * 校验并归一化前端提交的布局草稿。
 * - 缺少 id 时自动生成 custom-<uuid>
 * - 坐标吸附 0.25u，尺寸限制 0.25~8u
 * - width/height/totalKeys/hasNumpad 由 caps 反推，避免前后端不一致
 */
export function sanitizeLayoutInput(raw: unknown): KeyboardLayout {
  if (!raw || typeof raw !== 'object') throw new Error('布局数据为空');
  const src = raw as Record<string, unknown>;

  let id: string;
  if (src.id === undefined || src.id === null || src.id === '') {
    id = `custom-${randomUUID()}`;
  } else {
    id = String(src.id);
    if (!isCustomLayoutId(id)) {
      if (CUSTOM_LAYOUT_ID_PATTERN.test(id)) throw new Error('布局 ID 格式不合法');
      throw new Error('内置布局不可覆盖，请另存为自定义布局');
    }
  }

  const name = String(src.name ?? '').trim().slice(0, 32);
  if (!name) throw new Error('请填写布局名称');

  if (!Array.isArray(src.caps)) throw new Error('布局缺少按键数据');
  const caps: LayoutCap[] = [];
  src.caps.slice(0, 200).forEach((item, index) => {
    const cap = sanitizeCap(item, index);
    if (cap) caps.push(cap);
  });
  if (caps.length < 1) throw new Error('布局至少需要 1 个按键');

  const width = Math.max(...caps.map((cap) => cap.x + cap.w));
  const height = Math.max(...caps.map((cap) => cap.y + cap.h));
  return {
    id,
    name,
    kind: 'custom',
    totalKeys: caps.length,
    width: Math.max(1, snap(width)),
    height: Math.max(1, snap(height)),
    hasNumpad: caps.some((cap) => cap.group === 'numpad'),
    caps,
  };
}

function layoutsDir(dir: string): string {
  return path.join(dir, 'layouts');
}

/** 读取全部自定义布局；损坏文件跳过并保留原文件，方便用户手工修复。 */
export function loadCustomLayouts(dataDir: string): KeyboardLayout[] {
  const dir = layoutsDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  const result: KeyboardLayout[] = [];
  const seen = new Set<string>();
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.json'));
  } catch (err) {
    console.error('[customLayouts] read dir failed', err);
    return [];
  }
  for (const file of files) {
    try {
      const text = fs.readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(text) as Partial<LayoutFile> | KeyboardLayout;
      const rawLayout = 'layout' in parsed && parsed.layout ? parsed.layout : parsed;
      const layout = sanitizeLayoutInput(rawLayout);
      // 文件名是唯一可信来源，避免手工复制文件导致 id 重复
      const fileId = file.replace(/\.json$/i, '');
      if (isCustomLayoutId(fileId)) layout.id = fileId;
      if (seen.has(layout.id)) continue;
      seen.add(layout.id);
      result.push(layout);
    } catch (err) {
      console.error(`[customLayouts] skip ${file}:`, err);
    }
  }
  return result;
}

/** 新增或覆盖保存；返回落盘后的布局。 */
export function saveCustomLayout(dataDir: string, layout: KeyboardLayout): KeyboardLayout {
  const dir = layoutsDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${layout.id}.json`);
  let createdAt = Date.now();
  try {
    if (fs.existsSync(file)) {
      const prev = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LayoutFile>;
      if (Number.isFinite(prev.createdAt)) createdAt = Number(prev.createdAt);
    }
  } catch {
    /* 旧文件损坏时直接覆盖 */
  }
  const payload: LayoutFile = {
    schemaVersion: SCHEMA_VERSION,
    createdAt,
    updatedAt: Date.now(),
    layout,
  };
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return layout;
}

export function deleteCustomLayout(dataDir: string, id: string): boolean {
  if (!isCustomLayoutId(id)) return false;
  const file = path.join(layoutsDir(dataDir), `${id}.json`);
  try {
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      return true;
    }
  } catch (err) {
    console.error('[customLayouts] delete failed', err);
    throw new Error('删除布局文件失败，请检查文件占用');
  }
  return false;
}
