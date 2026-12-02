import {
  AppWindow,
  FileText,
  History,
  Keyboard,
  LayoutDashboard,
  Pause,
  Play,
  Settings,
  TrendingUp,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { invoke } from '../api/bridge';
import { useApp } from '../context';

export interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: '仪表盘', icon: LayoutDashboard },
  { key: 'trends', label: '趋势分析', icon: TrendingUp },
  { key: 'heatmap', label: '键盘热力图', icon: Keyboard },
  { key: 'apps', label: '应用明细', icon: AppWindow },
  { key: 'sessions', label: '会话记录', icon: History },
  { key: 'reports', label: '分析报告', icon: FileText },
  { key: 'settings', label: '设置', icon: Settings },
];

/** WeFlow 风格侧边栏：分组导航 + 隐私提示 + 暂停采集。 */
export function Sidebar() {
  const { status, route, navigate, refreshStatus, toast } = useApp();
  const paused = status?.paused ?? false;

  const toggleCapture = async () => {
    try {
      await invoke('app.toggleCapture');
      await refreshStatus();
      toast(paused ? '已恢复采集' : '已暂停采集', 'ok');
    } catch (e) {
      toast(`操作失败：${(e as Error).message}`, 'error');
    }
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-section-label">工作台</div>
      <nav className="sidebar-nav">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              className={`nav-item ${route === item.key ? 'active' : ''}`}
              onClick={() => navigate(item.key)}
            >
              <Icon size={16} strokeWidth={1.9} />
              {item.label}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <div className="privacy-card">
          <div className="line-1">数据仅存本机</div>
          <div className="line-2">{status?.hotkeys?.panel ?? 'Ctrl+Shift+K'} 唤起面板</div>
        </div>
        <button className="btn btn-ghost" onClick={toggleCapture}>
          {paused ? <Play size={14} /> : <Pause size={14} />}
          {paused ? '恢复采集' : '暂停采集'}
        </button>
      </div>
    </aside>
  );
}
