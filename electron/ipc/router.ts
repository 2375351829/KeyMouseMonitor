import fs from 'node:fs';
import path from 'node:path';
import { shell } from 'electron';
import type { AppConfig, HotkeyAction, MacroStep } from '../services/config';
import { STARTUP_PAGES, activeMacros, activeMappings, hotkeyText, sanitizeMacro } from '../services/config';
import { Aggregator } from '../services/aggregator';
import { DatabaseService } from '../services/db';
import { getKeyName, modifierText } from '../services/keyNames';
import {
  DEFAULT_LAYOUT_ID,
  getKeyboardLayout,
  guessLayoutId,
  isCustomLayoutId,
  isValidLayoutId,
  layoutMetas,
  removeCustomLayout,
  upsertCustomLayout,
} from '../services/keyboardLayouts';
import { deleteCustomLayout, sanitizeLayoutInput, saveCustomLayout } from '../services/customLayouts';
import { buildMarkdownReport, buildSanitizedSummary, analyzePeriod } from '../services/report';
import { exportData } from '../services/export';
import { tryAnalyze } from '../services/ai';
import {
  addDays,
  dayRangeBucket,
  dayRangeUnix,
  formatDuration,
  localDateStr,
  rangeOfDays,
} from '../services/time';
import type { KeyboardDeviceInfo } from '../../shared/types';

export interface RouterContext {
  db: DatabaseService;
  aggregator: Aggregator;
  getConfig(): AppConfig;
  saveConfig(): void;
  reloadConfig(): void;
  syncOverlays(): void;
  editOverlayPosition(): void;
  dataDir: string;
  version: string;
  startupPage: string;
  /** 应用一组新全局热键；任一失败会回滚。 */
  applyHotkeys(next: { panel: HotkeyAction; capture: HotkeyAction; report: HotkeyAction }): {
    ok: boolean;
    failed: string[];
  };
  /** 恢复默认全局热键。 */
  resetHotkeys(): { ok: boolean; failed: string[] };
  /** 保存默认启动页。 */
  setStartupPage(page: string): void;
  isElevated(): boolean;
  isPaused(): boolean;
  toggleCapture(): boolean;
  minimize(): void;
  toggleMaximize(): boolean;
  hideToTray(): void;
  setTheme(theme: 'light' | 'dark'): void;
  showFirstRun(): void;
  openLicenses(): void;
  restartElevated(): Promise<void>;
  setAutoStart(enabled: boolean): void;
  getAutoStart(): boolean;
  getAiKey(): string;
  setAiKey(key: string): void;
  getDevices(): KeyboardDeviceInfo[];
  sendMacroTest(steps: MacroStep[]): void;
  /** 切换录入拦截模式（吞键），返回是否成功下发给采集线程 */
  setCaptureMode(enabled: boolean): boolean;
  /** 临时关闭 Windows PrtSc 截图开关（记录原值） */
  suspendPrtsc(): Promise<{ ok: boolean; changed: boolean; previous: string | null }>;
  /** 恢复 PrtSc 截图开关到录入前状态 */
  restorePrtsc(): Promise<{ ok: boolean; restored: boolean }>;
  getVirtualScreen(): { left: number; top: number; width: number; height: number };
}

function str(payload: any, name: string): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const value = payload[name];
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : String(value);
}

function int(payload: any, name: string, fallback = 0): number {
  if (!payload || typeof payload !== 'object') return fallback;
  const value = Number(payload[name]);
  return Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function bool(payload: any, name: string): boolean {
  return !!(payload && typeof payload === 'object' && payload[name]);
}

function intArray(payload: any, name: string): number[] {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload[name])) return [];
  return payload[name].map(Number).filter((n: number) => Number.isFinite(n));
}

function modText(mask: number): string {
  return modifierText(mask);
}

export class ApiRouter {
  constructor(private readonly ctx: RouterContext) {}

