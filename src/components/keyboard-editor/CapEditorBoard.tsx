import { useRef, useState } from 'react';
import type { KeyCap } from '../../api/types';
import { keyName } from '../../utils/keys';
import { capBoxStyle, clamp, createCap, snapUnit } from '../../utils/layoutGeometry';

interface DragState {
  id: string;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  orig: KeyCap;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export function CapEditorBoard({
  caps,
  width,
  height,
  selectedId,
  backgroundUrl,
  tool,
  onSelect,
  onChange,
}: {
  caps: KeyCap[];
  width: number;
  height: number;
  selectedId: string | null;
  backgroundUrl?: string;
  tool: 'select' | 'add';
  onSelect: (id: string | null) => void;
  onChange: (caps: KeyCap[]) => void;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const toUnits = (dxPx: number, dyPx: number) => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return { du: 0, dv: 0 };
    return { du: (dxPx / rect.width) * width, dv: (dyPx / rect.height) * height };
  };

  const startDrag = (event: React.PointerEvent, cap: KeyCap, mode: 'move' | 'resize') => {
    event.preventDefault();
    event.stopPropagation();
    onSelect(cap.id ?? null);
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    setDrag({
      id: cap.id ?? '',
      mode,
      startX: event.clientX,
      startY: event.clientY,
      orig: { ...cap },
      dx: 0,
      dy: 0,
      dw: 0,
      dh: 0,
    });
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    if (!drag) return;
    const { du, dv } = toUnits(event.clientX - drag.startX, event.clientY - drag.startY);
    if (drag.mode === 'move') {
      const dx = snapUnit(du);
      const dy = snapUnit(dv);
      setDrag((prev) => (prev ? { ...prev, dx, dy } : prev));
    } else {
      const dw = snapUnit(du);
      const dh = snapUnit(dv);
      setDrag((prev) => (prev ? { ...prev, dw, dh } : prev));
    }
  };

  const finishDrag = () => {
    if (!drag) return;
    const moved =
      drag.mode === 'move' ? drag.dx !== 0 || drag.dy !== 0 : drag.dw !== 0 || drag.dh !== 0;
    if (moved) {
      onChange(
        caps.map((cap) => {
          if (cap.id !== drag.id) return cap;
          if (drag.mode === 'move') {
            return {
              ...cap,
              x: clamp(snapUnit(drag.orig.x + drag.dx), 0, Math.max(0, width - cap.w)),
              y: clamp(snapUnit(drag.orig.y + drag.dy), 0, Math.max(0, height - cap.h)),
            };
          }
          return {
            ...cap,
            w: clamp(snapUnit(drag.orig.w + drag.dw), 0.25, Math.max(0.25, width - cap.x)),
            h: clamp(snapUnit(drag.orig.h + drag.dh), 0.25, Math.max(0.25, height - cap.y)),
          };
        }),
      );
    }
    setDrag(null);
  };

  const handleBoardDown = (event: React.PointerEvent) => {
    const target = event.target as HTMLElement;
    const onEmpty = target === event.currentTarget || target.classList.contains('cap-editor-bg');
    if (!onEmpty) return;
    onSelect(null);
    if (tool !== 'add') return;
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = clamp(
      snapUnit(((event.clientX - rect.left) / rect.width) * width),
      0,
      Math.max(0, width - 1),
    );
    const y = clamp(
      snapUnit(((event.clientY - rect.top) / rect.height) * height),
      0,
      Math.max(0, height - 1),
    );
    const cap = createCap(x, y);
    onChange([...caps, cap]);
    onSelect(cap.id ?? null);
  };

  return (
    <div
      ref={boardRef}
      className={`cap-editor-board tool-${tool}`}
      style={{ aspectRatio: `${width} / ${height}` }}
      onPointerDown={handleBoardDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={() => setDrag(null)}
    >
      {backgroundUrl ? (
        <img className="cap-editor-bg" src={backgroundUrl} alt="" draggable={false} />
      ) : (
        <div className="cap-editor-bg cap-editor-bg-plain" />
      )}
      <div className="cap-editor-grid" />
      {caps.map((cap) => {
        const effective =
          drag && drag.id === cap.id
            ? drag.mode === 'move'
              ? {
                  ...cap,
                  x: clamp(drag.orig.x + drag.dx, 0, Math.max(0, width - cap.w)),
                  y: clamp(drag.orig.y + drag.dy, 0, Math.max(0, height - cap.h)),
                }
              : {
                  ...cap,
                  w: clamp(drag.orig.w + drag.dw, 0.25, Math.max(0.25, width - cap.x)),
                  h: clamp(drag.orig.h + drag.dh, 0.25, Math.max(0.25, height - cap.y)),
                }
            : cap;
        const selected = cap.id === selectedId;
        return (
          <div
            key={cap.id ?? `${cap.vk}-${cap.x}-${cap.y}`}
            className={`cap-editor-cap ${selected ? 'is-selected' : ''} ${cap.vk === 0 ? 'is-unbound' : ''}`}
            style={capBoxStyle(effective, width, height)}
            title={`${cap.label || keyName(cap.vk)} · x${cap.x} y${cap.y} ${cap.w}×${cap.h}u`}
            onPointerDown={(event) => startDrag(event, cap, 'move')}
          >
            <span>{cap.label || (cap.vk ? keyName(cap.vk) : '?')}</span>
            {selected && (
              <span
                className="cap-editor-resize"
                title="拖动缩放"
                onPointerDown={(event) => startDrag(event, cap, 'resize')}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
