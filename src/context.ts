import { createContext, useContext } from 'react';
import type { AppStatus } from './api/types';

/** 界面主题：浅色（默认）/ 暗色。 */
export type ThemeMode = 'light' | 'dark';

export interface AppContextValue {
  status: AppStatus | null;
  refreshStatus: () => Promise<void>;
  toast: (message: string, kind?: 'ok' | 'error' | 'info') => void;
  route: string;
  navigate: (route: string) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('AppContext 未初始化');
  return ctx;
}