  async handle(method: string, payload: any): Promise<unknown> {
    switch (method) {
      case 'app.status':
        return this.status();
      case 'app.toggleCapture':
        return { paused: this.ctx.toggleCapture() };
      case 'win.minimize':
        this.ctx.minimize();
        return null;
      case 'win.toggleMaximize':
        return this.ctx.toggleMaximize();
      case 'win.close':
        this.ctx.hideToTray();
        return null;

      case 'meta.keyboards':
        return this.keyboards();
      case 'meta.keyboardLayout':
        return this.resolveLayout(payload);

      case 'dashboard.snapshot':
        return this.dashboard();
      case 'dashboard.live':
        return this.dashboardLive();
      case 'live.keyPulses':
        return this.ctx.aggregator.pulsesSince(int(payload, 'since', 0));
      case 'capture.mode':
        // 录入拦截：开启后 worker 吞掉所有真实按键并回传 capture.key，避免触发系统功能
        return { ok: this.ctx.setCaptureMode(bool(payload, 'enabled')) };
      case 'system.prtsc.suspend':
        return await this.ctx.suspendPrtsc();
      case 'system.prtsc.restore':
        return await this.ctx.restorePrtsc();

      case 'trends.snapshot':
        return this.trends(int(payload, 'range', 7));
      case 'heatmap.snapshot':
        return this.heatmap(int(payload, 'days', 7), str(payload, 'app'), str(payload, 'deviceId'));
      case 'apps.list':
        return this.appsList(int(payload, 'range', 7));
      case 'apps.detail':
        return this.appsDetail(str(payload, 'exe') || '', int(payload, 'range', 7));
      case 'sessions.snapshot':
        return this.sessions();

      case 'reports.list':
        return this.reportsList();
      case 'reports.generate':
        return this.reportsGenerate(str(payload, 'period') || 'day');
      case 'reports.ai':
        return await this.reportsAi(payload);
      case 'reports.export':
        return this.reportsExport(payload);

      case 'settings.get':
        return this.settingsGet();
      case 'settings.basic.save':
        return this.settingsBasicSave(payload);
      case 'settings.overlay.save':
        return this.settingsOverlaySave(payload);
      case 'settings.overlay.editPosition':
        this.ctx.editOverlayPosition();
        return { ok: true };
      case 'settings.excludes.add':
        return this.excludeAdd(str(payload, 'name'));
      case 'settings.excludes.remove':
        return this.excludeRemove(str(payload, 'name'));
      case 'settings.profile.select':
        return this.profileSelect(str(payload, 'name'));
      case 'settings.profile.create':
        return this.profileCreate();
      case 'settings.profile.delete':
        return this.profileDelete(str(payload, 'name'));
      case 'settings.mapping.add':
        return this.mappingAdd(int(payload, 'from'), intArray(payload, 'to'));
      case 'settings.mapping.remove':
        return this.mappingRemove(int(payload, 'fromKey'));
      case 'settings.macro.add':
        return this.macroAdd(int(payload, 'from'), payload);
      case 'settings.macro.remove':
        return this.macroRemove(int(payload, 'fromKey'));
      case 'settings.macro.test':
        return this.macroTest(payload);
      case 'settings.keyboard.save':
        return this.keyboardSave(payload);
      case 'keyboard.layout.save':
        return this.layoutSave(payload);
      case 'keyboard.layout.delete':
        return this.layoutDelete(payload);
      case 'settings.autostart':
        return this.autoStartSet(bool(payload, 'enabled'));
      case 'settings.cleanup':
        return this.cleanupNow();
      case 'settings.ai.save':
        return this.settingsAiSave(payload);
      case 'settings.hotkeys.save':
        return this.hotkeysSave(payload);
      case 'settings.hotkeys.reset':
        return this.hotkeysReset();
      case 'settings.startup.save':
        return this.startupSave(payload);
      case 'settings.export':
        return this.settingsExport(payload);
      case 'settings.wipe':
        this.ctx.db.wipeAllData();
        return { dbSizeMb: this.ctx.db.getDbSizeMb() };
      case 'settings.elevate':
        await this.ctx.restartElevated();
        return { ok: true };
      case 'settings.consent':
        this.ctx.showFirstRun();
        return null;
      case 'settings.openDataDir':
        await shell.openPath(this.ctx.dataDir);
        return null;
      case 'settings.openLicenses': {
        const packed = path.join(process.resourcesPath, 'resources', 'THIRD-PARTY-NOTICES.md');
        const dev = path.join(process.cwd(), 'resources', 'THIRD-PARTY-NOTICES.md');
        await shell.openPath(fs.existsSync(packed) ? packed : dev);
        return null;
      }
      case 'settings.theme.save':
        return this.themeSave(payload);

      default:
        throw new Error(`未知接口：${method}`);
    }
  }

  private keyboards() {
    const cfg = this.ctx.getConfig();
    const connected = this.ctx.getDevices();
    const byId = new Map(connected.map((device) => [device.id, device] as const));
    for (const binding of cfg.keyboardBindings) {
      if (!byId.has(binding.deviceId)) {
        byId.set(binding.deviceId, {
          id: binding.deviceId,
          name: binding.deviceName || '已断开的键盘',
          vendor: '',
          product: '',
          vid: '',
          pid: '',
          isLaptop: false,
          keyCount: 0,
          connected: false,
        });
      }
    }
    const devices = [...byId.values()].map((device) => ({
      ...device,
      autoLayoutId: guessLayoutId(device.isLaptop),
      layoutId:
        cfg.keyboardBindings.find((binding) => binding.deviceId === device.id)?.layoutId || 'auto',
      resolvedLayoutId: this.resolveLayoutId(device.id),
    }));
    const activeLayoutId = this.resolveLayoutId(null);
    return {
      devices,
      layouts: layoutMetas(),
      defaultLayoutId: cfg.keyboardLayoutId,
      activeLayoutId,
      activeLayout: getKeyboardLayout(activeLayoutId),
      desktopBindings: cfg.keyboardBindings,
    };
  }

  private resolveLayoutId(deviceId: string | null, explicit?: string | null): string {
    if (explicit && isValidLayoutId(explicit)) return explicit;
    const cfg = this.ctx.getConfig();
    const binding = deviceId
      ? cfg.keyboardBindings.find((item) => item.deviceId === deviceId)
      : undefined;
    if (binding && isValidLayoutId(binding.layoutId)) return binding.layoutId;
    if (cfg.keyboardLayoutId !== 'auto' && isValidLayoutId(cfg.keyboardLayoutId)) {
      return cfg.keyboardLayoutId;
    }
    if (!deviceId) return DEFAULT_LAYOUT_ID;
    const device = this.ctx.getDevices().find((item) => item.id === deviceId);
    return guessLayoutId(!!device?.isLaptop);
  }

