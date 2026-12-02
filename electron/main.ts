import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  safeStorage,
  Tray,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { ApiRouter } from './ipc/router';
import { Aggregator } from './services/aggregator';
import { AppConfig, HotkeyAction, STARTUP_PAGES, activeMacros, activeMappings, defaultHotkeys, loadConfig, saveConfig as writeConfig } from './services/config';
import { DatabaseService } from './services/db';
import { buildMarkdownReport, analyzePeriod, buildSanitizedSummary } from './services/report';
import { addDays, dayRangeBucket, dayRangeUnix, localDateStr, nowUnix } from './services/time';
import { getKeyName } from './services/keyNames';
import { isValidLayoutId, registerCustomLayouts } from './services/keyboardLayouts';
import { loadCustomLayouts } from './services/customLayouts';
import { restorePrtsc, suspendPrtsc } from './services/systemKeys';
import { createMainWindow } from './windows/mainWindow';
import { OverlayManager } from './windows/overlays';
import type { CollectorToMain, KeyboardDeviceInfo, MacroStep } from '../shared/types';

const APP_ID = 'com.keymousemonitor.app';
const VERSION = '3.0.0';
const isDev = !!(process as any).defaultApp || !app.isPackaged;

function log(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  try {
    fs.appendFileSync(path.join(dataDir, 'logs', 'main.log'), `${line}\n`, 'utf8');
  } catch {
    /* ignore */
  }
}

function resolveDataDir(): string {
  if (process.env.KMM_DATA_DIR) return path.resolve(process.env.KMM_DATA_DIR);
  if (isDev) return path.resolve(__dirname, '..', 'data');
  const portable = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portable) return path.join(portable, 'data');
  return path.join(path.dirname(process.execPath), 'data');
}

const dataDir = resolveDataDir();
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
const configPath = path.join(dataDir, 'config.json');
const consentPath = path.join(dataDir, '.consent');

function preparePortablePaths(): void {
  const userData = path.join(dataDir, 'electron');
  fs.mkdirSync(userData, { recursive: true });
  for (const [name, dir] of [
    ['userData', userData],
    ['sessionData', path.join(userData, 'session')],
    ['logs', path.join(dataDir, 'logs')],
    ['crashDumps', path.join(dataDir, 'crash')],
  ] as const) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      app.setPath(name, dir);
    } catch (err) {
      console.error(`[main] setPath ${name} failed`, err);
    }
  }
}

function detectElevated(): boolean {
  try {
    const output = execFileSync('whoami', ['/groups'], { encoding: 'utf8', windowsHide: true });
    return output.includes('S-1-16-12288') || output.includes('S-1-16-16384');
  } catch {
    return false;
  }
}

function detectSecuritySoftware(): string[] {
  try {
    const output = execFileSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
    const found: string[] = [];
    if (/HipsTray\.exe|HipsMain\.exe/i.test(output)) found.push('火绒安全软件');
    if (/360Tray\.exe|360Safe\.exe|ZhuDongFangYu\.exe/i.test(output)) found.push('360 安全卫士');
    if (/QQPCTray\.exe|QQPCMgr\.exe/i.test(output)) found.push('腾讯电脑管家');
    return found;
  } catch {
    return [];
  }
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
}

let config: AppConfig;
let db: DatabaseService;
let aggregator: Aggregator;
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let overlays: OverlayManager | null = null;
let collector: Worker | null = null;
let router: ApiRouter;
let paused = false;
let isQuitting = false;
let isElevated = false;
let securityProducts: string[] = [];
let startupPage = 'dashboard';
let keyboardDevices: KeyboardDeviceInfo[] = [];

function collectorConfig() {
  return {
    type: 'config' as const,
    idleThresholdSec: config.idleThresholdSec,
    allowInjectedMapping: process.argv.includes('--map-test'),
  };
}

