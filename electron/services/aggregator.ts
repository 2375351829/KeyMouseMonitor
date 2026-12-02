import type { CollectorEvent, LiveSnapshot, RecentKey, TrackPoint } from '../../shared/types';
import { activeMappings, AppConfig } from './config';
import { DatabaseService, SessionEventRow } from './db';
import { dayRangeBucket, dayRangeUnix, hourBucketOfUnix, localDateStr, nowUnix } from './time';

interface KeyAcc {
  bucket: number;
  key: number;
  mods: number;
  exe: string;
  device: string;
  count: number;
}

interface MouseAcc {
  bucket: number;
  exe: string;
  l: number;
  r: number;
  m: number;
  dbl: number;
  wheelAbs: number;
  dist: number;
}

export interface AggregatorCallbacks {
  onKey?: (ev: { vk: number; modifiers: number; mapped: number[]; ts: number }) => void;
  onClick?: (ev: { button: string; x: number; y: number; ts: number }) => void;
}

const WINDOW_SECONDS = 120;
const RECENT_KEY_CAPACITY = 20;
const PULSE_CAPACITY = 256;
const HEAT_COLS = 48;
const HEAT_ROWS = 27;

export class Aggregator {
  private readonly db: DatabaseService;
  private config: AppConfig;
  private readonly callbacks: AggregatorCallbacks;
  private readonly timer: NodeJS.Timeout;

  private keyAcc = new Map<string, KeyAcc>();
  private mouseAcc = new Map<string, MouseAcc>();
  private heatAcc = new Map<string, Int32Array>();
  /** 按 (小时桶|应用) 分别累计滚轮余量，避免不同应用共享同一个余数。 */
  private readonly wheelCarry = new Map<string, number>();
  private pendingEvents = 0;

  private openSegmentId = -1;
  private segExe = '';
  private segTitle = '';
  private segStartTs = 0;
  private segLastTs = 0;
  private segActiveSec = 0;
  private idle = false;

  private currentApp = '';
  private currentTitle = '';
  private modifierState = 0;
  private lastLeftDown: { ts: number; x: number; y: number } | null = null;

  private readonly anchorSec = nowUnix();
  private lastSec = this.anchorSec;
  private readonly keys = new Array<number>(WINDOW_SECONDS).fill(0);
  private readonly clicks = new Array<number>(WINDOW_SECONDS).fill(0);
  private readonly wheels = new Array<number>(WINDOW_SECONDS).fill(0);
  private recentKeys: RecentKey[] = [];
  private readonly pulses: { vk: number; ms: number }[] = [];

  private recentTrack: TrackPoint[] = [];
  private trackPending = new Map<string, [number, number][]>();
  private trackLastSample = new Map<string, number>();

  constructor(db: DatabaseService, config: AppConfig, callbacks: AggregatorCallbacks = {}) {
    this.db = db;
    this.config = config;
    this.callbacks = callbacks;
    this.timer = setInterval(() => this.flush(), 2000);
  }

  setConfig(config: AppConfig): void {
    this.config = config;
  }

  handleEvent(ev: CollectorEvent): void {
    this.touchSegment(ev.ts);
    switch (ev.kind) {
      case 'key':
        if (ev.down === false) {
          this.modifierState &= ~this.modifierBit(ev.vk);
          break;
        }
        this.onKey(ev.vk, ev.ts, ev.deviceId || '');
        break;
      case 'button':
        this.onButton(ev.button, ev.down, ev.x, ev.y, ev.ts);
        break;
      case 'wheel':
        this.onWheel(ev.delta, ev.ts);
        break;
      case 'move':
        this.onMove(ev.distance, ev.x, ev.y, ev.ts);
        break;
      case 'foreground':
        this.switchSegment(ev.exe, ev.title, ev.ts);
        break;
      case 'idle':
        this.idle = ev.idle;
        break;
      case 'session':
        this.db.insertSessionEvent(ev.type, ev.ts);
        break;
    }
    this.pendingEvents++;
    if (this.pendingEvents >= 500) this.flush();
  }

  // ---------------- 实时速率 ----------------

  private advance(now: number): void {
    if (now <= this.lastSec) return;
    for (let s = this.lastSec + 1; s <= now; s++) {
      const idx = ((s - this.anchorSec) % WINDOW_SECONDS + WINDOW_SECONDS) % WINDOW_SECONDS;
      this.keys[idx] = 0;
      this.clicks[idx] = 0;
      this.wheels[idx] = 0;
    }
    this.lastSec = now;
  }