  private resolveLayout(payload: any) {
    const deviceId = str(payload, 'deviceId');
    const explicit = str(payload, 'layoutId');
    return getKeyboardLayout(this.resolveLayoutId(deviceId, explicit));
  }

  private keyboardSave(payload: any) {
    const cfg = this.ctx.getConfig();
    const deviceId = str(payload, 'deviceId') || '';
    const layoutId = str(payload, 'layoutId') || 'auto';
    if (layoutId !== 'auto' && !isValidLayoutId(layoutId)) throw new Error('键盘布局不存在');
    if (!deviceId) {
      cfg.keyboardLayoutId = layoutId;
    } else {
      this.applyBinding(deviceId, layoutId);
    }
    this.ctx.saveConfig();
    return { ok: true, activeLayoutId: this.resolveLayoutId(deviceId || null) };
  }

  /** 按设备写入/移除布局绑定，调用方负责 saveConfig。 */
  private applyBinding(deviceId: string, layoutId: string): void {
    const cfg = this.ctx.getConfig();
    const existing = cfg.keyboardBindings.find((item) => item.deviceId === deviceId);
    const device = this.ctx.getDevices().find((item) => item.id === deviceId);
    cfg.keyboardBindings = cfg.keyboardBindings.filter((item) => item.deviceId !== deviceId);
    if (layoutId !== 'auto') {
      cfg.keyboardBindings.push({
        deviceId,
        deviceName: device?.name || existing?.deviceName || deviceId,
        layoutId,
      });
    }
  }

  /** 保存自定义布局，可选同时绑定到指定设备。 */
  private layoutSave(payload: any) {
    const layout = sanitizeLayoutInput(payload);
    const duplicate = layoutMetas().find((item) => item.id !== layout.id && item.name === layout.name);
    if (duplicate) throw new Error('布局名称已存在，请换一个名称');
    const saved = saveCustomLayout(this.ctx.dataDir, layout);
    upsertCustomLayout(saved);
    const bindDeviceId = str(payload, 'bindDeviceId') || '';
    if (bindDeviceId) {
      this.applyBinding(bindDeviceId, saved.id);
      this.ctx.saveConfig();
    }
    return {
      ok: true,
      layout: saved,
      activeLayoutId: this.resolveLayoutId(bindDeviceId || null),
    };
  }

  /** 删除自定义布局，并解除所有引用，避免设备指向不存在的布局。 */
  private layoutDelete(payload: any) {
    const id = str(payload, 'id') || '';
    if (!isCustomLayoutId(id) || !layoutMetas().some((item) => item.id === id)) {
      throw new Error('自定义布局不存在');
    }
    const cfg = this.ctx.getConfig();
    const unboundDevices: string[] = [];
    if (cfg.keyboardLayoutId === id) cfg.keyboardLayoutId = 'auto';
    cfg.keyboardBindings = cfg.keyboardBindings.filter((item) => {
      if (item.layoutId !== id) return true;
      unboundDevices.push(item.deviceName || item.deviceId);
      return false;
    });
    deleteCustomLayout(this.ctx.dataDir, id);
    removeCustomLayout(id);
    this.ctx.saveConfig();
    return { ok: true, unboundDevices };
  }

  private status() {
    const cfg = this.ctx.getConfig();
    return {
      paused: this.ctx.isPaused(),
      elevated: this.ctx.isElevated(),
      version: this.ctx.version,
      dataDir: this.ctx.dataDir,
      captureEnabled: cfg.captureEnabled,
      maskTitles: cfg.maskWindowTitles,
      aiEnabled: cfg.aiEnabled,
      overlayEnabled: cfg.overlayEnabled,
      overlayShowClicks: cfg.overlayShowClicks,
      overlayHidePlainKeys: cfg.overlayHidePlainKeys,
      autoStart: this.ctx.getAutoStart(),
      retentionDays: cfg.retentionDays,
      idleThresholdSec: cfg.idleThresholdSec,
      dbSizeMb: this.ctx.db.getDbSizeMb(),
      startupPage: cfg.startupPage || this.ctx.startupPage || 'dashboard',
      hotkeys: this.hotkeysText(cfg),
      theme: cfg.theme,
    };
  }

  /** 三个动作的热键展示文本。 */
  private hotkeysText(cfg: AppConfig) {
    return {
      panel: hotkeyText(cfg.hotkeyTogglePanel, getKeyName),
      capture: hotkeyText(cfg.hotkeyToggleCapture, getKeyName),
      report: hotkeyText(cfg.hotkeyGenerateReport, getKeyName),
    };
  }

