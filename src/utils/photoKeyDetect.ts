/**
 * 键盘照片键位识别（纯 Canvas / TypedArray，无第三方依赖）。
 *
 * 关键改进（2026-11-25）：
 * - 自动摆正：竖拍/旋转照片会尝试 90° / 270°，按「底部横向空格键 + 行数 + 预设匹配」选最优方向；
 * - 亮度谷线切键：键缝是暗谷、键帽字符是亮峰，用谷线代替纯梯度，避免字符边缘被当成键缝；
 * - 行感知预设匹配：先约束到同一行，再按横向距离配对，避免跨行错标；
 * - 预设高置信套用：当预设覆盖率高且没有远离的额外键簇时，直接返回预设的干净几何，消除过分割。
 */
import type { KeyCap, KeyboardLayout } from '../api/types';
import { clamp, createCap, snapUnit } from './layoutGeometry';

export interface DetectResult {
  caps: KeyCap[];
  width: number;
  height: number;
  /** 成功匹配到预设标签的键数 */
  matched: number;
  presetId?: string;
  /** 识别质量提示；为空表示结果可信 */
  reason?: string;
  /** 是否直接套用了预设几何 */
  snapped?: boolean;
  /** 开发/排障用中间量 */
  debug?: {
    rowLines: number;
    bands: number;
    rects: number;
    pitch: number;
    unitH: number;
    /** 用预设补齐的缺失键数 */
    filled?: number;
    rotation?: number;
    /** 已匹配按键在图像中的像素包围盒，用于自动裁掉背景后二次识别 */
    box?: { left: number; top: number; right: number; bottom: number };
    rows?: Array<{ colLines: number; intervals: number; median: number }>;
  };
}

export interface PhotoDetectResult extends DetectResult {
  /** 摆正后的图像，供编辑器底图使用 */
  image: ImageData;
  /** 顺时针旋转角度：0 / 90 / 180 / 270 */
  rotation: 0 | 90 | 180 | 270;
}

interface ScoreStats {
  mean: number;
  std: number;
}

interface RowBand {
  top: number;
  bottom: number;
}

interface DetectedRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function boxBlur(src: Float32Array, width: number, height: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        sum += src[row + nx];
        count += 1;
      }
      tmp[row + x] = sum / count;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        sum += tmp[ny * width + x];
        count += 1;
      }
      out[y * width + x] = sum / count;
    }
  }
  return out;
}

function smooth(score: Float32Array): Float32Array {
  const out = new Float32Array(score.length);
  for (let i = 0; i < score.length; i += 1) {
    let sum = 0;
    let count = 0;
    for (let d = -1; d <= 1; d += 1) {
      const idx = i + d;
      if (idx < 0 || idx >= score.length) continue;
      sum += score[idx];
      count += 1;
    }
    out[i] = sum / count;
  }
  return out;
}

function statsOf(score: Float32Array, from = 0, to = score.length): ScoreStats {
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let i = from; i < to; i += 1) {
    const value = score[i];
    sum += value;
    sumSq += value * value;
    count += 1;
  }
  if (!count) return { mean: 0, std: 0 };
  const mean = sum / count;
  return { mean, std: Math.sqrt(Math.max(0, sumSq / count - mean * mean)) };
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mergeCenters(centers: number[], minGap: number): number[] {
  if (centers.length < 2) return centers;
  const merged = [centers[0]];
  for (let i = 1; i < centers.length; i += 1) {
    const last = merged[merged.length - 1];
    if (centers[i] - last < minGap) {
      merged[merged.length - 1] = (last + centers[i]) / 2;
    } else {
      merged.push(centers[i]);
    }
  }
  return merged;
}

/** 梯度峰线：兜底方案，适合键缝与键帽亮度接近、没有暗谷的键盘。 */
function extractLines(score: Float32Array, threshold: number, minSep: number): number[] {
  const runs: Array<{ center: number; peak: number }> = [];
  let start = -1;
  for (let i = 0; i <= score.length; i += 1) {
    const on = i < score.length && score[i] >= threshold;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      let weighted = 0;
      let weight = 0;
      let peak = 0;
      for (let j = start; j < i; j += 1) {
        weighted += j * score[j];
        weight += score[j];
        peak = Math.max(peak, score[j]);
      }
      runs.push({ center: weight > 0 ? weighted / weight : (start + i - 1) / 2, peak });
      start = -1;
    }
  }
  runs.sort((a, b) => b.peak - a.peak);
  const accepted: number[] = [];
  for (const run of runs) {
    if (accepted.some((center) => Math.abs(center - run.center) < minSep)) continue;
    accepted.push(run.center);
  }
  return accepted.sort((a, b) => a - b);
}

function pickGradientLines(
  score: Float32Array,
  minSep: number,
  minCount: number,
  maxCount: number,
): number[] {
  const { mean, std } = statsOf(score);
  const factors = [0.85, 0.6, 0.38, 0.2];
  let fallback: number[] | null = null;
  for (const factor of factors) {
    const lines = extractLines(score, mean + factor * std, minSep);
    if (lines.length >= minCount && lines.length <= maxCount) return lines;
    if (fallback === null) {
      fallback = lines;
    } else {
      const dist = (list: number[]) =>
        list.length < minCount ? minCount - list.length : list.length - maxCount;
      if (dist(lines) < dist(fallback)) fallback = lines;
    }
  }
  return fallback ?? [];
}