function saveConfig(): void {
  writeConfig(configPath, config);
  aggregator?.setConfig(config);
  overlays?.setConfig(config);
  collector?.postMessage(collectorConfig());
  collector?.postMessage({ type: 'mapping', mappings: activeMappings(config), macros: activeMacros(config) });
}

function reloadConfig(): void {
  aggregator?.setConfig(config);
  overlays?.setConfig(config);
  collector?.postMessage(collectorConfig());
  collector?.postMessage({ type: 'mapping', mappings: activeMappings(config), macros: activeMacros(config) });
}

function broadcast(event: string, data: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('kmm:event', { event, data });
  }
}

function showMain(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function hideToTray(): void {
  mainWindow?.hide();
}

function toggleCapture(): boolean {
  paused = !paused;
  config.captureEnabled = !paused;
  saveConfig();
  updateTray();
  broadcast('status', { paused });
  return paused;
}

function toggleMaximize(): boolean {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
}

function setTheme(theme: 'light' | 'dark'): void {
  mainWindow?.setBackgroundColor(theme === 'dark' ? '#151516' : '#f5f6f8');
}

function executablePath(): string {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

function getAutoStart(): boolean {
  try {
    return app.getLoginItemSettings({ path: executablePath() }).openAtLogin;
  } catch {
    return false;
  }
}

function setAutoStart(enabled: boolean): void {
  try {
    app.setLoginItemSettings({ openAtLogin: enabled, path: executablePath(), args: [] });
  } catch (err) {
    console.error('[main] setLoginItemSettings failed', err);
  }
}

function setAiKey(plain: string): void {
  if (!plain) {
    config.aiApiKeyCipher = '';
    return;
  }
  try {
    if (safeStorage.isEncryptionAvailable()) {
      config.aiApiKeyCipher = `safe:${safeStorage.encryptString(plain).toString('base64')}`;
    } else {
      config.aiApiKeyCipher = `plain:${Buffer.from(plain, 'utf8').toString('base64')}`;
    }
  } catch {
    config.aiApiKeyCipher = '';
  }
}

function getAiKey(): string {
  const cipher = config.aiApiKeyCipher || '';
  try {
    if (cipher.startsWith('safe:')) {
      return safeStorage.decryptString(Buffer.from(cipher.slice(5), 'base64'));
    }
    if (cipher.startsWith('plain:')) {
      return Buffer.from(cipher.slice(6), 'base64').toString('utf8');
    }
  } catch {
    return '';
  }
  return '';
}

function iconPath(pausedIcon = false): string {
  const file = pausedIcon ? 'app-paused.ico' : 'app.ico';
  return isDev
    ? path.join(process.cwd(), 'resources', file)
    : path.join(process.resourcesPath, 'resources', file);
}

function createTray(): void {
  const image = nativeImage.createFromPath(iconPath(paused));
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
  tray.setToolTip('键鼠监控');
  updateTray();
  tray.on('click', () => showMain());
  tray.on('double-click', () => showMain());
}

function updateTray(): void {
  if (!tray) return;
  try {
    tray.setImage(nativeImage.createFromPath(iconPath(paused)));
  } catch {
    /* ignore */
  }
  const menu = Menu.buildFromTemplate([
    { label: '打开面板', click: () => showMain() },
    { type: 'separator' },
    { label: paused ? '恢复采集' : '暂停采集', click: () => toggleCapture() },
    {
      label: '显示按键气泡',
      type: 'checkbox',
      checked: config.overlayEnabled,
      click: (item) => {
        config.overlayEnabled = item.checked;
        saveConfig();
        overlays?.setConfig(config);
      },
    },
    {
      label: '显示点击波纹',
      type: 'checkbox',
      checked: config.overlayShowClicks,
      click: (item) => {
        config.overlayShowClicks = item.checked;
        saveConfig();
        overlays?.setConfig(config);
      },
    },
    { type: 'separator' },
    { label: '生成今日报告', click: () => void generateReportAndNotify() },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function accelerator(hotkey: AppConfig['hotkeyTogglePanel']): string {
  const parts: string[] = [];
  if (hotkey.ctrl) parts.push('Control');
  if (hotkey.alt) parts.push('Alt');
  if (hotkey.shift) parts.push('Shift');
  if (hotkey.win) parts.push('Super');
  const vk = hotkey.keyCode;
  if (vk >= 0x70 && vk <= 0x87) parts.push(`F${vk - 0x6f}`);
  else if (vk >= 0x41 && vk <= 0x5a) parts.push(String.fromCharCode(vk));
  else if (vk >= 0x30 && vk <= 0x39) parts.push(String.fromCharCode(vk));
  else parts.push(getKeyName(vk).replace(/[^A-Za-z0-9]/g, ''));
  return parts.join('+');
}

function registerHotkeys(): string[] {
  globalShortcut.unregisterAll();
  const failed: string[] = [];
  const bindings: Array<[string, AppConfig['hotkeyTogglePanel'], () => void]> = [
    ['打开面板', config.hotkeyTogglePanel, () => showMain()],
    ['切换采集', config.hotkeyToggleCapture, () => toggleCapture()],
    ['生成报告', config.hotkeyGenerateReport, () => void generateReportAndNotify()],
  ];
  for (const [name, hotkey, action] of bindings) {
    try {
      const acc = accelerator(hotkey);
      if (!acc) {
        failed.push(name);
        continue;
      }
      if (!globalShortcut.register(acc, action)) {
        console.warn(`[main] 热键注册失败：${name} ${acc}`);
        failed.push(name);
      }
    } catch (err) {
      console.warn('[main] 热键注册异常', err);
      failed.push(name);
    }
  }
  return failed;
}

/** 应用一组新热键；任一注册失败时回滚到旧值并重新注册。 */
function applyHotkeys(next: { panel: HotkeyAction; capture: HotkeyAction; report: HotkeyAction }): {
  ok: boolean;
  failed: string[];
} {
  const prev = {
    panel: { ...config.hotkeyTogglePanel },
    capture: { ...config.hotkeyToggleCapture },
    report: { ...config.hotkeyGenerateReport },
  };
  config.hotkeyTogglePanel = { ...next.panel };
  config.hotkeyToggleCapture = { ...next.capture };
  config.hotkeyGenerateReport = { ...next.report };
  saveConfig();
  const failed = registerHotkeys();
  if (failed.length === 0) return { ok: true, failed };
  config.hotkeyTogglePanel = prev.panel;
  config.hotkeyToggleCapture = prev.capture;
  config.hotkeyGenerateReport = prev.report;
  saveConfig();
  registerHotkeys();
  return { ok: false, failed };
}

function resetHotkeys(): { ok: boolean; failed: string[] } {
  const defaults = defaultHotkeys();
  return applyHotkeys({ panel: defaults.panel, capture: defaults.capture, report: defaults.report });
}

/** 切换默认启动页并持久化。 */
function setStartupPage(page: string): void {
  const value = (page || '').toLowerCase();
  if (!(STARTUP_PAGES as readonly string[]).includes(value)) return;
  config.startupPage = value;
  startupPage = value;
  saveConfig();
}

function insertSession(type: 'lock' | 'unlock' | 'boot' | 'shutdown' | 'sleep' | 'resume'): void {
  try {
    db.insertSessionEvent(type, nowUnix());
  } catch (err) {
    console.error('[main] session insert failed', err);
  }
}

function recordBootOnce(): void {
  try {
    const bootTs = nowUnix() - Math.floor(os.uptime());
    const [from, to] = dayRangeUnix(new Date(bootTs * 1000));
    const events = db.querySessionEvents(from, to).filter((e) => e.type === 'boot');
    if (events.some((e) => Math.abs(e.ts - bootTs) < 60)) return;
    db.insertSessionEvent('boot', bootTs);
  } catch (err) {
    console.error('[main] boot record failed', err);
  }
}

function setupSessions(): void {
  powerMonitor.on('lock-screen', () => insertSession('lock'));
  powerMonitor.on('unlock-screen', () => insertSession('unlock'));
  powerMonitor.on('suspend', () => insertSession('sleep'));
  powerMonitor.on('resume', () => insertSession('resume'));
}

function startCollector(): void {
  if (process.argv.includes('--no-capture')) return;
  const workerPath = path.join(__dirname, 'win32Collector.js');
  log(`collector starting path=${workerPath} exists=${fs.existsSync(workerPath)}`);
  try {
    collector = new Worker(workerPath);
  } catch (err) {
    log(`collector spawn failed: ${String(err)}`);
    return;
  }
  collector.on('message', (message: CollectorToMain) => {
    if (message.type === 'events') {
      if (paused) return;
      for (const event of message.events) {
        try {
          aggregator.handleEvent(event);
        } catch (err) {
          console.error('[main] handle event failed', err);
        }
      }
    } else if (message.type === 'keydown') {
      if (paused) return;
      // 实时推送：不经落库队列，键帽点亮延迟降到毫秒级
      broadcast('live.key', {
        vk: message.vk,
        deviceId: message.deviceId,
        ms: message.ms,
        modVks: message.modVks,
      });
      overlays?.pushKey({
        kind: 'key',
        vk: message.vk,
        scanCode: 0,
        ts: Math.floor(message.ms / 1000),
        deviceId: message.deviceId,
      });
    } else if (message.type === 'keyup') {
      if (paused) return;
      broadcast('live.keyUp', { vk: message.vk, deviceId: message.deviceId, ms: message.ms });
    } else if (message.type === 'capture-key') {
      // 录入拦截模式：按键已被 worker 吞掉，仅回传给界面
      broadcast('capture.key', { vk: message.vk, shifted: message.shifted, ms: message.ms });
    } else if (message.type === 'devices') {
      keyboardDevices = message.devices;
      broadcast('keyboards', { devices: keyboardDevices });
    } else if (message.type === 'status') {
      log(`collector ${message.ok ? 'OK' : 'FAIL'} ${message.message}`);
    } else if (message.type === 'ready') {
      const mapping = activeMappings(config);
      const macros = activeMacros(config);
      log(`collector ready, mappings=${Object.keys(mapping).length} macros=${Object.keys(macros).length}`);
      collector?.postMessage(collectorConfig());
      collector?.postMessage({ type: 'mapping', mappings: mapping, macros });
    }
  });
  collector.on('error', (err) => log(`collector error: ${err?.stack || String(err)}`));
  collector.on('exit', (code) => log(`collector exited ${code}`));
}

function stopCollector(): void {
  if (!collector) return;
  try {
    collector.postMessage({ type: 'stop' });
  } catch {
    /* ignore */
  }
  const worker = collector;
  collector = null;
  setTimeout(() => {
    void worker.terminate();
  }, 800);
}

async function generateReportAndNotify(): Promise<void> {
  try {
    const today = new Date();
    const from = today;
    const to = addDays(today, 1);
    const label = localDateStr(today);
    const result = analyzePeriod(db, label, from, to);
    const markdown = buildMarkdownReport(result, '日报');
    db.saveReport(label, 'day', markdown);
    const dir = path.join(dataDir, 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `报告-${label}-${Date.now()}.md`);
    fs.writeFileSync(file, markdown, 'utf8');
    if (Notification.isSupported()) {
      new Notification({ title: '键鼠监控', body: `今日报告已生成：${file}` }).show();
    }
  } catch (err) {
    console.error('[main] generate report failed', err);
  }
}

function showConsent(force = false): boolean {
  if (!force && fs.existsSync(consentPath)) return true;
  const result = dialog.showMessageBoxSync({
    type: 'info',
    title: '采集说明',
    message: '键鼠监控需要采集以下本机数据',
    detail:
      '· 按键次数（仅虚拟键码计数，不记录任何输入内容）\n· 鼠标点击、滚轮与移动距离\n· 前台应用与窗口标题（可开启脱敏）\n· 锁屏、睡眠、开关机时间\n\n所有数据仅保存在应用同级 data 目录，不上传网络。AI 功能默认关闭。',
    buttons: ['同意并开始', '退出'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result !== 0) return false;
  fs.writeFileSync(consentPath, new Date().toISOString(), 'utf8');
  return true;
}

function showSecurityGuide(): boolean {
  securityProducts = detectSecuritySoftware();
  if (securityProducts.length === 0 || config.securityGuideConfirmed) return true;
  const result = dialog.showMessageBoxSync({
    type: 'warning',
    title: '安全软件放行提示',
    message: `检测到 ${securityProducts.join('、')}`,
    detail:
      '全局键鼠监听可能被安全软件拦截。请将本程序所在文件夹加入信任区，再继续使用。\n\n若未加入信任区，采集进程可能在真实输入后被静默结束。',
    buttons: ['已加入信任区', '稍后再说', '退出'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (result === 2) return false;
  if (result === 0) {
    config.securityGuideConfirmed = true;
    saveConfig();
  }
  return true;
}

function restartElevated(): Promise<void> {
  return new Promise((resolve) => {
    try {
      const exe = executablePath();
      const escaped = exe.replace(/'/g, "''");
      const command = `Start-Process -FilePath '${escaped}' -ArgumentList '--elevated' -Verb RunAs`;
      const child = spawn('powershell.exe', ['-NoProfile', '-Command', command], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
      setTimeout(() => {
        isQuitting = true;
        app.quit();
        resolve();
      }, 800);
    } catch (err) {
      console.error('[main] restart elevated failed', err);
      resolve();
    }
  });
}

function createRouter(): ApiRouter {
  return new ApiRouter({
    db,
    aggregator,
    getConfig: () => config,
    saveConfig,
    reloadConfig,
    syncOverlays: () => overlays?.setConfig(config),
    editOverlayPosition: () => overlays?.editPosition(),
    dataDir,
    version: VERSION,
    startupPage,
    isElevated: () => isElevated,
    isPaused: () => paused,
    toggleCapture,
    minimize: () => mainWindow?.minimize(),
    toggleMaximize,
    hideToTray,
    setTheme,
    showFirstRun: () => showConsent(true),
    openLicenses: () => undefined,
    restartElevated,
    setAutoStart,
    getAutoStart,
    getAiKey,
    setAiKey,
    getDevices: () => keyboardDevices,
    sendMacroTest: (steps: MacroStep[]) => collector?.postMessage({ type: 'macro-test', steps }),
    applyHotkeys,
    resetHotkeys,
    setStartupPage,
    setCaptureMode: (enabled: boolean) => {
      if (!collector) return false;
      try {
        collector.postMessage({ type: 'capture-mode', enabled });
        return true;
      } catch {
        return false;
      }
    },
    suspendPrtsc,
    restorePrtsc,
    getVirtualScreen: () =>
      overlays?.virtualScreen() ?? { left: 0, top: 0, width: 1920, height: 1080 },
  });
}

function bootstrap(): void {
  app.setAppUserModelId(APP_ID);
  preparePortablePaths();
  config = loadConfig(configPath);
  registerCustomLayouts(loadCustomLayouts(dataDir));
  // 清理指向已删除布局的孤儿引用，避免设置页下拉出现空白
  let layoutRefsChanged = false;
  if (config.keyboardLayoutId !== 'auto' && !isValidLayoutId(config.keyboardLayoutId)) {
    config.keyboardLayoutId = 'auto';
    layoutRefsChanged = true;
  }
  const validBindings = config.keyboardBindings.filter((item) => isValidLayoutId(item.layoutId));
  if (validBindings.length !== config.keyboardBindings.length) {
    config.keyboardBindings = validBindings;
    layoutRefsChanged = true;
  }
  if (layoutRefsChanged) writeConfig(configPath, config);
  paused = !config.captureEnabled;
  const isPage = (value: string): boolean => (STARTUP_PAGES as readonly string[]).includes(value);
  const argPage = (process.argv.find((arg) => arg.startsWith('--page='))?.slice('--page='.length) || '').toLowerCase();
  const configPage = (config.startupPage || '').toLowerCase();
  startupPage = isPage(argPage) ? argPage : isPage(configPage) ? configPage : 'dashboard';
  isElevated = detectElevated();

  if (!showConsent()) {
    isQuitting = true;
    app.quit();
    return;
  }
  db = new DatabaseService(dataDir);
  try {
    db.dedupeSessionEvents();
  } catch (err) {
    console.error('[main] dedupe sessions failed', err);
  }
  aggregator = new Aggregator(db, config, {
    onClick: (ev) => overlays?.pushClick(ev.button, ev.x, ev.y),
  });
  overlays = new OverlayManager(config, process.env.VITE_DEV_SERVER_URL);
  overlays.onPositionChanged = (x, y) => {
    config.overlayLeft = x;
    config.overlayTop = y;
    saveConfig();
  };
  aggregator.virtualScreenProvider = () => overlays?.virtualScreen() ?? { left: 0, top: 0, width: 1920, height: 1080 };

  if (!showSecurityGuide()) {
    isQuitting = true;
    app.quit();
    return;
  }

  mainWindow = createMainWindow(config.theme, startupPage);
  log('main window created');
  mainWindow.webContents.on('did-finish-load', () => log('main did-finish-load'));
  mainWindow.webContents.on('did-fail-load', (_event, code, desc, url) =>
    log(`main did-fail-load ${code} ${desc} ${url}`),
  );
  mainWindow.webContents.on('render-process-gone', (_event, details) =>
    log(`main render-process-gone ${JSON.stringify(details)}`),
  );
  mainWindow.webContents.on('console-message', (_event, level, message) =>
    log(`renderer console[${level}] ${message}`),
  );
  mainWindow.once('ready-to-show', () => {
    log('main ready-to-show');
    if (!process.argv.includes('--silent')) mainWindow?.show();
  });
  setTimeout(() => {
    if (mainWindow && !mainWindow.isVisible() && !process.argv.includes('--silent')) {
      log('main fallback show');
      mainWindow.show();
    }
  }, 1500);
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow?.hide();
  });
  mainWindow.on('maximize', () => broadcast('window.maximized', { value: true }));
  mainWindow.on('unmaximize', () => broadcast('window.maximized', { value: false }));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  createTray();
  registerHotkeys();
  setupSessions();
  recordBootOnce();
  overlays.ensureWindows();
  startCollector();

  router = createRouter();
  ipcMain.handle('kmm:invoke', async (_event, method: string, payload: unknown) => {
    try {
      return await router.handle(method, payload);
    } catch (err: any) {
      throw new Error(err?.message || String(err));
    }
  });

  console.log(`[main] started, dataDir=${dataDir}, elevated=${isElevated}, paused=${paused}`);
  log(`started dataDir=${dataDir} elevated=${isElevated} paused=${paused}`);
}

if (hasLock) {
  app.on('second-instance', () => showMain());
  app.whenReady().then(bootstrap).catch((err) => {
    console.error('[main] bootstrap failed', err);
    dialog.showErrorBox('启动失败', String(err?.stack || err));
    app.quit();
  });

  app.on('activate', () => showMain());
  app.on('window-all-closed', () => {
    /* 托盘常驻，不退出 */
  });
  app.on('before-quit', () => {
    isQuitting = true;
    // 若录入期间临时关闭过 PrtSc 截图开关，退出前恢复系统原状态
    void restorePrtsc().catch(() => undefined);
    try {
      if (db) insertSession('shutdown');
    } catch {
      /* ignore */
    }
    try {
      aggregator?.dispose();
    } catch {
      /* ignore */
    }
    try {
      db?.close();
    } catch {
      /* ignore */
    }
    stopCollector();
    globalShortcut.unregisterAll();
    overlays?.dispose();
  });
}

export {};