  private dashboard() {
    const today = new Date();
    const [fromB, toB] = dayRangeBucket(today);
    const [fromTs, toTs] = dayRangeUnix(today);
    const keys = this.ctx.db.queryTotalKeys(fromB, toB);
    const mouse = this.ctx.db.queryMouseTotals(fromB, toB);
    const segments = this.ctx.db.queryUsageSegments(null, fromTs, toTs, 100000);
    const sessions = this.ctx.db.querySessionEvents(fromTs, toTs);
    const live = this.ctx.aggregator.snapshotLive();
    return {
      todayKeys: keys,
      todayClicks: mouse.clicksL + mouse.clicksR + mouse.clicksM,
      todayWheel: mouse.wheel,
      todayDistancePx: mouse.distancePx,
      activeSec: segments.reduce((sum, s) => sum + s.activeSec, 0),
      hourly: this.ctx.db.queryHourlyInput(fromB, toB),
      topApps: this.ctx.db.queryAppDurations(fromTs, toTs, 5).map((a) => ({
        exe: a.exe,
        totalSec: a.totalSec,
        activeSec: a.activeSec,
      })),
      locks: sessions.filter((s) => s.type === 'lock').length,
      boots: sessions.filter((s) => s.type === 'boot').length,
      sessionTotal: sessions.length,
      currentApp: live.currentApp,
      currentTitle: live.currentTitle,
    };
  }

  private dashboardLive() {
    const live = this.ctx.aggregator.snapshotLive();
    return {
      keys: live.keys,
      clicks: live.clicks,
      wheels: live.wheels,
      currentApp: live.currentApp,
      currentTitle: live.currentTitle,
      track: live.track.map((t) => ({ x: t.x, y: t.y, t: t.ts })),
      recentKeys: live.recentKeys.map((k) => ({
        vk: k.vk,
        key: getKeyName(k.vk),
        modifiers: k.modifiers,
        modText: modText(k.modifiers),
        mapped: k.mapped,
        mappedText: k.mapped.length > 0 ? k.mapped.map(getKeyName).join('+') : '',
        exe: k.exe,
        ts: k.ts,
      })),
    };
  }