/** 亮度谷线：键缝通常比键帽暗，字符/背光通常是亮峰，不会形成谷线。 */
function valleyLines(profile: Float32Array, minSep: number, factor: number): number[] {
  const { mean, std } = statsOf(profile);
  const threshold = mean - factor * std;
  const runs: Array<{ center: number; depth: number; weight: number }> = [];
  let start = -1;
  for (let i = 0; i <= profile.length; i += 1) {
    const on = i < profile.length && profile[i] <= threshold;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      let weighted = 0;
      let weight = 0;
      let depth = 0;
      for (let j = start; j < i; j += 1) {
        const d = Math.max(0, threshold - profile[j]);
        weighted += j * d;
        weight += d;
        depth = Math.max(depth, d);
      }
      runs.push({
        center: weight > 0 ? weighted / weight : (start + i - 1) / 2,
        depth,
        weight,
      });
      start = -1;
    }
  }
  runs.sort((a, b) => b.depth - a.depth);
  const accepted: number[] = [];
  for (const run of runs) {
    if (accepted.some((center) => Math.abs(center - run.center) < minSep)) continue;
    accepted.push(run.center);
  }
  return accepted.sort((a, b) => a - b);
}

function intervalMean(profile: Float32Array, left: number, right: number): number {
  const from = Math.max(0, Math.floor(left));
  const to = Math.min(profile.length, Math.ceil(right));
  if (to <= from) return 0;
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += profile[i];
  return sum / (to - from);
}

/** 由谷线组装行带：谷线是行与行之间的暗缝，需要补上第一行/最后一行。 */
function buildBands(gaps: number[], height: number): RowBand[] {
  const inner: RowBand[] = [];
  for (let i = 0; i < gaps.length - 1; i += 1) {
    inner.push({ top: gaps[i], bottom: gaps[i + 1] });
  }
  const bandMedian = median(inner.map((band) => band.bottom - band.top)) || height / 6;
  const bands = [...inner];
  if (gaps.length) {
    const topHeight = gaps[0];
    if (topHeight > bandMedian * 0.45 && topHeight < bandMedian * 1.35) {
      bands.unshift({ top: 0, bottom: gaps[0] });
    }
    const bottomHeight = height - gaps[gaps.length - 1];
    if (bottomHeight > bandMedian * 0.45 && bottomHeight < bandMedian * 1.35) {
      bands.push({ top: gaps[gaps.length - 1], bottom: height });
    }
  }
  return bands.filter((band) => {
    const h = band.bottom - band.top;
    return h >= bandMedian * 0.5 && h <= bandMedian * 1.7;
  });
}

/**
 * 行带纠偏：键帽上表面与侧壁亮度不同时，一行常被切成两条半行带。
 * 键盘 1u 键高≈1u 键宽，用横向键宽做尺子，把过矮且合并后不超高的相邻带并回一整行。
 */
function refineBands(bands: RowBand[], pitch: number): RowBand[] {
  if (pitch <= 0 || bands.length < 2) return bands;
  const out: RowBand[] = [];
  for (const band of bands) {
    const height = band.bottom - band.top;
    const last = out[out.length - 1];
    if (last) {
      const merged = band.bottom - last.top;
      // 合并后必须仍接近 1u 行高，避免把三个以上的碎带并成超高的假行
      if (height < pitch * 0.72 && merged >= pitch * 0.8 && merged <= pitch * 1.45) {
        last.bottom = band.bottom;
        continue;
      }
    }
    out.push({ top: band.top, bottom: band.bottom });
  }
  // 仍明显矮于 1u 的残余带（多为边框/反光碎行），丢弃
  return out.filter((band) => band.bottom - band.top >= pitch * 0.5);
}

function findRowBands(
  blurred: Float32Array,
  gx: Float32Array,
  gy: Float32Array,
  width: number,
  height: number,
): { bands: RowBand[]; lineCount: number; source: 'valley' | 'gradient' } {
  const from = Math.floor(width * 0.03);
  const to = Math.ceil(width * 0.97);
  const profile = new Float32Array(height);
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    for (let x = from; x < to; x += 1) sum += blurred[y * width + x];
    profile[y] = sum / Math.max(1, to - from);
  }
  const smoothed = smooth(profile);
  const gaps = valleyLines(smoothed, Math.max(4, height / 45), 0.5);
  if (gaps.length >= 4 && gaps.length <= 9) {
    const bands = buildBands(gaps, height);
    if (bands.length >= 4) {
      return { bands, lineCount: gaps.length, source: 'valley' };
    }
  }

  // 兜底：纵向梯度投影
  const score = new Float32Array(height);
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    const row = y * width;
    for (let x = from; x < to; x += 1) sum += gy[row + x];
    score[y] = sum;
  }
  const smoothedScore = smooth(score);
  const lines = pickGradientLines(smoothedScore, Math.max(4, height / 40), 5, 12);
  let bands: RowBand[] = [];
  for (let i = 0; i < lines.length - 1; i += 1) {
    bands.push({ top: lines[i], bottom: lines[i + 1] });
  }
  const bandMedian = median(bands.map((band) => band.bottom - band.top));
  bands = bands.filter((band) => {
    const h = band.bottom - band.top;
    return h >= bandMedian * 0.45 && h <= bandMedian * 1.9;
  });
  return { bands, lineCount: lines.length, source: 'gradient' };
}

/**
 * 行规整：同一行的键统一高度，行中心按行距等距重排，列边界吸附 0.25u 网格。
 * 照片透视会让行高在 0.75~1.25u 间漂移，不规整会直接表现为「行高错落、键对不齐」。
 */