  private bump(bucket: number[], ts: number): void {
    this.advance(ts);
    const idx = ((ts - this.anchorSec) % WINDOW_SECONDS + WINDOW_SECONDS) % WINDOW_SECONDS;
    bucket[idx]++;
  }

  private onKey(vk: number, ts: number, deviceId = ''): void {
    const modifier = this.modifierBit(vk);
    if (modifier) {
      this.modifierState |= modifier;
    }
    const modifiers = this.modifierState & ~modifier;
    const exe = this.currentApp;
    const bucket = hourBucketOfUnix(ts);
    const key = `${bucket}|${vk}|${modifiers}|${exe}|${deviceId}`;
    const existing = this.keyAcc.get(key);
    if (existing) existing.count++;
    else this.keyAcc.set(key, { bucket, key: vk, mods: modifiers, exe, device: deviceId, count: 1 });

    this.bump(this.keys, ts);
    const mapped = activeMappings(this.config)[vk] || [];
    const recent: RecentKey = { vk, modifiers, mapped, ts, exe };
    this.recentKeys.push(recent);
    if (this.recentKeys.length > RECENT_KEY_CAPACITY) this.recentKeys.shift();
    this.pulses.push({ vk, ms: Date.now() });
    if (this.pulses.length > PULSE_CAPACITY) this.pulses.shift();
    this.callbacks.onKey?.({ vk, modifiers, mapped, ts });
  }

  private modifierBit(vk: number): number {
    if (vk === 0x11 || vk === 0xa2 || vk === 0xa3) return 1;
    if (vk === 0x12 || vk === 0xa4 || vk === 0xa5) return 2;
    if (vk === 0x10 || vk === 0xa0 || vk === 0xa1) return 4;
    if (vk === 0x5b || vk === 0x5c) return 8;
    return 0;
  }

  private onButton(button: string, down: boolean, x: number, y: number, ts: number): void {
    if (!down) return;
    const exe = this.currentApp;
    const bucket = hourBucketOfUnix(ts);
    const key = `${bucket}|${exe}`;
    let acc = this.mouseAcc.get(key);
    if (!acc) {
      acc = { bucket, exe, l: 0, r: 0, m: 0, dbl: 0, wheelAbs: 0, dist: 0 };
      this.mouseAcc.set(key, acc);
    }
    if (button === 'left') acc.l++;
    else if (button === 'right') acc.r++;
    else if (button === 'middle') acc.m++;

    if (button === 'left') {
      if (this.lastLeftDown) {
        const dt = ts - this.lastLeftDown.ts;
        const dist = Math.hypot(x - this.lastLeftDown.x, y - this.lastLeftDown.y);
        if (dt <= 0.5 && dist <= 5) acc.dbl++;
      }
      this.lastLeftDown = { ts, x, y };
    }

    this.accumulateHeat(bucket, exe, x, y);
    this.bump(this.clicks, ts);
    this.callbacks.onClick?.({ button, x, y, ts });
  }

  private onWheel(delta: number, ts: number): void {
    const exe = this.currentApp;
    const bucket = hourBucketOfUnix(ts);
    const key = `${bucket}|${exe}`;
    let acc = this.mouseAcc.get(key);
    if (!acc) {
      acc = { bucket, exe, l: 0, r: 0, m: 0, dbl: 0, wheelAbs: 0, dist: 0 };
      this.mouseAcc.set(key, acc);
    }
    acc.wheelAbs += Math.abs(delta);
    this.bump(this.wheels, ts);
  }

  private onMove(distance: number, x: number, y: number, ts: number): void {
    const exe = this.currentApp;
    const bucket = hourBucketOfUnix(ts);
    const key = `${bucket}|${exe}`;
    let acc = this.mouseAcc.get(key);
    if (!acc) {
      acc = { bucket, exe, l: 0, r: 0, m: 0, dbl: 0, wheelAbs: 0, dist: 0 };
      this.mouseAcc.set(key, acc);
    }
    acc.dist += Math.max(0, distance);
    this.recordMove(x, y, ts);
  }

  private recordMove(x: number, y: number, ts: number): void {
    this.recentTrack.push({ x, y, ts });
    const cutoff = ts - 60;
    while (this.recentTrack.length > 0 && this.recentTrack[0].ts < cutoff) this.recentTrack.shift();
    if (this.recentTrack.length > 600) this.recentTrack.splice(0, this.recentTrack.length - 600);

    const d = new Date(ts * 1000);
    const minute = d.getHours() * 60 + d.getMinutes();
    const key = `${localDateStr(d)}|${minute}`;
    const last = this.trackLastSample.get(key) || 0;
    if (ts - last >= 3) {
      this.trackLastSample.set(key, ts);
      const list = this.trackPending.get(key) || [];
      if (list.length < 20) list.push([x, y]);
      this.trackPending.set(key, list);
    }
  }

