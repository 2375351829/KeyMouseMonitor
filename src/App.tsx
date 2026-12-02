import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from './api/bridge';
import { on } from './api/bridge';
import type { AppStatus } from './api/types';
import { AppContext } from './context';
import type { ThemeMode } from './context';
import { TitleBar } from './components/TitleBar';
import { Sidebar, NAV_ITEMS } from './components/Sidebar';
import { ToastStack } from './components/Toast';
import type { ToastItem } from './components/Toast';
import { DashboardPage } from './pages/Dashboard';
import { TrendsPage } from './pages/Trends';
import { HeatmapPage } from './pages/Heatmap';
import { AppsPage } from './pages/Apps';
import { SessionsPage } from './pages/Sessions';
import { ReportsPage } from './pages/Reports';
import { SettingsPage } from './pages/Settings';
import './styles/main.scss';
import './styles/layout.scss';
import './styles/pages.scss';
import './styles/report.scss';

const ROUTES = NAV_ITEMS.map((i) => i.key);

/** 首次渲染前的主题：优先本地缓存（与 index.html 的 theme-boot 一致），否则浅色。 */
function readInitialTheme(): ThemeMode {
  return localStorage.getItem('kmm-theme') === 'dark' ? 'dark' : 'light';
}

function readRoute(): string {
  const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return ROUTES.includes(hash) ? hash : 'dashboard';
}

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);
  const themeSynced = useRef(false);

  // 主题落地：根节点 data-mode 决定 CSS 变量组，本地缓存供下次启动秒开
  useEffect(() => {
    document.documentElement.dataset.mode = theme;
    localStorage.setItem('kmm-theme', theme);
  }, [theme]);

  // 首次拿到后端状态时校正主题（配置里保存的是上次选择）
  useEffect(() => {
    if (themeSynced.current) return;
    const saved = status?.theme;
    if (saved !== 'light' && saved !== 'dark') return;
    themeSynced.current = true;
    setThemeState(saved);
  }, [status?.theme]);

  const setTheme = (next: ThemeMode) => {
    themeSynced.current = true;
    setThemeState(next);
    invoke('settings.theme.save', { theme: next }).catch(() => {
      /* 持久化失败时界面仍按所选主题显示 */
    });
  };

  const toast = (message: string, kind: 'ok' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3200);
  };

  const refreshStatus = async () => {
    try {
      setStatus(await invoke<AppStatus>('app.status'));
    } catch {
      /* 宿主未就绪时静默重试 */
    }
  };

  const navigate = (key: string) => {
    if (!ROUTES.includes(key)) return;
    window.location.hash = `#/${key}`;
    setRoute(key);
  };

  useEffect(() => {
    void refreshStatus();
    const timer = window.setInterval(() => void refreshStatus(), 5000);
    const offStatus = on('status', () => void refreshStatus());
    const onHash = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    return () => {
      window.clearInterval(timer);
      offStatus();
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  const ctx = useMemo(
    () => ({ status, refreshStatus, toast, route, navigate, theme, setTheme }),
    [status, route, theme],
  );

  const page = (() => {
    switch (route) {
      case 'trends':
        return <TrendsPage />;
      case 'heatmap':
        return <HeatmapPage />;
      case 'apps':
        return <AppsPage />;
      case 'sessions':
        return <SessionsPage />;
      case 'reports':
        return <ReportsPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage />;
    }
  })();

  return (
    <AppContext.Provider value={ctx}>
      <div className="app-container">
        <div className="app-ambient" />
        <TitleBar />
        <div className="main-layout">
          <Sidebar />
          <main className="content">{page}</main>
        </div>
        <ToastStack items={toasts} />
      </div>
    </AppContext.Provider>
  );
}
