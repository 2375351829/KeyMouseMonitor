import { useEffect, useState } from 'react';
import type { KeyCap } from '../../api/types';
import { invoke, on } from '../../api/bridge';
import { createCap, snapUnit } from '../../utils/layoutGeometry';
import { keyName, labelOfInput, shiftCharOf, vkOfEvent } from '../../utils/keys';

interface CapturedKey {
  vk: number;
  label: string;
  /** 浏览器给出的实际输入值（event.key），用于确认到底按了哪个键 */
  input: string;
  /** 物理位置码（event.code），如 KeyA / Digit1 / Space */
  code: string;
}

/** 常见大键的默认宽度（1u 制）；进入编辑器后仍可自由调整 */
const DEFAULT_WIDTH: Record<number, number> = {
  0x20: 6.25, // 空格
  0x08: 2, // Backspace
  0x09: 1.5, // Tab
  0x14: 1.75, // CapsLock
  0x0d: 2.25, // Enter
  0xa0: 2.25, // 左 Shift
  0xa1: 2.25, // 右 Shift
  0xa2: 1.25, // 左 Ctrl
  0xa3: 1.25, // 右 Ctrl
  0xa4: 1.25, // 左 Alt
  0xa5: 1.25, // 右 Alt
  0x5b: 1.25, // 左 Win
  0x5c: 1.25, // 右 Win
};

/**
 * 逐行录入键位：用户按「从左到右」依次敲每一行的物理键，点按钮确认换行。
 * 用于照片识别偏差过大或非标准配列时，直接从真实键盘生成布局。
 */