  // ---------------- 窗口段 ----------------

  private isExcluded(exe: string): boolean {
    const name = exe.toLowerCase().replace(/\.exe$/, '');
    return this.config.excludedApps.some((item) => item.toLowerCase().replace(/\.exe$/, '') === name);
  }

  private switchSegment(exe: string, title: string, ts: number): void {
    const cleanExe = (exe || '').toLowerCase().replace(/\.exe$/, '');
    if (!cleanExe || this.isExcluded(cleanExe)) {
      this.closeSegment(ts);
      this.segExe = '';
      this.segTitle = '';
      this.currentApp = '';
      this.currentTitle = '';
      return;
    }
    if (this.config.maskWindowTitles) title = '';
    if (this.openSegmentId >= 0 && this.segExe === cleanExe && this.segTitle === title) {
      this.segLastTs = ts;
      return;
    }
    this.closeSegment(ts);
    this.segExe = cleanExe;
    this.segTitle = title;
    this.segStartTs = ts;
    this.segLastTs = ts;
    this.segActiveSec = 0;
    this.currentApp = cleanExe;
    this.currentTitle = title;
    this.openSegmentId = this.db.insertUsageSegment(cleanExe, title, ts, ts, 0);
  }

  private touchSegment(ts: number): void {
    if (this.openSegmentId < 0) return;
    if (!this.idle && ts > this.segLastTs) this.segActiveSec += ts - this.segLastTs;
    this.segLastTs = ts;
  }

  private closeSegment(endTs: number): void {
    if (this.openSegmentId < 0) return;
    this.db.updateUsageSegment(this.openSegmentId, endTs, this.segActiveSec);
    this.openSegmentId = -1;
  }

  // ---------------- 热力 ----------------

  private accumulateHeat(bucket: number, exe: string, x: number, y: number): void {
    const screen = this.virtualScreen();
    if (screen.width <= 0 || screen.height <= 0) return;
    const col = Math.floor(((x - screen.left) * HEAT_COLS) / screen.width);
    const row = Math.floor(((y - screen.top) * HEAT_ROWS) / screen.height);
    if (col < 0 || col >= HEAT_COLS || row < 0 || row >= HEAT_ROWS) return;
    const key = `${bucket}|${exe}`;
    let grid = this.heatAcc.get(key);
    if (!grid) {
      grid = new Int32Array(HEAT_COLS * HEAT_ROWS);
      this.heatAcc.set(key, grid);
    }
    grid[row * HEAT_COLS + col]++;
  }

  /** Electron 主进程可注入虚拟屏边界；默认 0,0,1920,1080。 */
  virtualScreenProvider: () => { left: number; top: number; width: number; height: number } = () => ({
    left: 0,
    top: 0,
    width: 1920,
    height: 1080,
  });

  private virtualScreen() {
    try {
      return this.virtualScreenProvider();
    } catch {
      return { left: 0, top: 0, width: 1920, height: 1080 };
    }
  }

  // ---------------- 落库 ----------------

  flush(): void {
    this.pendingEvents = 0;
    const hasWork =
      this.keyAcc.size > 0 ||
      this.mouseAcc.size > 0 ||
      this.trackPending.size > 0 ||
      this.openSegmentId >= 0;
    if (!hasWork) return;

    try {
      this.db.transaction(() => {
        for (const acc of this.keyAcc.values()) {
          this.db.addKeyCount(acc.bucket, acc.key, acc.mods, acc.exe, acc.count);
          this.db.addKeyDeviceCount(acc.bucket, acc.key, acc.mods, acc.exe, acc.device, acc.count);
        }
        this.keyAcc.clear();

        for (const acc of this.mouseAcc.values()) {
          const heatJson = this.mergeHeatJson(acc.bucket, acc.exe);
          const carryKey = `${acc.bucket}|${acc.exe}`;
          const total = (this.wheelCarry.get(carryKey) ?? 0) + acc.wheelAbs;
          const circles = Math.floor(total / 120);
          this.wheelCarry.set(carryKey, total % 120);
          this.db.addMouseStats(
            acc.bucket,
            acc.exe,
            acc.l,
            acc.r,
            acc.m,
            acc.dbl,
            circles,
            acc.dist,
            heatJson,
          );
        }
        this.mouseAcc.clear();
        this.heatAcc.clear();

        for (const [key, points] of this.trackPending) {
          const [date, minuteStr] = key.split('|');
          this.db.mergeTrackPoints(date, Number(minuteStr), points);
        }
        this.trackPending.clear();
        const cutoff = nowUnix() - 600;
        for (const [key, ts] of this.trackLastSample) {
          if (ts < cutoff) this.trackLastSample.delete(key);
        }

        if (this.openSegmentId >= 0) {
          this.db.updateUsageSegment(this.openSegmentId, nowUnix(), this.segActiveSec);
        }
      });
      this.checkDayRollover();
    } catch (err) {
      console.error('[aggregator] flush failed', err);
    }
  }

