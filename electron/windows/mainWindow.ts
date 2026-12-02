import path from 'node:path';
import { BrowserWindow } from 'electron';

export function createMainWindow(
  theme: 'light' | 'dark',
  startupPage = 'dashboard',
): BrowserWindow {
  const background = theme === 'dark' ? '#151516' : '#f5f6f8';
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    frame: false,
    show: false,
    backgroundColor: background,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  window.setMenuBarVisibility(false);
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void window.loadURL(`${devUrl.replace(/\/+$/, '')}#/${startupPage}`);
  } else {
    void window.loadFile(path.join(__dirname, '../dist/index.html'), { hash: `/${startupPage}` });
  }

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      void import('electron').then(({ shell }) => shell.openExternal(url));
    }
    return { action: 'deny' };
  });

  return window;
}
