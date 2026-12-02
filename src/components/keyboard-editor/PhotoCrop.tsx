import { useEffect, useRef, useState } from 'react';
import type { KeyboardLayoutMeta } from '../../api/types';
import { getKeyboardLayout } from '../../../electron/services/keyboardLayouts';
import { clamp } from '../../utils/layoutGeometry';
import {
  assessDetectQuality,
  autoDetectBoardQuad,
  detectLayoutFromPhoto,
  rectifyPerspective,
  type DetectResult,
  type PhotoDetectResult,
} from '../../utils/photoKeyDetect';

interface Point {
  x: number;
  y: number;
}

interface SourceImage {
  data: ImageData;
  width: number;
  height: number;
  url: string;
}

export function PhotoCrop({
  presets,
  onDetected,
  onUsePreset,
}: {
  presets: KeyboardLayoutMeta[];
  onDetected: (result: DetectResult, previewUrl: string) => void;
  onUsePreset: (presetId: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<SourceImage | null>(null);
  const [corners, setCorners] = useState<Point[]>([
    { x: 0.05, y: 0.05 },
    { x: 0.95, y: 0.05 },
    { x: 0.95, y: 0.95 },
    { x: 0.05, y: 0.95 },
  ]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<DetectResult | null>(null);
  const [lowQuality, setLowQuality] = useState<{
    result: PhotoDetectResult;
    previewUrl: string;
    message: string;
  } | null>(null);
  const [presetId, setPresetId] = useState(
    presets.find((item) => !item.isCustom)?.id ?? 'full-104',
  );

  useEffect(() => {
    if (dragIndex === null) return;
    const move = (event: PointerEvent) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const nx = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      const ny = clamp((event.clientY - rect.top) / rect.height, 0, 1);
      setCorners((prev) => {
        const next = [...prev];
        const gap = 0.03;
        if (dragIndex === 0) {
          next[0] = {
            x: clamp(Math.min(nx, prev[1].x - gap), 0, 1),
            y: clamp(Math.min(ny, prev[3].y - gap), 0, 1),
          };
        } else if (dragIndex === 1) {
          next[1] = {
            x: clamp(Math.max(nx, prev[0].x + gap), 0, 1),
            y: clamp(Math.min(ny, prev[2].y - gap), 0, 1),
          };
        } else if (dragIndex === 2) {
          next[2] = {
            x: clamp(Math.max(nx, prev[3].x + gap), 0, 1),
            y: clamp(Math.max(ny, prev[1].y + gap), 0, 1),
          };
        } else {
          next[3] = {
            x: clamp(Math.min(nx, prev[2].x - gap), 0, 1),
            y: clamp(Math.max(ny, prev[0].y + gap), 0, 1),
          };
        }
        return next;
      });
    };
    const up = () => setDragIndex(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [dragIndex]);

  const loadFile = async (file: File) => {
    setError('');
    setFailed(null);
    setLowQuality(null);
    if (!file.type.startsWith('image/')) {
      setError('请选择图片文件（PNG / JPG / WebP）');
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(2, Math.round(bitmap.width * scale));
      const height = Math.max(2, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('当前环境不支持 Canvas');
      ctx.drawImage(bitmap, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height);
      const url = canvas.toDataURL('image/jpeg', 0.88);
      bitmap.close?.();
      const next: SourceImage = { data, width, height, url };
      setSource(next);
      // 上传即自动：找键盘本体 → 透视矫正 → 自动摆正 → 自动识别
      const quad = autoQuadOf(data);
      setCorners(quad);
      void performDetect(next, quad, true);
    } catch (err) {
      setError(`读取图片失败：${(err as Error).message}`);
    }
  };

  /** 自动四角：识别前先找键盘本体，返回归一化四角；找不到时返回默认全图四角 */
  const autoQuadOf = (data: ImageData): Point[] => {
    const quad = autoDetectBoardQuad(data);
    const fallback: Point[] = [
      { x: 0.04, y: 0.04 },
      { x: 0.96, y: 0.04 },
      { x: 0.96, y: 0.96 },
      { x: 0.04, y: 0.96 },
    ];
    if (!quad) return fallback;
    const w = Math.max(1, data.width - 1);
    const h = Math.max(1, data.height - 1);
    return quad.map((point) => ({ x: clamp(point.x / w, 0, 1), y: clamp(point.y / h, 0, 1) }));
  };

  /** 透视矫正 + 自动摆正 + 自动裁背景识别；自动四角与默认四角各跑一次，取匹配更好的 */
  const performDetect = async (src: SourceImage, quad: Point[], auto: boolean) => {
    setBusy(true);
    setError('');
    setFailed(null);
    setLowQuality(null);

    const runOnce = (points: Point[]): { result: PhotoDetectResult; previewUrl: string } => {
      const pixelCorners = points.map((corner) => ({
        x: corner.x * (src.width - 1),
        y: corner.y * (src.height - 1),
      }));
      const rectified = rectifyPerspective(src.data, pixelCorners, 1400);
      const presetLayouts = presets
        .filter((item) => !item.isCustom)
        .map((item) => getKeyboardLayout(item.id))
        .filter((layout) => layout.caps.length > 0);
      const result = detectLayoutFromPhoto(
        rectified,
        presetLayouts.length ? presetLayouts : [getKeyboardLayout('full-104')],
      );
      const previewCanvas = document.createElement('canvas');
      previewCanvas.width = result.image.width;
      previewCanvas.height = result.image.height;
      previewCanvas.getContext('2d')?.putImageData(result.image, 0, 0);
      return { result, previewUrl: previewCanvas.toDataURL('image/jpeg', 0.85) };
    };

    try {
      // 让“自动处理中”先渲染出来，再做同步像素计算
      await new Promise((resolve) => window.setTimeout(resolve, 24));
      let usedQuad = quad;
      let chosen = runOnce(quad);
      if (auto) {
        const autoQuad = autoQuadOf(src.data);
        const differs = autoQuad.some(
          (point, index) =>
            Math.abs(point.x - quad[index].x) > 0.01 || Math.abs(point.y - quad[index].y) > 0.01,
        );
        if (differs) {
          const alt = runOnce(autoQuad);
          // 自动框必须明显更优才采用，避免误裁剪掉键盘边缘
          if (alt.result.matched > chosen.result.matched + 2) {
            chosen = alt;
            usedQuad = autoQuad;
          }
        }
      }
      setCorners(usedQuad);
      if (!chosen.result.caps.length) {
        setFailed(chosen.result);
        return;
      }
      const quality = assessDetectQuality(chosen.result);
      if (!quality.ok) {
        setLowQuality({
          result: chosen.result,
          previewUrl: chosen.previewUrl,
          message: auto ? `自动识别未达标：${quality.message}` : quality.message ?? '识别质量偏低',
        });
        return;
      }
      onDetected(chosen.result, chosen.previewUrl);
    } catch (err) {
      setError(`识别失败：${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const runDetect = () => {
    if (!source) return;
    void performDetect(source, corners, false);
  };

  const polygon = corners.map((corner) => `${corner.x},${corner.y}`).join(' ');

  return (
    <div className="photo-crop">
      {error && <div className="wizard-error">{error}</div>}

      {!source ? (
        <div className="photo-drop">
          <div className="photo-drop-icon">⌨</div>
          <div className="photo-drop-title">上传一张键盘正面照片</div>
          <div className="hint">
            上传后会自动裁剪、矫正并识别键位；建议正对键盘、光线均匀、避免反光和键帽遮挡。
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => fileRef.current?.click()}>
            选择图片
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            style={{ display: 'none' }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void loadFile(file);
            }}
          />
        </div>
      ) : (
        <>
          <div className="photo-stage-wrap">
            <div
              className="photo-stage"
              ref={stageRef}
            >
              <img src={source.url} alt="键盘照片" draggable={false} />
              <svg className="photo-quad" viewBox="0 0 1 1" preserveAspectRatio="none">
                <polygon points={polygon} />
              </svg>
              {corners.map((corner, index) => (
                <button
                  key={index}
                  className="photo-corner"
                  style={{ left: `${corner.x * 100}%`, top: `${corner.y * 100}%` }}
                  title="拖动校正键盘四角"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    setDragIndex(index);
                  }}
                />
              ))}
            </div>
          </div>
          <div className="photo-crop-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>
              重新选择
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => source && setCorners(autoQuadOf(source.data))}
            >
              重置四角
            </button>
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={runDetect}>
              {busy ? '自动处理中…' : '重新识别'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              style={{ display: 'none' }}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void loadFile(file);
              }}
            />
          </div>
          <p className="hint">
            上传后会自动找键盘本体 → 透视矫正 → 自动摆正 → 识别键位，无需手动操作。
            结果边缘有偏差时，可把四个圆点拖到键盘外框四角，再点“重新识别”。
          </p>
        </>
      )}

      {lowQuality && (
        <div className="wizard-warning">
          <div>{lowQuality.message}</div>
          <div className="photo-crop-actions">
            <button className="btn btn-secondary btn-sm" onClick={() => setLowQuality(null)}>
              重新框选
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => onDetected(lowQuality.result, lowQuality.previewUrl)}
            >
              仍然进入编辑器
            </button>
          </div>
        </div>
      )}

      {failed && (
        <div className="wizard-warning">
          <div>{failed.reason || '未能识别出键位'}</div>
          <div className="photo-crop-actions">
            <select
              className="select"
              value={presetId}
              onChange={(event) => setPresetId(event.target.value)}
            >
              {presets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <button className="btn btn-secondary btn-sm" onClick={() => onUsePreset(presetId)}>
              用预设草稿继续
            </button>
          </div>
        </div>
      )}

      <div className="photo-preset">
        <span className="hint">没有合适的照片？可以直接选一个预设布局起步：</span>
        <select
          className="select"
          value={presetId}
          onChange={(event) => setPresetId(event.target.value)}
        >
          {presets.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <button className="btn btn-ghost btn-sm" onClick={() => onUsePreset(presetId)}>
          用预设起步
        </button>
      </div>
    </div>
  );
}