function normalizeRows(rows: DetectedRect[][], pitch: number, unitH: number): DetectedRect[] {
  if (!rows.length) return [];
  const centers = rows.map((row) => (row[0].top + row[0].bottom) / 2);
  const steps = centers.slice(1).map((center, index) => center - centers[index]);
  const step = median(steps) || unitH;
  const height = median(rows.map((row) => row[0].bottom - row[0].top)) || unitH;
  const grid = Math.max(1, pitch * 0.25);
  const out: DetectedRect[] = [];

  rows.forEach((row, rowIndex) => {
    const centerY = centers[0] + rowIndex * step;
    const top = centerY - height / 2;
    const bottom = centerY + height / 2;
    const sorted = [...row].sort((a, b) => a.left - b.left);
    if (!sorted.length) return;
    // 行内所有边界统一吸附到 0.25u 网格，保证相邻行之间列线尽量对齐
    const rawEdges = sorted.map((item) => item.left);
    rawEdges.push(sorted[sorted.length - 1].right);
    const edges = rawEdges.map((x) => Math.round(x / grid) * grid);
    for (let i = 1; i < edges.length; i += 1) {
      if (edges[i] - edges[i - 1] < grid * 0.9) edges[i] = edges[i - 1] + grid;
    }
    for (let i = 0; i < sorted.length; i += 1) {
      out.push({ left: edges[i], right: edges[i + 1], top, bottom });
    }
  });
  return out;
}

/** 合并过窄的伪键区间：标准键盘按键不应窄于 0.8u，窄区间多半是字符/反光造成的假键缝。 */
function mergeNarrowIntervals(edges: number[], spacing: number): number[] {  const list = [...edges];
  for (let guard = 0; guard < 24; guard += 1) {
    if (list.length <= 4) break;
    let narrow = -1;
    let minWidth = Number.POSITIVE_INFINITY;
    for (let i = 0; i < list.length - 1; i += 1) {
      const width = list[i + 1] - list[i];
      if (width < minWidth) {
        minWidth = width;
        narrow = i;
      }
    }
    if (minWidth >= spacing * 0.8) break;
    const leftWidth = narrow > 0 ? list[narrow] - list[narrow - 1] : Number.POSITIVE_INFINITY;
    const rightWidth =
      narrow < list.length - 2 ? list[narrow + 2] - list[narrow + 1] : Number.POSITIVE_INFINITY;
    // 与较宽的一侧合并，避免把边界键越删越小
    if (leftWidth < rightWidth) list.splice(narrow, 1);
    else list.splice(narrow + 1, 1);
  }
  return list;
}

/** 行内切键：优先亮度谷线，失败时退回梯度峰线。 */
function findRowKeys(
  band: RowBand,
  blurred: Float32Array,
  gx: Float32Array,
  width: number,
): { rects: DetectedRect[]; colLines: number; intervals: number; medianWidth: number } {
  const bandHeight = band.bottom - band.top;
  const inset = Math.max(1, Math.round(bandHeight * 0.25));
  const top = Math.max(0, Math.ceil(band.top + inset));
  const bottom = Math.min(blurred.length / width - 1, Math.floor(band.bottom - inset));
  if (bottom <= top) return { rects: [], colLines: 0, intervals: 0, medianWidth: 0 };

  const luminance = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    let count = 0;
    for (let y = top; y < bottom; y += 1) {
      sum += blurred[y * width + x];
      count += 1;
    }
    luminance[x] = sum / Math.max(1, count);
  }
  const smoothedLum = smooth(luminance);
  let lines = valleyLines(smoothedLum, Math.max(4, width / 220), 0.55);
  let source: 'valley' | 'gradient' = 'valley';

  if (lines.length < 3) {
    const gradient = new Float32Array(width);
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let y = top; y < bottom; y += 1) sum += gx[y * width + x];
      gradient[x] = sum;
    }
    lines = pickGradientLines(smooth(gradient), Math.max(3, width / 200), 4, 28);
    source = 'gradient';
  }
  if (lines.length < 3) {
    return { rects: [], colLines: lines.length, intervals: 0, medianWidth: 0 };
  }

  let spacing = median(lines.slice(1).map((value, i) => value - lines[i]));
  if (spacing > 0) lines = mergeCenters(lines, Math.max(3, spacing * 0.45));
  spacing = median(lines.slice(1).map((value, i) => value - lines[i]));
  if (!(spacing > 5)) {
    return { rects: [], colLines: lines.length, intervals: 0, medianWidth: 0 };
  }

  // 首尾各补一个键；宽度不合理时退回图像/行带边缘
  const first = lines[0];
  const last = lines[lines.length - 1];
  const leftEdge = first > spacing * 0.55 ? Math.max(0, first - spacing) : 0;
  const rightEdge = width - last > spacing * 0.55 ? Math.min(width, last + spacing) : width;
  let edges = mergeNarrowIntervals([leftEdge, ...lines, rightEdge], spacing);
  const spacings = edges.slice(1).map((value, i) => value - edges[i]);
  const pitch = median(spacings) || spacing;
  if (!(pitch > 5)) {
    return { rects: [], colLines: lines.length, intervals: 0, medianWidth: 0 };
  }

  const raw: Array<{ left: number; right: number }> = [];
  for (let i = 0; i < edges.length - 1; i += 1) {
    raw.push({ left: edges[i], right: edges[i + 1] });
  }
  const innerMeans = raw
    .filter((item) => item.left >= first && item.right <= last)
    .map((item) => intervalMean(luminance, item.left + 2, item.right - 2));
  const typical = median(innerMeans) || intervalMean(luminance, first, last);
  const rects: DetectedRect[] = [];
  for (const item of raw) {
    const keyWidth = item.right - item.left;
    if (keyWidth < pitch * 0.8 || keyWidth > pitch * 6.6) continue;
    // 首尾补出来的键需要和键帽亮度接近，避免把键盘边框/背景算成按键
    if (item.left < first || item.right > last) {
      const mean = intervalMean(luminance, item.left + 2, item.right - 2);
      if (typical > 0 && (mean < typical * 0.65 || mean > typical * 1.35)) continue;
    }
    rects.push({ left: item.left, right: item.right, top: band.top, bottom: band.bottom });
  }
  return {
    rects,
    colLines: lines.length,
    intervals: raw.length,
    medianWidth: source === 'valley' ? pitch : median(raw.map((item) => item.right - item.left)),
  };
}

