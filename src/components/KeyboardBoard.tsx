import { useMemo } from 'react';
import type { KeyboardLayout } from '../api/types';
import { heatColor } from '../utils/format';
import { shiftCharOf } from '../utils/keys';

interface KeyboardBoardProps {
  layout: KeyboardLayout;
  /** 统计模式：vk → 次数 */
  counts?: Record<string, number>;
  mode?: 'stats' | 'live' | 'plain';
  /** 实时模式：vk → 点亮截止时间（Date.now() 毫秒） */
  downKeys?: Record<number, number>;
  /** 由父组件驱动的时钟，用于让高亮自然过期 */
  clock?: number;
  /** Shift 是否按住：为 true 时键帽切换到上档字符（!@#$%^&*()_+{}|:"<>? 等） */
  shift?: boolean;
  onCapClick?: (vk: number) => void;
  className?: string;
}

function shortCount(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/**
 * 通用键盘渲染：坐标来自后端布局定义（1u 网格），
 * 支持统计热力、实时点亮与纯预览三种模式。
 */
export function KeyboardBoard({
  layout,
  counts,
  mode = 'stats',
  downKeys,
  clock = 0,
  shift = false,
  onCapClick,
  className = '',
}: KeyboardBoardProps) {
  const maxCount = useMemo(() => {
    const values = Object.values(counts ?? {}).map(Number);
    return values.length ? Math.max(1, ...values) : 1;
  }, [counts]);

  return (
    <div
      className={`kb-board kb-${layout.kind} kb-mode-${mode} ${className}`.trim()}
      style={{ paddingTop: `${(layout.height / layout.width) * 100}%` }}
    >
      <div className="kb-caps">
        {layout.caps.map((cap) => {
          const count = Number(counts?.[String(cap.vk)] ?? 0);
          const ratio = count > 0 ? Math.sqrt(count / maxCount) : 0;
          const down = mode === 'live' && (downKeys?.[cap.vk] ?? 0) > clock;
          // Shift 按住时优先显示上档字符；字母本身已是大写，功能键保持原标签
          const label = shift ? (shiftCharOf(cap.vk) ?? cap.label) : cap.label;
          const classes = [
            'kb-cap',
            `kb-cap-${cap.group ?? 'alpha'}`,
            down ? 'is-down' : '',
            mode === 'stats' && ratio > 0.55 ? 'is-hot' : '',
            count > 0 ? 'has-count' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <div
              key={cap.id ?? `${cap.vk}-${cap.x}-${cap.y}`}
              className={classes}
              data-vk={cap.vk}
              title={
                mode === 'stats'
                  ? `${cap.label}：${count.toLocaleString('zh-CN')} 次`
                  : label
              }
              onClick={onCapClick ? () => onCapClick(cap.vk) : undefined}
              style={{
                left: `${(cap.x / layout.width) * 100}%`,
                top: `${(cap.y / layout.height) * 100}%`,
                width: `${(cap.w / layout.width) * 100}%`,
                height: `${(cap.h / layout.height) * 100}%`,
                ...(mode === 'stats'
                  ? {
                      background: count > 0 ? heatColor(ratio) : undefined,
                      opacity: count > 0 ? 1 : 0.78,
                    }
                  : {}),
              }}
            >
              <span className="kb-cap-label">{label}</span>
              {mode === 'stats' && count > 0 && ratio > 0.35 && (
                <span className="kb-cap-count">{shortCount(count)}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
