/**
 * 键盘布局库：以 1u 为单位的 ANSI 坐标定义，覆盖常见外置与笔记本规格。
 * 只负责"键位形状"，按键统计仍按虚拟键码聚合。
 */

export interface LayoutCap {
  /** 同一 vk 可能出现多次（主回车 / 小键盘回车），用 id 区分渲染节点。 */
  id: string;
  vk: number;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  group: 'alpha' | 'fn' | 'nav' | 'arrow' | 'numpad' | 'media';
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
  caps: LayoutCap[];
}

export interface LayoutMeta {
  id: string;
  name: string;
  kind: LayoutKind;
  totalKeys: number;
  hasNumpad: boolean;
  /** 是否为照片识别/手工创建的自定义布局 */
  isCustom?: boolean;
}

const LETTERS_ROW = [
  [0x51, 'Q'],
  [0x57, 'W'],
  [0x45, 'E'],
  [0x52, 'R'],
  [0x54, 'T'],
  [0x59, 'Y'],
  [0x55, 'U'],
  [0x49, 'I'],
  [0x4f, 'O'],
  [0x50, 'P'],
] as const;

const HOME_ROW = [
  [0x41, 'A'],
  [0x53, 'S'],
  [0x44, 'D'],
  [0x46, 'F'],
  [0x47, 'G'],
  [0x48, 'H'],
  [0x4a, 'J'],
  [0x4b, 'K'],
  [0x4c, 'L'],
] as const;

const BOTTOM_ROW = [
  [0x5a, 'Z'],
  [0x58, 'X'],
  [0x43, 'C'],
  [0x56, 'V'],
  [0x42, 'B'],
  [0x4e, 'N'],
  [0x4d, 'M'],
] as const;

class BoardBuilder {
  readonly caps: LayoutCap[] = [];

  add(
    vk: number,
    label: string,
    x: number,
    y: number,
    w = 1,
    h = 1,
    group: LayoutCap['group'] = 'alpha',
  ): void {
    this.caps.push({ id: `${vk}-${this.caps.length}`, vk, label, x, y, w, h, group });
  }

  /** 主键区：宽度固定 15u。compact 时不画 F 区，Esc 印在反引号键上。 */
  main(y0: number, fnRow: boolean, compact: boolean): void {
    let y = y0;
    if (fnRow) {
      this.add(0x1b, 'Esc', 0, y, 1, 1, 'fn');
      const fKeys = [0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x7b];
      fKeys.forEach((vk, i) => {
        const x = i < 4 ? 2 + i : i < 8 ? 6.5 + (i - 4) : 11 + (i - 8);
        this.add(vk, `F${i + 1}`, x, y, 1, 1, 'fn');
      });
      y += 1;
    }

    // 数字行
    this.add(0xc0, compact ? 'Esc' : '`', 0, y);
    const digits: Array<[number, string]> = [
      [0x31, '1'],
      [0x32, '2'],
      [0x33, '3'],
      [0x34, '4'],
      [0x35, '5'],
      [0x36, '6'],
      [0x37, '7'],
      [0x38, '8'],
      [0x39, '9'],
      [0x30, '0'],
      [0xbd, '-'],
      [0xbb, '='],
    ];
    digits.forEach(([vk, label], i) => this.add(vk, label, 1 + i, y));
    this.add(0x08, 'Back', 13, y, 2);
    y += 1;

    // Tab 行
    this.add(0x09, 'Tab', 0, y, 1.5);
    LETTERS_ROW.forEach(([vk, label], i) => this.add(vk, label, 1.5 + i, y));
    this.add(0xdb, '[', 11.5, y);
    this.add(0xdd, ']', 12.5, y);
    this.add(0xdc, '\\', 13.5, y, 1.5);
    y += 1;

    // Caps 行
    this.add(0x14, 'Caps', 0, y, 1.75);
    HOME_ROW.forEach(([vk, label], i) => this.add(vk, label, 1.75 + i, y));
    this.add(0xba, ';', 10.75, y);
    this.add(0xde, "'", 11.75, y);
    this.add(0x0d, 'Enter', 12.75, y, 2.25);
    y += 1;

    // Shift 行
    this.add(0xa0, 'Shift', 0, y, 2.25);
    BOTTOM_ROW.forEach(([vk, label], i) => this.add(vk, label, 2.25 + i, y));
    this.add(0xbc, ',', 9.25, y);
    this.add(0xbe, '.', 10.25, y);
    this.add(0xbf, '/', 11.25, y);
    this.add(0xa1, 'Shift', 12.25, y, 2.75);
    y += 1;

    // 底行：两侧尺寸合计严格 15u
    this.add(0xa2, 'Ctrl', 0, y, 1.25);
    this.add(0x5b, 'Win', 1.25, y, 1.25);
    this.add(0xa4, 'Alt', 2.5, y, 1.25);
    this.add(0x20, 'Space', 3.75, y, 6.25);
    this.add(0xa5, 'Alt', 10, y, 1.25);
    if (compact) {
      this.add(0x5c, 'Fn', 11.25, y, 1.25);
    } else {
      this.add(0x5c, 'Win', 11.25, y, 1.25);
    }
    this.add(0x5d, 'Menu', 12.5, y, 1.25);
    this.add(0xa3, 'Ctrl', 13.75, y, 1.25);
  }