function detectOnUpright(image: ImageData, presets: KeyboardLayout[]): DetectResult {
  const debug: DetectResult['debug'] = {
    rowLines: 0,
    bands: 0,
    rects: 0,
    pitch: 0,
    unitH: 0,
    rows: [],
  };
  const { width, height, data } = image;
  if (width < 80 || height < 40) {
    return { caps: [], width: 1, height: 1, matched: 0, reason: '图片尺寸过小，请换一张清晰照片', debug };
  }

  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  const blurred = boxBlur(gray, width, height);
  const gx = new Float32Array(width * height);
  const gy = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const idx = y * width + x;
      gx[idx] = Math.abs(blurred[idx + 1] - blurred[idx - 1]);
      gy[idx] = Math.abs(blurred[idx + width] - blurred[idx - width]);
    }
  }

  const rowResult = findRowBands(blurred, gx, gy, width, height);
  debug.rowLines = rowResult.lineCount;
  if (rowResult.bands.length < 4) {
    debug.bands = rowResult.bands.length;
    return {
      caps: [],
      width: 1,
      height: 1,
      matched: 0,
      reason: '未能识别出足够的按键行，请把四个角拖到键盘边缘后重试',
      debug,
    };
  }

  // 首轮行内切键取得横向键宽，用 1u≈1u 把被切半的行带合并，再重切一次
  let bands = rowResult.bands;
  let rowResults = bands.map((band) => findRowKeys(band, blurred, gx, width));
  const pitchHint = median(
    rowResults.filter((row) => row.rects.length >= 4).map((row) => row.medianWidth),
  );
  if (pitchHint > 0) {
    const refined = refineBands(bands, pitchHint);
    if (refined.length !== bands.length) {
      bands = refined;
      rowResults = bands.map((band) => findRowKeys(band, blurred, gx, width));
    }
  }
  debug.bands = bands.length;
  for (const row of rowResults) {
    debug.rows?.push({
      colLines: row.colLines,
      intervals: row.intervals,
      median: row.medianWidth,
    });
  }
  const rowPitchHint =
    median(rowResults.filter((row) => row.rects.length >= 5).map((row) => row.medianWidth)) || 0;
  const rowCounts = rowResults.map((row) => row.rects.length).filter((count) => count >= 3);
  const rowMedian = median(rowCounts) || 12;
  const keptRows: DetectedRect[][] = [];
  for (const row of rowResults) {
    const count = row.rects.length;
    // 键宽中位数远小于全局节距的行，通常是键盘边框/背景碎键
    if (rowPitchHint > 0 && row.medianWidth < rowPitchHint * 0.6) continue;
    // 丢掉异常行（边框/背景碎键），保留底部较短的功能行
    if (count < Math.max(4, rowMedian * 0.5) || count > rowMedian * 2.2) continue;
    keptRows.push(row.rects);
  }
  const flatRects = keptRows.flat();
  const pitch = median(flatRects.map((rect) => rect.right - rect.left));
  const unitH = median(flatRects.map((rect) => rect.bottom - rect.top));
  // 行等高、行距等距、列边界吸附 0.25u：消除照片里行高错落与列漂移
  const rects = normalizeRows(keptRows, pitch, unitH);
  debug.rects = rects.length;
  if (rects.length < 20) {
    return {
      caps: [],
      width: 1,
      height: 1,
      matched: 0,
      reason: '识别到的键位过少，建议靠近键盘拍摄、避开反光，或把四个角拖到键盘边缘',
      debug,
    };
  }

  debug.pitch = pitch;
  debug.unitH = unitH;
  if (!(pitch > 4) || !(unitH > 4)) {
    return { caps: [], width: 1, height: 1, matched: 0, reason: '键位比例异常，请重新框选键盘区域', debug };
  }

  const boardLeft = Math.min(...rects.map((rect) => rect.left));
  const boardTop = Math.min(...rects.map((rect) => rect.top));
  const caps: KeyCap[] = rects
    .map((rect) =>
      createCap(snapUnit((rect.left - boardLeft) / pitch), snapUnit((rect.top - boardTop) / unitH), {
        w: clamp(snapUnit((rect.right - rect.left) / pitch), 0.25, 8),
        h: clamp(snapUnit((rect.bottom - rect.top) / unitH), 0.25, 8),
        vk: 0,
        label: '?',
        group: 'alpha',
      }),
    )
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const layoutWidth = Math.max(1, Math.max(...caps.map((cap) => cap.x + cap.w)));
  const layoutHeight = Math.max(1, Math.max(...caps.map((cap) => cap.y + cap.h)));

  const match = matchBestPreset(caps, layoutWidth, layoutHeight, presets);
  if (match.count > 0) {
    for (const pair of match.pairs) {
      pair.cap.vk = pair.presetCap.vk;
      pair.cap.label = pair.presetCap.label;
      pair.cap.group = pair.presetCap.group ?? 'alpha';
    }
  }

  // 匹配率足够高时，用预设把照片里漏检的键（Tab/Caps/Shift/空格等大键）补回，
  // 让主键区、编辑区、小键盘连成完整布局；补键位置由已匹配对拟合的线性映射推算
  let finalCaps = caps;
  let finalWidth = layoutWidth;
  let finalHeight = layoutHeight;
  if (match.preset && match.count >= Math.max(24, Math.ceil(caps.length * 0.55))) {
    const fitAxis = (
      uOf: (pair: { cap: KeyCap; presetCap: KeyCap }) => number,
      vOf: (pair: { cap: KeyCap; presetCap: KeyCap }) => number,
    ): { a: number; b: number } => {
      let n = 0;
      let su = 0;
      let sv = 0;
      let suu = 0;
      let suv = 0;
      for (const pair of match.pairs) {
        const u = uOf(pair);
        const v = vOf(pair);
        n += 1;
        su += u;
        sv += v;
        suu += u * u;
        suv += u * v;
      }
      const denom = n * suu - su * su;
      const a = Math.abs(denom) < 1e-6 ? 1 : (n * suv - su * sv) / denom;
      const b = n ? (sv - a * su) / n : 0;
      return { a, b };
    };
    const fitX = fitAxis(
      (pair) => pair.presetCap.x + pair.presetCap.w / 2,
      (pair) => pair.cap.x + pair.cap.w / 2,
    );
    const fitY = fitAxis(
      (pair) => pair.presetCap.y + pair.presetCap.h / 2,
      (pair) => pair.cap.y + pair.cap.h / 2,
    );
    const usedIds = new Set(match.pairs.map((pair) => pair.presetCap.id));
    const maxX = Math.max(...caps.map((cap) => cap.x + cap.w));
    const maxY = Math.max(...caps.map((cap) => cap.y + cap.h));
    const extra: KeyCap[] = [];
    for (const presetCap of match.preset.caps) {
      if (usedIds.has(presetCap.id)) continue;
      const cx = fitX.a * (presetCap.x + presetCap.w / 2) + fitX.b;
      const cy = fitY.a * (presetCap.y + presetCap.h / 2) + fitY.b;
      // 只补落在已识别范围内的缺口，避免把预设里照片没有的键补进来
      if (cx < -0.75 || cx > maxX + 1.5 || cy < -0.75 || cy > maxY + 1.5) continue;
      const overlapped = caps.some(
        (cap) =>
          Math.abs(cap.x + cap.w / 2 - cx) < 0.55 && Math.abs(cap.y + cap.h / 2 - cy) < 0.55,
      );
      if (overlapped) continue;
      extra.push(
        createCap(cx - presetCap.w / 2, cy - presetCap.h / 2, {
          w: presetCap.w,
          h: presetCap.h,
          vk: presetCap.vk,
          label: presetCap.label,
          group: presetCap.group ?? 'alpha',
        }),
      );
    }
    if (extra.length) {
      finalCaps = [...caps, ...extra].sort((a, b) => a.y - b.y || a.x - b.x);
      finalWidth = Math.max(1, Math.max(...finalCaps.map((cap) => cap.x + cap.w)));
      finalHeight = Math.max(1, Math.max(...finalCaps.map((cap) => cap.y + cap.h)));
      debug.filled = extra.length;
    }
  }

  // 已匹配按键的像素包围盒：用于自动裁掉背景后二次识别
  if (match.pairs.length >= 20) {
    let left = Number.POSITIVE_INFINITY;
    let top = Number.POSITIVE_INFINITY;
    let right = 0;
    let bottom = 0;
    for (const pair of match.pairs) {
      const cap = pair.cap;
      left = Math.min(left, boardLeft + cap.x * pitch);
      top = Math.min(top, boardTop + cap.y * unitH);
      right = Math.max(right, boardLeft + (cap.x + cap.w) * pitch);
      bottom = Math.max(bottom, boardTop + (cap.y + cap.h) * unitH);
    }
    const padX = pitch * 0.8;
    const padY = unitH * 0.8;
    debug.box = {
      left: Math.max(0, left - padX),
      top: Math.max(0, top - padY),
      right: Math.min(width, right + padX),
      bottom: Math.min(height, bottom + padY),
    };
  }

  let reason: string | undefined;
  if (finalCaps.length < 30) {
    reason = `仅识别出 ${finalCaps.length} 个键位，建议重拍或在编辑器里手动补齐`;
  } else if (match.count < Math.max(20, Math.ceil(finalCaps.length * 0.45))) {
    reason = '已生成几何草稿，但预设标签匹配不足，请用「套用预设标签」或「批量校准」修正';
  }
  return {
    caps: finalCaps,
    width: finalWidth,
    height: finalHeight,
    matched: match.count,
    presetId: match.preset?.id,
    reason,
    debug,
  };
}