export function RowCapturePanel({
  onDone,
  onCancel,
}: {
  onDone: (caps: KeyCap[], width: number, height: number) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<CapturedKey[][]>([]);
  const [current, setCurrent] = useState<CapturedKey[]>([]);
  const [last, setLast] = useState<CapturedKey | null>(null);
  const [notice, setNotice] = useState('');
  /** Windows「PrtSc 截图」开关状态：wasOn=原本开启，ok=本次是否成功关闭 */
  const [prtsc, setPrtsc] = useState<{ ok: boolean; wasOn: boolean } | null>(null);

  const suspendPrtsc = () => {
    void invoke<{ ok: boolean; changed: boolean; previous: string | null }>(
      'system.prtsc.suspend',
    )
      .then((result) => {
        if (!result) return;
        setPrtsc({ ok: result.ok, wasOn: result.previous !== '0' });
      })
      .catch(() => setPrtsc({ ok: false, wasOn: true }));
  };

  const pushKey = (vk: number, label: string, input: string, code: string) => {
    const captured: CapturedKey = { vk, label, input, code };
    setNotice('');
    setLast(captured);
    setCurrent((prev) => [...prev, captured]);
  };

  // 录入拦截：开启后采集线程吞掉所有真实按键（含 Win、CapsLock、媒体键），避免触发系统功能
  useEffect(() => {
    void invoke('capture.mode', { enabled: true }).catch(() => undefined);
    // PrtSc 截图是系统级热键，钩子拦不住，先临时关闭系统开关
    suspendPrtsc();
    // 拦截生效时 DOM 收不到按键，改由 worker 回传；未生效时仍可用 DOM 事件兜底
    const off = on('capture.key', (data) => {
      const payload = data as { vk?: number; shifted?: boolean } | undefined;
      const vk = Number(payload?.vk) || 0;
      if (!vk) return;
      const shifted = !!payload?.shifted;
      pushKey(
        vk,
        (shifted ? shiftCharOf(vk) : null) ?? keyName(vk),
        shifted ? 'Shift 组合（拦截）' : '（拦截模式）',
        `VK ${vk}`,
      );
    });
    return () => {
      off();
      void invoke('capture.mode', { enabled: false }).catch(() => undefined);
      // 录入结束/取消后恢复 PrtSc 截图开关
      void invoke('system.prtsc.restore').catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      // 输入法（中文/日文等）会拦截按键，keyCode 统一变成 229，无法判断真实键位
      if (event.keyCode === 229 || event.key === 'Process') {
        setNotice('检测到输入法正在处理按键，请切换到英文输入法后重新按这个键');
        return;
      }
      const vk = vkOfEvent(event);
      if (!vk) return;
      pushKey(vk, labelOfInput(event.key, vk), event.key, event.code);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);

  const advanceRow = () => {
    if (!current.length) return;
    setRows((prev) => [...prev, current]);
    setCurrent([]);
    setLast(null);
  };

  const undo = () => {
    if (current.length) {
      const next = current.slice(0, -1);
      setCurrent(next);
      setLast(next.length ? next[next.length - 1] : null);
      return;
    }
    if (!rows.length) return;
    const previous = rows[rows.length - 1];
    setCurrent(previous);
    setRows(rows.slice(0, -1));
    setLast(previous.length ? previous[previous.length - 1] : null);
  };

  const finish = () => {
    const all = current.length ? [...rows, current] : rows;
    if (!all.length) return;
    const caps: KeyCap[] = [];
    all.forEach((row, rowIndex) => {
      let x = 0;
      for (const key of row) {
        const keyWidth = snapUnit(DEFAULT_WIDTH[key.vk] ?? 1);
        caps.push(
          createCap(x, rowIndex, {
            w: keyWidth,
            h: 1,
            vk: key.vk,
            label: key.label,
            group: 'alpha',
          }),
        );
        x += keyWidth;
      }
    });
    const width = Math.max(1, Math.max(...caps.map((cap) => cap.x + cap.w)));
    onDone(caps, width, all.length);
  };

  const total = rows.reduce((sum, row) => sum + row.length, 0) + current.length;
  const chipStyle: React.CSSProperties = {
    padding: '3px 9px',
    borderRadius: 6,
    fontSize: 12,
    background: 'rgba(127,127,127,0.14)',
    border: '1px solid rgba(127,127,127,0.28)',
  };
  const detailStyle: React.CSSProperties = { marginTop: 6, fontSize: 12, opacity: 0.75 };

  return (
    <div className="row-capture">
      <div className="wizard-option">
        <div className="wizard-option-title">第 {rows.length + 1} 行</div>
        <p className="hint">
          请从左到右依次按下这一行的所有物理键（Shift、空格等大键也要按），按完点「本行完成，换行」。
          录入时按键会被拦截，不会触发系统功能（Win、CapsLock、媒体键也不会）。已录入 {total} 键。
        </p>
        <div
          className="hint"
          style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
        >
          <span>
            {prtsc
              ? prtsc.wasOn
                ? prtsc.ok
                  ? 'Windows「PrtSc 截图」已临时关闭，录入结束后自动恢复。'
                  : '未能关闭 Windows「PrtSc 截图」，按 PrtSc 仍可能触发系统截图。'
                : 'Windows「PrtSc 截图」当前已是关闭状态。'
              : '正在检查 Windows「PrtSc 截图」开关…'}
          </span>
          <button className="btn btn-ghost btn-sm" onClick={suspendPrtsc}>
            一键关闭 PrtSc 截图
          </button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, minHeight: 34, alignItems: 'center' }}>
          {current.length === 0 ? (
            <span className="hint">等待按键…</span>
          ) : (
            current.map((key, index) => (
              <span
                key={`${key.vk}-${index}`}
                style={chipStyle}
                title={`物理码 ${key.code || '—'} · VK ${key.vk} · 输入值 “${key.input}”`}
              >
                {key.label}
              </span>
            ))
          )}
        </div>
        {notice && <div className="hint" style={{ color: 'var(--warn, #d98324)', marginTop: 6 }}>{notice}</div>}
        {last && (
          <div style={detailStyle}>
            最近一次：输入值 “{last.input}” · 物理码 {last.code || '—'} · VK {last.vk} · 标签 {last.label}
          </div>
        )}
        <div className="photo-crop-actions" style={{ marginTop: 10 }}>
          <button className="btn btn-primary btn-sm" disabled={!current.length} onClick={advanceRow}>
            本行完成，换行
          </button>
          <button
            className="btn btn-ghost btn-sm"
            disabled={!current.length && !rows.length}
            onClick={undo}
          >
            撤销上一个
          </button>
          <button
            className="btn btn-secondary btn-sm"
            disabled={!current.length && !rows.length}
            onClick={finish}
          >
            结束并生成布局
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="wizard-option">
          <div className="wizard-option-title">已确认 {rows.length} 行</div>
          {rows.map((row, index) => (
            <div key={index} className="hint">
              第 {index + 1} 行（{row.length} 键）：{row.map((key) => key.label).join(' · ')}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
