import path from 'node:path';
import { BrowserWindow, screen } from 'electron';
import type { AppConfig } from '../services/config';
import type { CollectorKeyEvent } from '../../shared/types';
import { getKeyName, isPlainCharKey } from '../services/keyNames';

export class OverlayManager {
  private keyWindow: BrowserWindow | null = null;
  private rippleWindow: BrowserWindow | null = null;
  private config: AppConfig;
  private editTimer: NodeJS.Timeout | null = null;

  constructor(config: AppConfig, private readonly devUrl: string | undefined) {
    this.config = config;
  }

  setConfig(config: AppConfig): void {
    this.config = config;
    this.ensureWindows();
    this.applyVisibility();
  }

  private load(window: BrowserWindow, page: string): void {
    const dev = this.devUrl;
    if (dev) {
      void window.loadURL(`${dev.replace(/\/+$/, '')}/${page}`);
    } else {
      void window.loadFile(path.join(__dirname, '../dist', page));
    }
  }

  ensureWindows(): void {
    if (this.config.overlayEnabled && !this.keyWindow) {
      const area = screen.getPrimaryDisplay().workArea;
      const width = 420;
      const height = 260;
      const left = Number.isFinite(this.config.overlayLeft)
        ? Math.round(this.config.overlayLeft)
        : Math.round(area.x + area.width - width - 24);
      const top = Number.isFinite(this.config.overlayTop)
        ? Math.round(this.config.overlayTop)
        : Math.round(area.y + area.height - height - 24);
      this.keyWindow = new BrowserWindow({
        x: left,
        y: top,
        width,
        height,
        frame: false,
        transparent: true,
        resizable: false,
        movable: true,
        minimizable: false,
        maximizable: false,
        closable: false,
        skipTaskbar: true,
        focusable: false,
        hasShadow: false,
        alwaysOnTop: true,
        show: false,
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
      });
      this.keyWindow.setAlwaysOnTop(true, 'screen-saver');
      this.keyWindow.setIgnoreMouseEvents(true, { forward: true });
      this.load(this.keyWindow, 'overlay-key.html');
      this.keyWindow.once('ready-to-show', () => this.keyWindow?.showInactive());
      this.keyWindow.on('moved', () => {
        if (!this.keyWindow) return;
        const [x, y] = this.keyWindow.getPosition();
        this.config.overlayLeft = x;
        this.config.overlayTop = y;
        this.onPositionChanged?.(x, y);
      });
      this.keyWindow.on('closed', () => {
        this.keyWindow = null;
      });
    }

    if (this.config.overlayShowClicks && !this.rippleWindow) {
      const bounds = this.virtualScreen();
      this.rippleWindow = new BrowserWindow({
        x: bounds.left,
        y: bounds.top,
        width: bounds.width,
        height: bounds.height,
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        closable: false,
        skipTaskbar: true,
        focusable: false,
        hasShadow: false,
        alwaysOnTop: true,
        show: false,
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
      });
      this.rippleWindow.setAlwaysOnTop(true, 'screen-saver');
      this.rippleWindow.setIgnoreMouseEvents(true, { forward: true });
      this.load(this.rippleWindow, 'overlay-ripple.html');
      this.rippleWindow.once('ready-to-show', () => this.rippleWindow?.showInactive());
      this.rippleWindow.on('closed', () => {
        this.rippleWindow = null;
      });
    }
  }

  onPositionChanged?: (x: number, y: number) => void;

  private applyVisibility(): void {
    if (!this.config.overlayEnabled) {
      this.keyWindow?.hide();
      this.rippleWindow?.hide();
      return;
    }
    this.keyWindow?.showInactive();
    if (this.config.overlayShowClicks) this.rippleWindow?.showInactive();
    else this.rippleWindow?.hide();
  }

  pushKey(ev: CollectorKeyEvent): void {
    if (!this.config.overlayEnabled || !this.keyWindow) return;
    if (this.config.overlayHidePlainKeys && isPlainCharKey(ev.vk)) return;
    this.keyWindow.webContents.send('kmm:event', {
      event: 'overlay-key',
      data: {
        vk: ev.vk,
        label: getKeyName(ev.vk),
        ts: ev.ts,
      },
    });
  }

  pushClick(button: string, x: number, y: number): void {
    if (!this.config.overlayEnabled || !this.config.overlayShowClicks || !this.rippleWindow) return;
    this.rippleWindow.webContents.send('kmm:event', {
      event: 'overlay-click',
      data: {
        button,
        x,
        y,
        screen: this.virtualScreen(),
      },
    });
  }

  editPosition(): void {
    this.ensureWindows();
    if (!this.keyWindow) throw new Error('悬浮窗未开启，请先启用并保存悬浮窗设置');
    this.keyWindow.setIgnoreMouseEvents(false);
    this.keyWindow.setFocusable(true);
    this.keyWindow.show();
    this.keyWindow.focus();
    this.keyWindow.webContents.send('kmm:event', { event: 'overlay-edit', data: { enabled: true } });
    if (this.editTimer) clearTimeout(this.editTimer);
    this.editTimer = setTimeout(() => this.finishEdit(), 12000);
  }

  private finishEdit(): void {
    if (!this.keyWindow) return;
    this.keyWindow.webContents.send('kmm:event', { event: 'overlay-edit', data: { enabled: false } });
    this.keyWindow.setIgnoreMouseEvents(true, { forward: true });
    this.keyWindow.setFocusable(false);
    if (this.editTimer) {
      clearTimeout(this.editTimer);
      this.editTimer = null;
    }
  }

  virtualScreen(): { left: number; top: number; width: number; height: number } {
    const displays = screen.getAllDisplays();
    if (displays.length === 0) {
      const area = screen.getPrimaryDisplay().bounds;
      return { left: area.x, top: area.y, width: area.width, height: area.height };
    }
    const left = Math.min(...displays.map((d) => d.bounds.x));
    const top = Math.min(...displays.map((d) => d.bounds.y));
    const right = Math.max(...displays.map((d) => d.bounds.x + d.bounds.width));
    const bottom = Math.max(...displays.map((d) => d.bounds.y + d.bounds.height));
    return { left, top, width: right - left, height: bottom - top };
  }

  dispose(): void {
    if (this.editTimer) clearTimeout(this.editTimer);
    this.keyWindow?.destroy();
    this.rippleWindow?.destroy();
    this.keyWindow = null;
    this.rippleWindow = null;
  }
}