interface PresetMatch {
  count: number;
  preset?: KeyboardLayout;
  pairs: Array<{ cap: KeyCap; presetCap: KeyCap }>;
  snap: boolean;
}

/** 行感知的一对一匹配：先限定到同一行，再比较横向距离。 */
function matchPresetCaps(
  caps: KeyCap[],
  layoutWidth: number,
  layoutHeight: number,
  preset: KeyboardLayout,
): Array<{ cap: KeyCap; presetCap: KeyCap }> {
  if (!preset.width || !preset.height || !preset.caps.length) return [];
  const used = new Set<number>();
  const pairs: Array<{ cap: KeyCap; presetCap: KeyCap }> = [];
  for (const cap of caps) {
    const cx = ((cap.x + cap.w / 2) / layoutWidth) * preset.width;
    const cy = ((cap.y + cap.h / 2) / layoutHeight) * preset.height;
    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    preset.caps.forEach((presetCap, index) => {
      if (used.has(index)) return;
      const pcy = presetCap.y + presetCap.h / 2;
      // 同一行约束：行高通常是 1u，容差 0.95u
      if (Math.abs(pcy - cy) > 0.95) return;
      const px = presetCap.x + presetCap.w / 2;
      const distance = Math.abs(px - cx);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    });
    if (bestIndex >= 0 && bestDistance <= 1.35) {
      used.add(bestIndex);
      pairs.push({ cap, presetCap: preset.caps[bestIndex] });
    }
  }
  return pairs;
}