  /** 标准编辑键区 3×3：PrtSc / Ins / Del 三行。 */
  navBlock(x: number, y0: number): void {
    const rows: Array<Array<[number, string]>> = [
      [
        [0x2c, 'PrtSc'],
        [0x91, 'ScrLk'],
        [0x13, 'Pause'],
      ],
      [
        [0x2d, 'Ins'],
        [0x24, 'Home'],
        [0x21, 'PgUp'],
      ],
      [
        [0x2e, 'Del'],
        [0x23, 'End'],
        [0x22, 'PgDn'],
      ],
    ];
    rows.forEach((row, r) => row.forEach(([vk, label], c) => this.add(vk, label, x + c, y0 + r, 1, 1, 'nav')));
  }

  navColumn(x: number, y0: number, labels: Array<[number, string]>): void {
    labels.forEach(([vk, label], i) => this.add(vk, label, x, y0 + i, 1, 1, 'nav'));
  }

  /** 倒 T 方向键：Up 在左键上方。 */
  arrows(x: number, y: number): void {
    this.add(0x26, '↑', x + 1, y, 1, 1, 'arrow');
    this.add(0x25, '←', x, y + 1, 1, 1, 'arrow');
    this.add(0x28, '↓', x + 1, y + 1, 1, 1, 'arrow');
    this.add(0x27, '→', x + 2, y + 1, 1, 1, 'arrow');
  }

  /** 小键盘：NumLock 行与主键盘数字行对齐，纵向 5 行。 */
  numpad(x: number, y0: number): void {
    this.add(0x90, 'Num', x, y0, 1, 1, 'numpad');
    this.add(0x6f, '/', x + 1, y0, 1, 1, 'numpad');
    this.add(0x6a, '*', x + 2, y0, 1, 1, 'numpad');
    this.add(0x6d, '-', x + 3, y0, 1, 1, 'numpad');

    this.add(0x67, '7', x, y0 + 1, 1, 1, 'numpad');
    this.add(0x68, '8', x + 1, y0 + 1, 1, 1, 'numpad');
    this.add(0x69, '9', x + 2, y0 + 1, 1, 1, 'numpad');
    this.add(0x6b, '+', x + 3, y0 + 1, 1, 2, 'numpad');

    this.add(0x64, '4', x, y0 + 2, 1, 1, 'numpad');
    this.add(0x65, '5', x + 1, y0 + 2, 1, 1, 'numpad');
    this.add(0x66, '6', x + 2, y0 + 2, 1, 1, 'numpad');

    this.add(0x61, '1', x, y0 + 3, 1, 1, 'numpad');
    this.add(0x62, '2', x + 1, y0 + 3, 1, 1, 'numpad');
    this.add(0x63, '3', x + 2, y0 + 3, 1, 1, 'numpad');
    this.add(0x0d, 'Enter', x + 3, y0 + 3, 1, 2, 'numpad');

    this.add(0x60, '0', x, y0 + 4, 2, 1, 'numpad');
    this.add(0x6e, '.', x + 2, y0 + 4, 1, 1, 'numpad');
  }