  private mergeHeatJson(bucket: number, exe: string): string {
    const delta = this.heatAcc.get(`${bucket}|${exe}`);
    if (!delta) return '';
    let merged: Record<string, number> = {};
    try {
      const existing = this.db.getMouseHeatJson(bucket, exe);
      if (existing) merged = JSON.parse(existing) as Record<string, number>;
    } catch {
      merged = {};
    }
    for (let i = 0; i < delta.length; i++) {
      if (delta[i] === 0) continue;
      merged[String(i)] = (merged[String(i)] || 0) + delta[i];
    }
    return JSON.stringify(merged);
  }

  // ---------------- 日聚合 / 保留 ----------------

  private checkDayRollover(): void {
    const today = localDateStr(new Date());
    const last = this.db.getMeta('last_summary_date');
    if (!last) {
      this.db.setMeta('last_summary_date', today);
      return;
    }
    if (last === today) return;
    const start = new Date(`${last}T00:00:00`);
    const end = new Date();
    for (let d = start; d < end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      this.generateDailySummary(d);
    }
    this.db.setMeta('last_summary_date', today);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - this.config.retentionDays);
    const [cutBucket] = dayRangeBucket(cutoff);
    const [cutTs] = dayRangeUnix(cutoff);
    this.db.cleanupBefore(cutBucket, cutTs);
  }

  generateDailySummary(date: Date): void {
    const dateStr = localDateStr(date);
    const [fromB, toB] = dayRangeBucket(date);
    const [fromTs, toTs] = dayRangeUnix(date);
    const totalKeys = this.db.queryTotalKeys(fromB, toB);
    const mouse = this.db.queryMouseTotals(fromB, toB);
    const hourly = this.db.queryHourlyInput(fromB, toB);
    const apps = this.db.queryAppDurations(fromTs, toTs, 50);
    const sessions = this.db.querySessionEvents(fromTs, toTs);
    const topKeys = this.db.queryKeyCounts(fromB, toB).slice(0, 30);
    const payload = {
      date: dateStr,
      keyTotal: totalKeys,
      clicksL: mouse.clicksL,
      clicksR: mouse.clicksR,
      clicksM: mouse.clicksM,
      doubleClicks: mouse.doubleClicks,
      wheel: mouse.wheel,
      distancePx: mouse.distancePx,
      hourly,
      apps,
      sessions: sessions.map((s) => ({ type: s.type, ts: s.ts })),
      topKeys,
    };
    this.db.saveDailySummary(dateStr, JSON.stringify(payload));
  }

  // ---------------- 快照 ----------------

  snapshotLive(): LiveSnapshot {
    const now = nowUnix();
    this.advance(now);
    const keys: number[] = [];
    const clicks: number[] = [];
    const wheels: number[] = [];
    for (let i = 0; i < WINDOW_SECONDS; i++) {
      const sec = now - (WINDOW_SECONDS - 1) + i;
      const slot = sec - this.anchorSec;
      const idx = slot < 0 ? 0 : slot % WINDOW_SECONDS;
      keys.push(this.keys[idx]);
      clicks.push(this.clicks[idx]);
      wheels.push(this.wheels[idx]);
    }
    return {
      keys,
      clicks,
      wheels,
      currentApp: this.currentApp,
      currentTitle: this.currentTitle,
      track: this.recentTrack.slice(),
      recentKeys: this.recentKeys.slice(),
    };
  }

  snapshotRecentTrack(): TrackPoint[] {
    return this.recentTrack.slice();
  }

  pulsesSince(sinceMs: number): { now: number; pulses: { vk: number; ms: number }[] } {
    const now = Date.now();
    return { now, pulses: this.pulses.filter((p) => p.ms > sinceMs) };
  }

  sessionEvents(fromTs: number, toTs: number): SessionEventRow[] {
    return this.db.querySessionEvents(fromTs, toTs);
  }

  dispose(): void {
    clearInterval(this.timer);
    this.flush();
    this.closeSegment(nowUnix());
  }
}