function matchBestPreset(
  caps: KeyCap[],
  layoutWidth: number,
  layoutHeight: number,
  presets: KeyboardLayout[],
): PresetMatch {
  const rowCount = (list: KeyCap[]) => {
    const counts = new Map<number, number>();
    for (const cap of list) {
      const y = Math.round(cap.y);
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return [...counts.values()].filter((count) => count >= 4).length;
  };
  const detectedRows = rowCount(caps);
  // 只用宽度做温和过滤：全尺寸 22.5u / TKL 18.5u / 60% 15u，避免 60% 照片被 104 键预设抢走标签
  const structural = presets.filter(
    (preset) => Math.abs(preset.width - layoutWidth) <= 2.5,
  );
  const pool = structural.length ? structural : presets;
  if (typeof process !== 'undefined' && process.env?.KMM_DETECT_DEBUG) {
    console.log(
      `[struct] width=${layoutWidth.toFixed(2)} rows=${detectedRows} candidates=${pool.map((p) => p.id).join(',')}`,
    );
  }

  let best: PresetMatch = { count: 0, pairs: [], snap: false };
  let bestScore = Number.NEGATIVE_INFINITY;
  let bestRecall = 0;
  for (const preset of pool) {
    const pairs = matchPresetCaps(caps, layoutWidth, layoutHeight, preset);
    if (pairs.length < 12) continue;
    const precision = pairs.length / Math.max(1, caps.length);
    const recall = pairs.length / Math.max(1, preset.totalKeys);
    // F1 抑制「更大的预设靠多出来的键拿高分」，例如 TKL 照片误选 108 键
    const f1 = (2 * precision * recall) / Math.max(1e-6, precision + recall);
    const score = f1 * 100 + Math.min(6, pairs.length * 0.02);
    if (typeof process !== 'undefined' && process.env?.KMM_DETECT_DEBUG) {
      console.log(
        `[detect] preset=${preset.id} pairs=${pairs.length} precision=${precision.toFixed(3)} recall=${recall.toFixed(3)} f1=${f1.toFixed(3)}`,
      );
    }
    if (score > bestScore) {
      bestScore = score;
      bestRecall = recall;
      best = { count: pairs.length, preset, pairs, snap: false };
    }
  }
  if (!best.preset) return best;

  const adopt = best.count >= Math.max(20, Math.ceil(caps.length * 0.45)) && bestRecall >= 0.5;
  if (!adopt) {
    return { ...best, pairs: [] };
  }
  // 不自动替换几何：识别结果保留照片里的真实键位，预设只用来填标签；
  // 需要干净预设布局时由编辑器里的「用该预设重建布局」一键完成。
  return { ...best, snap: false };
}

/** 给已有草稿套用某套预设的标签（不改变几何）。 */
export function applyPresetLabels(
  caps: KeyCap[],
  layoutWidth: number,
  layoutHeight: number,
  preset: KeyboardLayout,
): { caps: KeyCap[]; matched: number } {
  const next = caps.map((cap) => ({ ...cap }));
  const pairs = matchPresetCaps(next, layoutWidth, layoutHeight, preset);
  for (const pair of pairs) {
    pair.cap.vk = pair.presetCap.vk;
    pair.cap.label = pair.presetCap.label;
    pair.cap.group = pair.presetCap.group ?? 'alpha';
  }
  return { caps: next, matched: pairs.length };
}

function rotate90(image: ImageData, clockwise: boolean): ImageData {
  const { width: w, height: h, data } = image;
  const out = new ImageData(h, w);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = clockwise ? h - 1 - y : y;
      const dy = clockwise ? x : w - 1 - x;
      const si = (y * w + x) * 4;
      const di = (dy * h + dx) * 4;
      out.data[di] = data[si];
      out.data[di + 1] = data[si + 1];
      out.data[di + 2] = data[si + 2];
      out.data[di + 3] = 255;
    }
  }
  return out;
}

function rotate180(image: ImageData): ImageData {
  return rotate90(rotate90(image, true), true);
}

function orientationScore(result: DetectResult): number {
  if (!result.caps.length) return -1e6;
  const wide = result.caps.filter((cap) => cap.w >= 3.5 && cap.h <= 1.6);
  const wideBottom = wide.some((cap) => cap.y + cap.h >= result.height * 0.65);
  const wideTop = wide.some((cap) => cap.y <= result.height * 0.35);
  const rows = new Set(result.caps.map((cap) => Math.round(cap.y))).size;
  let score = result.matched * 1.5;
  if (wide.length) score += 35;
  if (wideBottom) score += 140;
  // 空格键跑到画面顶部：多半把图倒过来识别了
  if (wideTop) score -= 200;
  if (result.width / result.height < 1.6) score -= 220;
  if (rows < 4 || rows > 7) score -= 70;
  score -= Math.min(80, Math.abs(rows - 6)) * 4;
  return score;
}