  /** 108 键独有的 4 个多媒体键（位于小键盘上方 F 区高度）。 */
  mediaRow(x: number, y: number): void {
    this.add(0xad, 'Mute', x, y, 1, 1, 'media');
    this.add(0xae, 'Vol-', x + 1, y, 1, 1, 'media');
    this.add(0xaf, 'Vol+', x + 2, y, 1, 1, 'media');
    this.add(0xb7, 'Calc', x + 3, y, 1, 1, 'media');
  }

  finish(
    id: string,
    name: string,
    kind: LayoutKind,
    width: number,
    height: number,
    hasNumpad: boolean,
  ): KeyboardLayout {
    return {
      id,
      name,
      kind,
      totalKeys: this.caps.length,
      width,
      height,
      hasNumpad,
      caps: this.caps,
    };
  }
}

function buildMini61(): KeyboardLayout {
  const b = new BoardBuilder();
  b.main(0, false, true);
  return b.finish('mini-61', '61 键（60%）', 'mini', 15, 5, false);
}

function buildCompact68(): KeyboardLayout {
  const b = new BoardBuilder();
  b.main(0, false, true);
  b.navColumn(15.5, 0, [
    [0x2e, 'Del'],
    [0x21, 'PgUp'],
    [0x22, 'PgDn'],
  ]);
  b.arrows(16.5, 3);
  return b.finish('compact-68', '68 键（65%）', 'compact', 19.5, 5, false);
}

function buildCompact72(): KeyboardLayout {
  const b = new BoardBuilder();
  b.main(0, false, true);
  b.navColumn(15.5, 0, [
    [0x2e, 'Del'],
    [0x2d, 'Ins'],
    [0x24, 'Home'],
    [0x23, 'End'],
    [0x22, 'PgDn'],
  ]);
  b.add(0x21, 'PgUp', 16.5, 0, 1, 1, 'nav');
  b.add(0x2c, 'PrtSc', 17.5, 0, 1, 1, 'nav');
  b.arrows(16.5, 3);
  return b.finish('compact-72', '72 键（紧凑无 F 区）', 'compact', 19.5, 5, false);
}

function buildLaptop78(): KeyboardLayout {
  const b = new BoardBuilder();
  b.main(0, true, false);
  b.arrows(16.5, 4);
  return b.finish('laptop-78', '78 键（14 英寸笔记本）', 'laptop', 19.5, 6, false);
}

function buildCompact84(): KeyboardLayout {
  const b = new BoardBuilder();
  b.main(0, true, false);
  b.navColumn(15.5, 0, [
    [0x2e, 'Del'],
    [0x24, 'Home'],
    [0x21, 'PgUp'],
    [0x22, 'PgDn'],
    [0x23, 'End'],
    [0x2d, 'Ins'],
  ]);
  b.arrows(16.5, 4);
  return b.finish('compact-84', '84 键（75%）', 'compact', 19.5, 6, false);
}

function buildTkl87(): KeyboardLayout {
  const b = new BoardBuilder();
  b.main(0, true, false);
  b.navBlock(15.5, 0);
  b.arrows(15.5, 4);
  return b.finish('tkl-87', '87 键（TKL 无数字区）', 'tkl', 18.5, 6, false);
}

