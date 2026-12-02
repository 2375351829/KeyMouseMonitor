import { Keyboard, Minus, Square, X } from 'lucide-react';
import { win } from '../api/bridge';
import { useApp } from '../context';

/** WeFlow 风格 48px 标题栏：品牌 + 采集状态 + 原生窗口控制。 */
export function TitleBar() {
  const { status } = useApp();
  const paused = status?.paused ?? false;

  return (
    <div className="title-bar">
      <div className="title-brand">
        <span className="title-logo">
          <Keyboard size={14} strokeWidth={2.2} />
        </span>
        <span className="titles">键鼠监控</span>
      </div>

      <span className={`status-pill ${paused ? 'paused' : ''}`}>
        <span className="dot" />
        {paused ? '已暂停采集' : '采集中'}
      </span>

      {status?.elevated && (
        <span className="admin-badge" title="已以管理员权限运行，可覆盖提权应用">
          管理员
        </span>
      )}

      <div className="title-spacer" />

      <div className="title-window-controls">
        <button className="title-window-control-btn" title="最小化" onClick={() => win.minimize()}>
          <Minus size={14} />
        </button>
        <button className="title-window-control-btn" title="最大化 / 还原" onClick={() => win.toggleMaximize()}>
          <Square size={11} />
        </button>
        <button className="title-window-control-btn is-close" title="关闭到托盘" onClick={() => win.close()}>
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