function cropImage(
  image: ImageData,
  box: { left: number; top: number; right: number; bottom: number },
): ImageData | null {
  const left = Math.max(0, Math.floor(box.left));
  const top = Math.max(0, Math.floor(box.top));
  const right = Math.min(image.width, Math.ceil(box.right));
  const bottom = Math.min(image.height, Math.ceil(box.bottom));
  const width = right - left;
  const height = bottom - top;
  if (width < 80 || height < 50) return null;
  if (width * height < image.width * image.height * 0.08) return null;
  const out = new ImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    const srcStart = ((top + y) * image.width + left) * 4;
    const dstStart = y * width * 4;
    out.data.set(image.data.subarray(srcStart, srcStart + width * 4), dstStart);
  }
  return out;
}

/**
 * 照片识别入口：自动尝试摆正方向，返回识别结果与摆正后的图像。
 * 竖图会尝试 90°/270°，横图会尝试原图/180°；未直接匹配时按已匹配按键的包围盒自动裁掉背景再试一次。
 */
export function detectLayoutFromPhoto(
  image: ImageData,
  presets: KeyboardLayout[],
): PhotoDetectResult {
  const portrait = image.height > image.width * 1.05;
  const landscape = image.width > image.height * 1.05;
  const candidates: Array<{ image: ImageData; rotation: 0 | 90 | 180 | 270 }> = portrait
    ? [
        { image: rotate90(image, false), rotation: 270 },
        { image: rotate90(image, true), rotation: 90 },
      ]
    : landscape
      ? [
          { image, rotation: 0 },
          { image: rotate180(image), rotation: 180 },
        ]
      : [
          { image, rotation: 0 },
          { image: rotate90(image, false), rotation: 270 },
          { image: rotate90(image, true), rotation: 90 },
          { image: rotate180(image), rotation: 180 },
        ];

  let best: { result: DetectResult; image: ImageData; rotation: 0 | 90 | 180 | 270 } | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    let result = detectOnUpright(candidate.image, presets);
    let usedImage = candidate.image;

    // 只在初检结果已经大致像键盘时，才用包围盒自动裁背景重试；否则容易把桌面纹理裁进来
    const bands = result.debug?.bands ?? 0;
    const aspect = result.width / Math.max(1, result.height);
    const plausible =
      bands >= 5 && bands <= 7 && aspect >= 1.8 && aspect <= 5.2 && result.caps.length <= 150;
    if (!result.snapped && plausible && result.debug?.box) {
      const box = result.debug.box;
      const boxArea = (box.right - box.left) * (box.bottom - box.top);
      const imageArea = candidate.image.width * candidate.image.height;
      if (boxArea < imageArea * 0.9) {
        const cropped = cropImage(candidate.image, box);
        if (cropped) {
          const retry = detectOnUpright(cropped, presets);
          if (retry.snapped || orientationScore(retry) > orientationScore(result)) {
            result = retry;
            usedImage = cropped;
          }
        }
      }
    }

    const score = orientationScore(result);
    if (score > bestScore) {
      bestScore = score;
      best = { result, image: usedImage, rotation: candidate.rotation };
    }
  }
  const chosen = best ?? {
    result: detectOnUpright(image, presets),
    image,
    rotation: 0 as const,
  };
  return {
    ...chosen.result,
    image: chosen.image,
    rotation: chosen.rotation,
    debug: {
      ...(chosen.result.debug ?? { rowLines: 0, bands: 0, rects: 0, pitch: 0, unitH: 0 }),
      rotation: chosen.rotation,
    },
  };
}

/** 兼容旧调用：不做方向尝试，直接在给定图像上识别。 */
export function detectLayoutFromImage(
  image: ImageData,
  presets: KeyboardLayout[],
): DetectResult {
  return detectOnUpright(image, presets);
}

interface PixelPoint {
  x: number;
  y: number;
}

/**
 * 自动找键盘本体四角：键盘区域键缝密集、梯度能量远高于平滑桌面/背景。
 * 用梯度密度投影取最长连续区间作为键盘外框；不可信时返回 null 交给默认四角。
 */