function buildFull104(): KeyboardLayout {
  const b = new BoardBuilder();
  b.main(0, true, false);
  b.navBlock(15.5, 0);
  b.arrows(15.5, 4);
  b.numpad(18.5, 1);
  return b.finish('full-104', '104 键（全尺寸）', 'full', 22.5, 6, true);
}

function buildFull108(): KeyboardLayout {
  const b = new BoardBuilder();
  b.main(0, true, false);
  b.navBlock(15.5, 0);
  b.arrows(15.5, 4);
  b.mediaRow(18.5, 0);
  b.numpad(18.5, 1);
  return b.finish('full-108', '108 键（全尺寸 + 媒体键）', 'full', 22.5, 6, true);
}

export const KEYBOARD_LAYOUTS: KeyboardLayout[] = [
  buildFull108(),
  buildFull104(),
  buildTkl87(),
  buildCompact84(),
  buildLaptop78(),
  buildCompact72(),
  buildCompact68(),
  buildMini61(),
];

const LAYOUT_MAP = new Map(KEYBOARD_LAYOUTS.map((layout) => [layout.id, layout]));

/**
 * 自定义布局内存注册表。加载/写盘由主进程 services/customLayouts.ts 负责，
 * 本文件被渲染进程复用，因此这里不能引入 node:fs。
 */
const CUSTOM_LAYOUTS = new Map<string, KeyboardLayout>();

export const DEFAULT_LAYOUT_ID = 'full-104';

export const CUSTOM_LAYOUT_ID_PATTERN = /^custom-[a-z0-9-]{8,64}$/;

export function isCustomLayoutId(id: string | null | undefined): boolean {
  return !!id && CUSTOM_LAYOUT_ID_PATTERN.test(id);
}

export function registerCustomLayouts(list: KeyboardLayout[]): void {
  CUSTOM_LAYOUTS.clear();
  for (const layout of list) {
    if (!layout?.id || !isCustomLayoutId(layout.id)) continue;
    CUSTOM_LAYOUTS.set(layout.id, layout);
  }
}

export function upsertCustomLayout(layout: KeyboardLayout): void {
  if (!layout?.id || !isCustomLayoutId(layout.id)) {
    throw new Error('自定义布局 ID 不合法');
  }
  CUSTOM_LAYOUTS.set(layout.id, layout);
}

export function removeCustomLayout(id: string): boolean {
  return CUSTOM_LAYOUTS.delete(id);
}

export function getKeyboardLayout(id: string | null | undefined): KeyboardLayout {
  if (id) {
    const custom = CUSTOM_LAYOUTS.get(id);
    if (custom) return custom;
    const found = LAYOUT_MAP.get(id);
    if (found) return found;
  }
  return LAYOUT_MAP.get(DEFAULT_LAYOUT_ID) as KeyboardLayout;
}

export function layoutMetas(): LayoutMeta[] {
  const custom: LayoutMeta[] = [...CUSTOM_LAYOUTS.values()].map(
    ({ id, name, kind, totalKeys, hasNumpad }) => ({
      id,
      name,
      kind,
      totalKeys,
      hasNumpad,
      isCustom: true,
    }),
  );
  const builtin: LayoutMeta[] = KEYBOARD_LAYOUTS.map(({ id, name, kind, totalKeys, hasNumpad }) => ({
    id,
    name,
    kind,
    totalKeys,
    hasNumpad,
  }));
  return [...custom, ...builtin];
}

export function isValidLayoutId(id: string | null | undefined): boolean {
  return !!id && (CUSTOM_LAYOUTS.has(id) || LAYOUT_MAP.has(id));
}

/**
 * 自动识别只做保守推断：
 * - ACPI / PNP0303 等系统内置键盘 → 78 键笔记本布局
 * - 其余外接键盘 → 104 键，用户可在设置中按设备改绑
 */
export function guessLayoutId(isLaptop: boolean): string {
  return isLaptop ? 'laptop-78' : 'full-104';
}