  private trends(range: number) {
    const [from, to] = rangeOfDays(range);
    const [fromB] = dayRangeBucket(from);
    const [toB] = dayRangeBucket(to);
    const [fromTs] = dayRangeUnix(from);
    const [toTs] = dayRangeUnix(to);
    const totalKeys = this.ctx.db.queryTotalKeys(fromB, toB);
    const mouse = this.ctx.db.queryMouseTotals(fromB, toB);
    const segments = this.ctx.db.queryUsageSegments(null, fromTs, toTs, 100000);
    const hourly = this.ctx.db.queryHourlyInput(fromB, toB);
    const wheelHourly = this.ctx.db.queryWheelHourly(fromB, toB);
    const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000));
    const series: Array<{ label: string; keys: number; clicks: number; wheel: number }> = [];
    if (days <= 1) {
      for (let h = 0; h < 24; h++) {
        const item = hourly.find((x) => x.hour === h);
        series.push({
          label: `${h}时`,
          keys: item?.keyCount || 0,
          clicks: item?.clickCount || 0,
          wheel: wheelHourly[h] || 0,
        });
      }
    } else {
      for (let d = new Date(from); d < to; d = addDays(d, 1)) {
        const [df, dt] = dayRangeBucket(d);
        const mouseDay = this.ctx.db.queryMouseTotals(df, dt);
        series.push({
          label: localDateStr(d).slice(5),
          keys: this.ctx.db.queryTotalKeys(df, dt),
          clicks: mouseDay.clicksL + mouseDay.clicksR + mouseDay.clicksM,
          wheel: mouseDay.wheel,
        });
      }
    }
    const hourSum = new Array<number>(24).fill(0);
    for (const item of hourly) {
      if (item.hour < 0 || item.hour > 23) continue;
      hourSum[item.hour] += item.keyCount + item.clickCount;
    }
    const divisor = Math.max(1, days);
    return {
      totalKeys,
      totalClicks: mouse.clicksL + mouse.clicksR + mouse.clicksM,
      totalWheel: mouse.wheel,
      activeSec: segments.reduce((sum, s) => sum + s.activeSec, 0),
      distancePx: mouse.distancePx,
      perDay: days > 1,
      series,
      topApps: this.ctx.db.queryAppDurations(fromTs, toTs, 20),
      hourAvg: hourSum.map((v) => Math.round((v / divisor) * 10) / 10),
    };
  }

  private heatmap(days: number, appFilter: string | null, deviceId: string | null) {
    const today = new Date();
    const from = addDays(today, -(Math.max(1, days) - 1));
    const to = addDays(today, 1);
    const [fromB] = dayRangeBucket(from);
    const [toB] = dayRangeBucket(to);
    const [fromTs] = dayRangeUnix(from);
    const [todayToTs] = dayRangeUnix(today);
    const apps = this.ctx.db.queryAppDurations(fromTs, todayToTs, 50).map((a) => a.exe);
    const queryApp = appFilter && appFilter.trim() ? appFilter.trim() : null;
    const queryDevice = deviceId && deviceId.trim() ? deviceId.trim() : null;
    const raw = queryDevice
      ? this.ctx.db.queryKeyCountsByDevice(fromB, toB, queryDevice, queryApp)
      : this.ctx.db.queryKeyCounts(fromB, toB, queryApp);
    const merged: Record<string, number> = {};
    for (const item of raw) {
      // 兼容旧数据：通用修饰键码归并到左侧键帽，避免出现在"未覆盖按键"里
      let vk = Number(item.keyCode);
      if (vk === 0x10) vk = 0xa0;
      else if (vk === 0x11) vk = 0xa2;
      else if (vk === 0x12) vk = 0xa4;
      merged[vk] = (merged[vk] || 0) + item.count;
    }
    const mouseHeat = queryApp ? {} : this.ctx.db.queryMouseHeat(fromB, toB);
    const keyRanks = raw.slice(0, 40).map((k) => {
      const prefix = k.modifiers ? `${modText(k.modifiers)}+` : '';
      return { key: `${prefix}${getKeyName(k.keyCode)}`, count: k.count };
    });
    const track = queryApp
      ? []
      : this.ctx.db.queryTrack(localDateStr(today)).map((seg) => ({
          minute: seg.minute,
          points: seg.points,
        }));

    // 设备下拉：当前连接的设备 + 周期内有按键记录的历史设备
    const totals = this.ctx.db.queryDeviceKeyTotals(fromB, toB);
    const known = new Map(this.ctx.getDevices().map((device) => [device.id, device.name] as const));
    for (const binding of this.ctx.getConfig().keyboardBindings) {
      if (!known.has(binding.deviceId)) known.set(binding.deviceId, binding.deviceName || '已断开的键盘');
    }
    const devices = totals.map((item) => ({
      id: item.deviceId,
      name: known.get(item.deviceId) || item.deviceId,
      count: item.count,
    }));

    return {
      apps,
      selectedApp: queryApp || '',
      selectedDevice: queryDevice || '',
      devices,
      keyCounts: merged,
      mouseHeat,
      keyRanks,
      totalKeys: Object.values(merged).reduce((sum, n) => sum + n, 0),
      totalClicks: Object.values(mouseHeat).reduce((sum, n) => sum + n, 0),
      screen: this.ctx.getVirtualScreen(),
      track,
    };
  }

  private appsList(range: number) {
    const [from, to] = rangeOfDays(range);
    const [fromB] = dayRangeBucket(from);
    const [toB] = dayRangeBucket(to);
    const [fromTs] = dayRangeUnix(from);
    const [toTs] = dayRangeUnix(to);
    const wheels = this.ctx.db.queryWheelByApp(fromB, toB);
    return this.ctx.db.queryAppDurations(fromTs, toTs, 50).map((a) => ({
      ...a,
      wheel: wheels[a.exe] || 0,
    }));
  }

  private appsDetail(exe: string, range: number) {
    const [from, to] = rangeOfDays(range);
    const [fromB] = dayRangeBucket(from);
    const [toB] = dayRangeBucket(to);
    const [fromTs] = dayRangeUnix(from);
    const [toTs] = dayRangeUnix(to);
    const appRow = this.ctx.db.queryAppDurations(fromTs, toTs, 500).find((a) => a.exe === exe);
    const mouse = this.ctx.db.queryMouseByApp(fromB, toB, exe);
    const keyRows = this.ctx.db.queryKeyCounts(fromB, toB, exe);
    return {
      exe,
      totalSec: appRow?.totalSec || 0,
      activeSec: appRow?.activeSec || 0,
      wheel: mouse.wheel,
      clicks: mouse.clicks,
      distancePx: mouse.distancePx,
      totalKeys: keyRows.reduce((sum, item) => sum + Number(item.count), 0),
      titles: this.ctx.db.queryTitleDurations(exe, fromTs, toTs, 12),
      segments: this.ctx.db
        .queryUsageSegments(exe, fromTs, toTs, 300)
        .sort((a, b) => b.startTs - a.startTs)
        .map((s) => ({ startTs: s.startTs, endTs: s.endTs, activeSec: s.activeSec, title: s.title })),
      keys: keyRows.slice(0, 12).map((k) => ({
        key: getKeyName(k.keyCode),
        count: k.count,
      })),
    };
  }

  private sessions() {
    const today = new Date();
    const [todayFrom, todayTo] = dayRangeUnix(today);
    const [weekFrom] = dayRangeUnix(addDays(today, -6));
    const todayEvents = this.ctx.db.querySessionEvents(todayFrom, todayTo);
    const weekEvents = this.ctx.db.querySessionEvents(weekFrom, todayTo);
    const firstBoot = todayEvents.filter((e) => e.type === 'boot').sort((a, b) => a.ts - b.ts)[0];
    let nextUnlock: { ts: number } | null = null;
    let nextResume: { ts: number } | null = null;
    const events: Array<{ ts: number; type: string; note: string }> = [];
    for (const ev of weekEvents.slice().sort((a, b) => b.ts - a.ts)) {
      let note = '';
      if (ev.type === 'unlock') {
        if (!nextUnlock) nextUnlock = ev;
      } else if (ev.type === 'resume') {
        if (!nextResume) nextResume = ev;
      } else if (ev.type === 'lock' && nextUnlock && ev.ts < nextUnlock.ts) {
        note = `本次锁屏持续 ${formatDuration(nextUnlock.ts - ev.ts)}`;
        nextUnlock = null;
      } else if (ev.type === 'sleep' && nextResume && ev.ts < nextResume.ts) {
        note = `本次睡眠持续 ${formatDuration(nextResume.ts - ev.ts)}`;
        nextResume = null;
      }
      events.push({ ts: ev.ts, type: ev.type, note });
    }
    return {
      lockToday: todayEvents.filter((e) => e.type === 'lock').length,
      lockWeek: weekEvents.filter((e) => e.type === 'lock').length,
      bootToday: firstBoot
        ? new Date(firstBoot.ts * 1000).toLocaleTimeString('zh-CN', { hour12: false })
        : '无记录',
      events,
    };
  }

  private reportsList() {
    return this.ctx.db.queryReports(50).map((r) => ({
      id: r.id,
      // 历史数据的 date 可能带「周报/月报」后缀，统一去掉，避免展示成「周报（周报）」
      date: r.date.replace(/\s*(周报|月报)$/, '').trim(),
      period: r.period,
      periodText: r.period === 'week' ? '周报' : r.period === 'month' ? '月报' : '日报',
      createdTs: r.createdTs,
      content: r.content,
    }));
  }

  private reportsGenerate(period: string) {
    const today = new Date();
    let label: string;
    let periodName: string;
    let periodKey: string;
    let from: Date;
    let to: Date;
    if (period === 'week') {
      from = addDays(today, -6);
      to = addDays(today, 1);
      label = `${localDateStr(from).slice(5)} ~ ${localDateStr(today).slice(5)}`;
      periodName = '周报';
      periodKey = 'week';
    } else if (period === 'month') {
      from = addDays(today, -29);
      to = addDays(today, 1);
      label = `${localDateStr(from).slice(5)} ~ ${localDateStr(today).slice(5)}`;
      periodName = '月报';
      periodKey = 'month';
    } else {
      from = today;
      to = addDays(today, 1);
      label = localDateStr(today);
      periodName = '日报';
      periodKey = 'day';
    }
    // 只跑一次分析，Markdown 由分析结果直接渲染
    const result = analyzePeriod(this.ctx.db, label, from, to);
    const markdown = buildMarkdownReport(result, periodName);
    this.ctx.db.saveReport(label, periodKey, markdown);
    return {
      label,
      period: periodKey,
      markdown,
      aiSummary: buildSanitizedSummary(result),
      aiEnabled: this.ctx.getConfig().aiEnabled,
    };
  }

  private async reportsAi(payload: any) {
    const cfg = this.ctx.getConfig();
    if (!cfg.aiEnabled) throw new Error('AI 增强未启用，请先在设置 → AI 与报告 中启用并保存');
    const label = str(payload, 'label') || '报告';
    const period = str(payload, 'period') || 'day';
    const markdown = str(payload, 'markdown') || '';
    const summary = str(payload, 'summary') || '';
    if (!summary.trim()) throw new Error('缺少脱敏摘要，请先生成报告');
    if (!markdown.trim()) throw new Error('报告内容为空');
    const apiKey = this.ctx.getAiKey();
    const aiText = await tryAnalyze(cfg.aiBaseUrl, apiKey, cfg.aiModel, summary);
    // 先截断旧的 AI 章节，保证重复生成时不会叠加
    const marker = '## 七、AI 深度建议';
    const index = markdown.indexOf(marker);
    const base = (index >= 0 ? markdown.slice(0, index) : markdown).replace(/\s+$/, '');
    const merged = `${base}\n\n---\n\n## 七、AI 深度建议\n\n${aiText}\n`;
    this.ctx.db.saveReport(label, period, merged);
    return { markdown: merged };
  }

  private reportsExport(payload: any) {
    const label = str(payload, 'label') || '报告';
    const markdown = str(payload, 'markdown') || '';
    if (!markdown.trim()) throw new Error('报告内容为空');
    const dir = path.join(this.ctx.dataDir, 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const safe = label.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, '_');
    const file = path.join(dir, `报告-${safe}-${Date.now()}.md`);
    fs.writeFileSync(file, markdown, 'utf8');
    return { path: file };
  }

  private settingsGet() {
    const cfg = this.ctx.getConfig();
    if (cfg.keyMapProfiles.length === 0) {
      cfg.keyMapProfiles.push({ name: '默认', enabled: true, mappings: {}, macros: {} });
      cfg.activeKeyMapProfile = '默认';
      this.ctx.saveConfig();
    }
    return {
      maskTitles: cfg.maskWindowTitles,
      idleMinutes: Math.max(1, Math.round(cfg.idleThresholdSec / 60)),
      retentionDays: cfg.retentionDays,
      overlayEnabled: cfg.overlayEnabled,
      overlayShowClicks: cfg.overlayShowClicks,
      overlayHidePlainKeys: cfg.overlayHidePlainKeys,
      autoStart: this.ctx.getAutoStart(),
      aiEnabled: cfg.aiEnabled,
      aiBaseUrl: cfg.aiBaseUrl,
      aiModel: cfg.aiModel,
      aiKeySet: !!cfg.aiApiKeyCipher,
      dbSizeMb: this.ctx.db.getDbSizeMb(),
      version: this.ctx.version,
      dataDir: this.ctx.dataDir,
      elevated: this.ctx.isElevated(),
      excludes: cfg.excludedApps.slice(),
      profiles: cfg.keyMapProfiles.map((profile) => ({
        name: profile.name,
        enabled: profile.enabled,
        mappings: Object.entries(profile.mappings)
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([from, to]) => ({
            fromKey: Number(from),
            fromText: getKeyName(Number(from)),
            toKeys: to,
            toText: to.map(getKeyName).join(' + '),
          })),
        macros: Object.entries(profile.macros || {})
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([from, steps]) => ({
            fromKey: Number(from),
            fromText: getKeyName(Number(from)),
            steps,
            text: steps
              .map((step) => `${step.action === 'up' ? '↑' : step.action === 'down' ? '↓' : '·'}${getKeyName(step.vk)}`)
              .join(' '),
          })),
      })),
      activeProfile: cfg.activeKeyMapProfile,
      keyboardLayoutId: cfg.keyboardLayoutId,
      keyboardBindings: cfg.keyboardBindings,
      hotkeys: this.hotkeysText(cfg),
      hotkeyValues: {
        panel: { ...cfg.hotkeyTogglePanel },
        capture: { ...cfg.hotkeyToggleCapture },
        report: { ...cfg.hotkeyGenerateReport },
      },
      startupPage: cfg.startupPage || 'dashboard',
    };
  }

  /** 校验单个热键：键码合法、非纯修饰键、至少带一个修饰键。 */
  private hotkeyValue(raw: any, label: string): HotkeyAction {
    const keyCode = Number(raw?.keyCode);
    if (!Number.isInteger(keyCode) || keyCode < 1 || keyCode > 255) {
      throw new Error(`${label}快捷键的按键码无效，请重新录入`);
    }
    if ([0x10, 0x11, 0x12, 0x5b, 0x5c].includes(keyCode)) {
      throw new Error(`${label}快捷键不能只使用修饰键，请再按一个普通按键`);
    }
    const value: HotkeyAction = {
      ctrl: raw?.ctrl === true,
      alt: raw?.alt === true,
      shift: raw?.shift === true,
      win: raw?.win === true,
      keyCode,
    };
    if (!value.ctrl && !value.alt && !value.shift && !value.win) {
      throw new Error(`${label}快捷键至少需要一个修饰键（Ctrl / Alt / Shift / Win）`);
    }
    return value;
  }

  private hotkeysSave(payload: any) {
    const next = {
      panel: this.hotkeyValue(payload?.panel, '打开面板'),
      capture: this.hotkeyValue(payload?.capture, '切换采集'),
      report: this.hotkeyValue(payload?.report, '生成报告'),
    };
    const result = this.ctx.applyHotkeys(next);
    if (!result.ok) {
      throw new Error(`快捷键注册失败：${result.failed.join('、')}，已恢复原快捷键`);
    }
    return { ok: true, hotkeys: this.hotkeysText(this.ctx.getConfig()) };
  }

  private hotkeysReset() {
    const result = this.ctx.resetHotkeys();
    if (!result.ok) {
      throw new Error(`快捷键注册失败：${result.failed.join('、')}，已恢复原快捷键`);
    }
    return { ok: true, hotkeys: this.hotkeysText(this.ctx.getConfig()) };
  }

  private startupSave(payload: any) {
    const page = (str(payload, 'page') || '').toLowerCase();
    if (!(STARTUP_PAGES as readonly string[]).includes(page)) {
      throw new Error('未知的启动页面');
    }
    this.ctx.setStartupPage(page);
    return { ok: true, startupPage: page };
  }

  private settingsBasicSave(payload: any) {
    const cfg = this.ctx.getConfig();
    cfg.maskWindowTitles = bool(payload, 'maskTitles');
    const idleMinutes = int(payload, 'idleMinutes', 5);
    if (idleMinutes >= 1) cfg.idleThresholdSec = idleMinutes * 60;
    const retention = int(payload, 'retentionDays', 90);
    if (retention >= 7) cfg.retentionDays = retention;
    this.ctx.saveConfig();
    this.ctx.reloadConfig();
    return { ok: true };
  }

  private settingsOverlaySave(payload: any) {
    const cfg = this.ctx.getConfig();
    cfg.overlayEnabled = bool(payload, 'enabled');
    cfg.overlayShowClicks = bool(payload, 'showClicks');
    cfg.overlayHidePlainKeys = bool(payload, 'hidePlainKeys');
    this.ctx.saveConfig();
    this.ctx.syncOverlays();
    return { ok: true };
  }

  private excludeAdd(raw: string | null) {
    let name = (raw || '').trim().replace(/\.+$/, '').toLowerCase();
    if (name.endsWith('.exe')) name = name.slice(0, -4);
    if (!name) throw new Error('请输入应用进程名');
    const cfg = this.ctx.getConfig();
    if (!cfg.excludedApps.includes(name)) {
      cfg.excludedApps.push(name);
      this.ctx.saveConfig();
      this.ctx.reloadConfig();
    }
    return { ok: true };
  }

  private excludeRemove(name: string | null) {
    const cfg = this.ctx.getConfig();
    if (name) {
      const index = cfg.excludedApps.indexOf(name);
      if (index >= 0) {
        cfg.excludedApps.splice(index, 1);
        this.ctx.saveConfig();
        this.ctx.reloadConfig();
      }
    }
    return { ok: true };
  }

  private profileSelect(name: string | null) {
    const cfg = this.ctx.getConfig();
    if (!cfg.keyMapProfiles.some((p) => p.name === name)) throw new Error('方案不存在');
    cfg.activeKeyMapProfile = name!;
    this.ctx.saveConfig();
    this.ctx.reloadConfig();
    return { ok: true };
  }

  private profileCreate() {
    const cfg = this.ctx.getConfig();
    let index = cfg.keyMapProfiles.length + 1;
    let name = `方案${index}`;
    while (cfg.keyMapProfiles.some((p) => p.name === name)) name = `方案${++index}`;
    cfg.keyMapProfiles.push({ name, enabled: true, mappings: {}, macros: {} });
    cfg.activeKeyMapProfile = name;
    this.ctx.saveConfig();
    this.ctx.reloadConfig();
    return { name };
  }

  private profileDelete(name: string | null) {
    const cfg = this.ctx.getConfig();
    if (cfg.keyMapProfiles.length <= 1) throw new Error('至少保留一个方案');
    const profile = cfg.keyMapProfiles.find((p) => p.name === name);
    if (!profile) throw new Error('方案不存在');
    cfg.keyMapProfiles = cfg.keyMapProfiles.filter((p) => p !== profile);
    cfg.activeKeyMapProfile = cfg.keyMapProfiles[0].name;
    this.ctx.saveConfig();
    this.ctx.reloadConfig();
    return { ok: true };
  }

  private mappingAdd(from: number, to: number[]) {
    if (from <= 0 || to.length === 0) throw new Error('请先捕获源键与目标键');
    const { profile } = this.activeProfile();
    profile.mappings[String(from)] = to;
    this.ctx.saveConfig();
    this.ctx.reloadConfig();
    return { ok: true };
  }

  private mappingRemove(fromKey: number) {
    const cfg = this.ctx.getConfig();
    const profile = cfg.keyMapProfiles.find((p) => p.name === cfg.activeKeyMapProfile);
    if (!profile || !(String(fromKey) in profile.mappings)) return { ok: false };
    delete profile.mappings[String(fromKey)];
    this.ctx.saveConfig();
    this.ctx.reloadConfig();
    return { ok: true };
  }

  private activeProfile() {
    const cfg = this.ctx.getConfig();
    let profile = cfg.keyMapProfiles.find((p) => p.name === cfg.activeKeyMapProfile);
    if (!profile) {
      profile = { name: '默认', enabled: true, mappings: {}, macros: {} };
      cfg.keyMapProfiles.push(profile);
      cfg.activeKeyMapProfile = profile.name;
    }
    return { cfg, profile };
  }

  private macroAdd(from: number, payload: any) {
    if (from <= 0) throw new Error('请先捕获触发键');
    const steps = sanitizeMacro(payload?.steps);
    if (steps.length === 0) throw new Error('宏至少需要一个有效步骤');
    const { profile } = this.activeProfile();
    profile.macros[String(from)] = steps;
    this.ctx.saveConfig();
    this.ctx.reloadConfig();
    return { ok: true, steps };
  }

  private macroRemove(fromKey: number) {
    const { cfg, profile } = this.activeProfile();
    if (!(String(fromKey) in profile.macros)) return { ok: false };
    delete profile.macros[String(fromKey)];
    this.ctx.saveConfig();
    this.ctx.reloadConfig();
    return { ok: true };
  }

  private macroTest(payload: any) {
    const steps = sanitizeMacro(payload?.steps);
    if (steps.length === 0) throw new Error('请先添加有效步骤');
    this.ctx.sendMacroTest(steps);
    return { ok: true, steps: steps.length };
  }

  private autoStartSet(enabled: boolean) {
    this.ctx.setAutoStart(enabled);
    const cfg = this.ctx.getConfig();
    cfg.autoStart = enabled;
    this.ctx.saveConfig();
    return { enabled };
  }

  private cleanupNow() {
    const cutoff = addDays(new Date(), -this.ctx.getConfig().retentionDays);
    const [cutBucket] = dayRangeBucket(cutoff);
    const [cutTs] = dayRangeUnix(cutoff);
    const affected = this.ctx.db.cleanupBefore(cutBucket, cutTs);
    return { affected, dbSizeMb: this.ctx.db.getDbSizeMb() };
  }

  private settingsAiSave(payload: any) {
    const cfg = this.ctx.getConfig();
    cfg.aiEnabled = bool(payload, 'enabled');
    cfg.aiBaseUrl = str(payload, 'baseUrl') || cfg.aiBaseUrl;
    cfg.aiModel = str(payload, 'model') || cfg.aiModel;
    const key = str(payload, 'key');
    if (bool(payload, 'clearKey')) this.ctx.setAiKey('');
    else if (key) this.ctx.setAiKey(key);
    this.ctx.saveConfig();
    return { aiKeySet: !!cfg.aiApiKeyCipher };
  }

  private settingsExport(payload: any) {
    const [from, to] = rangeOfDays(int(payload, 'range', 7));
    const files = exportData(
      this.ctx.db,
      this.ctx.dataDir,
      from,
      to,
      bool(payload, 'csv'),
      bool(payload, 'json'),
      bool(payload, 'markdown'),
    );
    return { files };
  }

  private themeSave(payload: any) {
    const theme = str(payload, 'theme') === 'dark' ? 'dark' : 'light';
    const cfg = this.ctx.getConfig();
    cfg.theme = theme;
    this.ctx.saveConfig();
    this.ctx.setTheme(theme);
    return { ok: true, theme };
  }

  /** 供设置页捕获按键时预览映射（未使用时可忽略）。 */
  activeMappingPreview(): Record<number, number[]> {
    return activeMappings(this.ctx.getConfig());
  }
}