export function autoDetectBoardQuad(image: ImageData): PixelPoint[] | null {
  const { width, height, data } = image;
  if (width < 60 || height < 40) return null;
  const scale = Math.max(1, Math.floor(Math.max(width, height) / 420));
  const w = Math.max(2, Math.floor(width / scale));
  const h = Math.max(2, Math.floor(height / scale));

  const gray = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, y * scale);
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, x * scale);
      const p = (sy * width + sx) * 4;
      gray[y * w + x] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
  }

  const grad = new Float32Array(w * h);
  let maxGrad = 0;
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const gx = Math.abs(gray[y * w + x + 1] - gray[y * w + x - 1]);
      const gy = Math.abs(gray[(y + 1) * w + x] - gray[(y - 1) * w + x]);
      const g = gx + gy;
      grad[y * w + x] = g;
      if (g > maxGrad) maxGrad = g;
    }
  }
  if (maxGrad < 10) return null;
  const threshold = maxGrad * 0.22;

  const colHit = new Float32Array(w);
  const rowHit = new Float32Array(h);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      if (grad[y * w + x] >= threshold) {
        colHit[x] += 1;
        rowHit[y] += 1;
      }
    }
  }
  for (let x = 0; x < w; x += 1) colHit[x] /= h;
  for (let y = 0; y < h; y += 1) rowHit[y] /= w;

  const longestSpan = (profile: Float32Array, minRatio: number): { from: number; to: number } | null => {
    let start = -1;
    let best: { from: number; to: number } | null = null;
    for (let i = 0; i <= profile.length; i += 1) {
      const on = i < profile.length && profile[i] >= minRatio;
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        if (!best || i - start > best.to - best.from) best = { from: start, to: i };
        start = -1;
      }
    }
    return best;
  };

  let xs: { from: number; to: number } | null = null;
  let ys: { from: number; to: number } | null = null;
  for (const ratio of [0.45, 0.32, 0.22, 0.15]) {
    xs = longestSpan(colHit, ratio);
    ys = longestSpan(rowHit, ratio);
    if (xs && ys) break;
  }
  if (!xs || !ys) return null;

  const left = xs.from * scale;
  const right = Math.min(width, xs.to * scale);
  const top = ys.from * scale;
  const bottom = Math.min(height, ys.to * scale);
  const bw = right - left;
  const bh = bottom - top;
  if (bw < width * 0.2 || bh < height * 0.2) return null;
  const aspect = bw / Math.max(1, bh);
  if (aspect < 1.2 || aspect > 6) return null;
  // 几乎覆盖整幅图时没有裁剪价值，沿用默认四角
  if (bw > width * 0.985 && bh > height * 0.97) return null;
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

/**
 * 识别质量评估：质量偏低时不建议直接进编辑器，提示用户重新框选键盘四角。
 * 已套用预设的结果默认通过。
 */
export function assessDetectQuality(result: DetectResult): { ok: boolean; message?: string } {
  if (!result.caps.length) {
    return { ok: false, message: result.reason || '未识别到键位，请重新框选键盘四角' };
  }

  const bands = result.debug?.bands ?? 0;
  const aspect = result.width / Math.max(1, result.height);
  if (bands > 8) {
    return {
      ok: false,
      message: '检测到过多行，背景可能被当成了按键。请把四个角拖到键盘四角后重新识别。',
    };
  }
  if (aspect < 1.8 || aspect > 5.5) {
    return {
      ok: false,
      message: '识别区域比例异常，建议只框住键盘本体（去掉桌面和背景）。',
    };
  }
  if (result.caps.length > 150) {
    return {
      ok: false,
      message: `识别出 ${result.caps.length} 个键位，明显多于实际键盘。请缩小框选范围后重试。`,
    };
  }
  if (result.matched < 30) {
    return {
      ok: false,
      message: '与预设键位匹配不足，建议正对键盘、避开反光并重新框选。',
    };
  }
  return { ok: true };
}

/**
 * 透视校正：把四角四边形重采样为正面矩形。
 * 返回等比例缩放后的 ImageData，供识别与编辑器底图共用。
 */
export function rectifyPerspective(
  source: ImageData,
  corners: Array<{ x: number; y: number }>,
  maxSide = 1400,
): ImageData {
  const [tl, tr, br, bl] = corners;
  const topWidth = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottomWidth = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftHeight = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightHeight = Math.hypot(br.x - tr.x, br.y - tr.y);
  const rawWidth = Math.max(2, (topWidth + bottomWidth) / 2);
  const rawHeight = Math.max(2, (leftHeight + rightHeight) / 2);
  const scale = Math.min(1, maxSide / Math.max(rawWidth, rawHeight));
  const outW = Math.max(2, Math.round(rawWidth * scale));
  const outH = Math.max(2, Math.round(rawHeight * scale));

  const h = solveHomography(
    [
      { x: 0, y: 0 },
      { x: outW, y: 0 },
      { x: outW, y: outH },
      { x: 0, y: outH },
    ],
    [tl, tr, br, bl],
  );
  const out = new ImageData(outW, outH);
  const src = source.data;
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      const denom = h[6] * x + h[7] * y + 1;
      const sx = (h[0] * x + h[1] * y + h[2]) / denom;
      const sy = (h[3] * x + h[4] * y + h[5]) / denom;
      const px = clamp(Math.round(sx), 0, source.width - 1);
      const py = clamp(Math.round(sy), 0, source.height - 1);
      const srcIdx = (py * source.width + px) * 4;
      const dstIdx = (y * outW + x) * 4;
      out.data[dstIdx] = src[srcIdx];
      out.data[dstIdx + 1] = src[srcIdx + 1];
      out.data[dstIdx + 2] = src[srcIdx + 2];
      out.data[dstIdx + 3] = 255;
    }
  }
  return out;
}

/** 解 8 元线性方程组，求目标矩形四角 → 源四边形的单应矩阵（h33 固定为 1）。 */
function solveHomography(
  from: Array<{ x: number; y: number }>,
  to: Array<{ x: number; y: number }>,
): number[] {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const { x, y } = from[i];
    const { x: u, y: v } = to[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  for (let col = 0; col < 8; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 8; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (pivot !== col) {
      [a[col], a[pivot]] = [a[pivot], a[col]];
      [b[col], b[pivot]] = [b[pivot], b[col]];
    }
    const div = a[col][col] || 1e-8;
    for (let k = col; k < 8; k += 1) a[col][k] /= div;
    b[col] /= div;
    for (let row = 0; row < 8; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      if (!factor) continue;
      for (let k = col; k < 8; k += 1) a[row][k] -= factor * a[col][k];
      b[row] -= factor * b[col];
    }
  }
  return b;
}
