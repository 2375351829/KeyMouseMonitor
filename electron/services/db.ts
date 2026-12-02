import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localDateStr } from './time';

export interface KeyCountRow {
  keyCode: number;
  modifiers: number;
  count: number;
}

export interface HourlyInputRow {
  hour: number;
  keyCount: number;
  clickCount: number;
}

export interface MouseTotals {
  clicksL: number;
  clicksR: number;
  clicksM: number;
  doubleClicks: number;
  wheel: number;
  distancePx: number;
}

export interface AppDuration {
  exe: string;
  totalSec: number;
  activeSec: number;
}

export interface TitleDuration {
  title: string;
  totalSec: number;
}

export interface UsageSegment {
  id: number;
  exe: string;
  title: string;
  startTs: number;
  endTs: number;
  activeSec: number;
}

export interface SessionEventRow {
  id: number;
  type: string;
  ts: number;
}

export interface ReportRow {
  id: number;
  date: string;
  period: string;
  content: string;
  createdTs: number;
}

export interface TrackSegment {
  date: string;
  minute: number;
  points: [number, number][];
}

/** SQLite 数据层：与旧版 9 张表完全一致的 schema。 */
export class DatabaseService {
  readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'monitor.db');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
      PRAGMA foreign_keys = ON;
    `);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL);
INSERT INTO schema_version(version)
    SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM schema_version);

CREATE TABLE IF NOT EXISTS key_stats(
    hour_bucket   INTEGER NOT NULL,
    key_code      INTEGER NOT NULL,
    modifiers     INTEGER NOT NULL DEFAULT 0,
    app_exe       TEXT NOT NULL DEFAULT '',
    count         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(hour_bucket, key_code, modifiers, app_exe)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS key_device_stats(
    hour_bucket   INTEGER NOT NULL,
    key_code      INTEGER NOT NULL,
    modifiers     INTEGER NOT NULL DEFAULT 0,
    app_exe       TEXT NOT NULL DEFAULT '',
    device_id     TEXT NOT NULL DEFAULT '',
    count         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(hour_bucket, key_code, modifiers, app_exe, device_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_key_device ON key_device_stats(device_id, hour_bucket);

CREATE TABLE IF NOT EXISTS mouse_stats(
    hour_bucket   INTEGER NOT NULL,
    app_exe       TEXT NOT NULL DEFAULT '',
    clicks_l      INTEGER NOT NULL DEFAULT 0,
    clicks_r      INTEGER NOT NULL DEFAULT 0,
    clicks_m      INTEGER NOT NULL DEFAULT 0,
    double_clicks INTEGER NOT NULL DEFAULT 0,
    wheel         INTEGER NOT NULL DEFAULT 0,
    distance_px   INTEGER NOT NULL DEFAULT 0,
    heat_json     TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(hour_bucket, app_exe)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS app_usage(
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    exe         TEXT NOT NULL,
    title       TEXT NOT NULL DEFAULT '',
    start_ts    INTEGER NOT NULL,
    end_ts      INTEGER NOT NULL,
    active_sec  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_usage_start ON app_usage(start_ts);
CREATE INDEX IF NOT EXISTS idx_usage_exe ON app_usage(exe, start_ts);

CREATE TABLE IF NOT EXISTS sessions(
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    type  TEXT NOT NULL,
    ts    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_ts ON sessions(ts);

CREATE TABLE IF NOT EXISTS mouse_track(
    date   TEXT NOT NULL,
    minute INTEGER NOT NULL,
    points TEXT NOT NULL,
    PRIMARY KEY(date, minute)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_track_date ON mouse_track(date);

CREATE TABLE IF NOT EXISTS daily_summary(
    date         TEXT PRIMARY KEY,
    json_payload TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reports(
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    date       TEXT NOT NULL,
    period     TEXT NOT NULL DEFAULT 'day',
    content_md TEXT NOT NULL,
    created_ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta(
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
    `);
  }

  private run(sql: string, ...params: unknown[]) {
    return this.db.prepare(sql).run(...(params as any[]));
  }

  private all<T>(sql: string, ...params: unknown[]): T[] {
    return this.db.prepare(sql).all(...(params as any[])) as T[];
  }

  private get<T>(sql: string, ...params: unknown[]): T | undefined {
    return this.db.prepare(sql).get(...(params as any[])) as T | undefined;
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  addKeyCount(hourBucket: number, keyCode: number, modifiers: number, appExe: string, delta: number): void {
    this.run(
      `INSERT INTO key_stats(hour_bucket, key_code, modifiers, app_exe, count)
       VALUES(?, ?, ?, ?, ?)
       ON CONFLICT(hour_bucket, key_code, modifiers, app_exe)
       DO UPDATE SET count = count + excluded.count;`,
      hourBucket,
      keyCode,
      modifiers,
      appExe,
      delta,
    );
  }

  addKeyDeviceCount(
    hourBucket: number,
    keyCode: number,
    modifiers: number,
    appExe: string,
    deviceId: string,
    delta: number,
  ): void {
    if (!deviceId) return;
    this.run(
      `INSERT INTO key_device_stats(hour_bucket, key_code, modifiers, app_exe, device_id, count)
       VALUES(?, ?, ?, ?, ?, ?)
       ON CONFLICT(hour_bucket, key_code, modifiers, app_exe, device_id)
       DO UPDATE SET count = count + excluded.count;`,
      hourBucket,
      keyCode,
      modifiers,
      appExe,
      deviceId,
      delta,
    );
  }

  addMouseStats(
    hourBucket: number,
    appExe: string,
    clicksL: number,
    clicksR: number,
    clicksM: number,
    doubleClicks: number,
    wheel: number,
    distancePx: number,
    heatJsonDelta: string,
  ): void {
    this.run(
      `INSERT INTO mouse_stats(hour_bucket, app_exe, clicks_l, clicks_r, clicks_m, double_clicks, wheel, distance_px, heat_json)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(hour_bucket, app_exe)
       DO UPDATE SET clicks_l = clicks_l + excluded.clicks_l,
                     clicks_r = clicks_r + excluded.clicks_r,
                     clicks_m = clicks_m + excluded.clicks_m,
                     double_clicks = double_clicks + excluded.double_clicks,
                     wheel = wheel + excluded.wheel,
                     distance_px = distance_px + excluded.distance_px,
                     heat_json = CASE WHEN excluded.heat_json <> '' THEN excluded.heat_json ELSE heat_json END;`,
      hourBucket,
      appExe,
      clicksL,
      clicksR,
      clicksM,
      doubleClicks,
      wheel,
      distancePx,
      heatJsonDelta,
    );
  }

  getMouseHeatJson(hourBucket: number, appExe: string): string | undefined {
    const row = this.get<{ heat_json: string }>(
      'SELECT heat_json FROM mouse_stats WHERE hour_bucket = ? AND app_exe = ?',
      hourBucket,
      appExe,
    );
    return row?.heat_json;
  }

  insertUsageSegment(exe: string, title: string, startTs: number, endTs: number, activeSec: number): number {
    const result = this.run(
      'INSERT INTO app_usage(exe, title, start_ts, end_ts, active_sec) VALUES(?, ?, ?, ?, ?)',
      exe,
      title,
      startTs,
      endTs,
      activeSec,
    );
    return Number(result.lastInsertRowid);
  }

  updateUsageSegment(id: number, endTs: number, activeSec: number): void {
    this.run('UPDATE app_usage SET end_ts = ?, active_sec = ? WHERE id = ?', endTs, activeSec, id);
  }

  insertSessionEvent(type: string, ts: number): void {
    this.run('INSERT INTO sessions(type, ts) VALUES(?, ?)', type.toLowerCase(), ts);
  }

  mergeTrackPoints(date: string, minute: number, points: [number, number][], maxPoints = 20): void {
    if (points.length === 0) return;
    const existing = this.get<{ points: string }>(
      'SELECT points FROM mouse_track WHERE date = ? AND minute = ?',
      date,
      minute,
    );
    const list: [number, number][] = [];
    if (existing?.points) {
      try {
        const parsed = JSON.parse(existing.points) as number[][];
        for (const p of parsed) {
          if (Array.isArray(p) && p.length >= 2) list.push([Number(p[0]), Number(p[1])]);
        }
      } catch {
        /* 损坏数据丢弃 */
      }
    }
    list.push(...points);
    const trimmed = list.slice(-maxPoints);
    this.run(
      `INSERT INTO mouse_track(date, minute, points) VALUES(?, ?, ?)
       ON CONFLICT(date, minute) DO UPDATE SET points = excluded.points;`,
      date,
      minute,
      JSON.stringify(trimmed),
    );
  }

  queryKeyCounts(fromBucket: number, toBucket: number, appExe?: string | null): KeyCountRow[] {
    const sql = appExe
      ? `SELECT key_code AS keyCode, modifiers, SUM(count) AS count FROM key_stats
         WHERE hour_bucket >= ? AND hour_bucket < ? AND app_exe = ?
         GROUP BY key_code, modifiers ORDER BY SUM(count) DESC`
      : `SELECT key_code AS keyCode, modifiers, SUM(count) AS count FROM key_stats
         WHERE hour_bucket >= ? AND hour_bucket < ?
         GROUP BY key_code, modifiers ORDER BY SUM(count) DESC`;
    return appExe
      ? this.all<KeyCountRow>(sql, fromBucket, toBucket, appExe)
      : this.all<KeyCountRow>(sql, fromBucket, toBucket);
  }

  queryKeyCountsByDevice(
    fromBucket: number,
    toBucket: number,
    deviceId: string,
    appExe?: string | null,
  ): KeyCountRow[] {
    const base = `SELECT key_code AS keyCode, modifiers, SUM(count) AS count FROM key_device_stats
      WHERE hour_bucket >= ? AND hour_bucket < ? AND device_id = ?`;
    return appExe
      ? this.all<KeyCountRow>(
          `${base} AND app_exe = ? GROUP BY key_code, modifiers ORDER BY SUM(count) DESC`,
          fromBucket,
          toBucket,
          deviceId,
          appExe,
        )
      : this.all<KeyCountRow>(
          `${base} GROUP BY key_code, modifiers ORDER BY SUM(count) DESC`,
          fromBucket,
          toBucket,
          deviceId,
        );
  }

  queryDeviceKeyTotals(fromBucket: number, toBucket: number): Array<{ deviceId: string; count: number }> {
    return this.all<{ deviceId: string; count: number }>(
      `SELECT device_id AS deviceId, SUM(count) AS count FROM key_device_stats
       WHERE hour_bucket >= ? AND hour_bucket < ?
       GROUP BY device_id ORDER BY count DESC`,
      fromBucket,
      toBucket,
    ).map((row) => ({ deviceId: row.deviceId, count: Number(row.count) || 0 }));
  }

  queryHourlyInput(fromBucket: number, toBucket: number): HourlyInputRow[] {
    const keyRows = this.all<{ hour_bucket: number; kc: number }>(
      'SELECT hour_bucket, SUM(count) AS kc FROM key_stats WHERE hour_bucket >= ? AND hour_bucket < ? GROUP BY hour_bucket',
      fromBucket,
      toBucket,
    );
    const clickRows = this.all<{ hour_bucket: number; cc: number }>(
      `SELECT hour_bucket, SUM(clicks_l + clicks_r + clicks_m) AS cc FROM mouse_stats
       WHERE hour_bucket >= ? AND hour_bucket < ? GROUP BY hour_bucket`,
      fromBucket,
      toBucket,
    );
    const map = new Map<number, HourlyInputRow>();
    for (const row of keyRows) {
      const hour = Number(row.hour_bucket) % 100;
      const item = map.get(hour) ?? { hour, keyCount: 0, clickCount: 0 };
      item.keyCount += Number(row.kc) || 0;
      map.set(hour, item);
    }
    for (const row of clickRows) {
      const hour = Number(row.hour_bucket) % 100;
      const item = map.get(hour) ?? { hour, keyCount: 0, clickCount: 0 };
      item.clickCount += Number(row.cc) || 0;
      map.set(hour, item);
    }
    return [...map.values()].sort((a, b) => a.hour - b.hour);
  }

  queryMouseHeat(fromBucket: number, toBucket: number): Record<string, number> {
    const rows = this.all<{ heat_json: string }>(
      `SELECT heat_json FROM mouse_stats
       WHERE hour_bucket >= ? AND hour_bucket < ? AND heat_json <> ''`,
      fromBucket,
      toBucket,
    );
    const merged: Record<string, number> = {};
    for (const row of rows) {
      try {
        const cells = JSON.parse(row.heat_json) as Record<string, number>;
        for (const [cell, count] of Object.entries(cells)) {
          merged[cell] = (merged[cell] || 0) + Number(count);
        }
      } catch {
        /* 跳过损坏行 */
      }
    }
    return merged;
  }

  queryMouseTotals(fromBucket: number, toBucket: number): MouseTotals {
    const row = this.get<{
      clicksL: number;
      clicksR: number;
      clicksM: number;
      doubleClicks: number;
      wheel: number;
      distancePx: number;
    }>(
      `SELECT COALESCE(SUM(clicks_l),0) AS clicksL, COALESCE(SUM(clicks_r),0) AS clicksR,
              COALESCE(SUM(clicks_m),0) AS clicksM, COALESCE(SUM(double_clicks),0) AS doubleClicks,
              COALESCE(SUM(wheel),0) AS wheel, COALESCE(SUM(distance_px),0) AS distancePx
       FROM mouse_stats WHERE hour_bucket >= ? AND hour_bucket < ?`,
      fromBucket,
      toBucket,
    );
    return {
      clicksL: Number(row?.clicksL) || 0,
      clicksR: Number(row?.clicksR) || 0,
      clicksM: Number(row?.clicksM) || 0,
      doubleClicks: Number(row?.doubleClicks) || 0,
      wheel: Number(row?.wheel) || 0,
      distancePx: Number(row?.distancePx) || 0,
    };
  }

  queryAppDurations(fromTs: number, toTs: number, limit = 20): AppDuration[] {
    return this.all<AppDuration>(
      `SELECT exe, SUM(end_ts - start_ts) AS totalSec, SUM(active_sec) AS activeSec
       FROM app_usage WHERE start_ts >= ? AND start_ts < ?
       GROUP BY exe ORDER BY totalSec DESC LIMIT ?`,
      fromTs,
      toTs,
      limit,
    ).map((row) => ({
      exe: row.exe,
      totalSec: Number(row.totalSec) || 0,
      activeSec: Number(row.activeSec) || 0,
    }));
  }

  queryTitleDurations(exe: string, fromTs: number, toTs: number, limit = 20): TitleDuration[] {
    return this.all<TitleDuration>(
      `SELECT title, SUM(end_ts - start_ts) AS totalSec FROM app_usage
       WHERE exe = ? AND start_ts >= ? AND start_ts < ?
       GROUP BY title ORDER BY totalSec DESC LIMIT ?`,
      exe,
      fromTs,
      toTs,
      limit,
    ).map((row) => ({ title: row.title, totalSec: Number(row.totalSec) || 0 }));
  }

  queryUsageSegments(exe: string | null, fromTs: number, toTs: number, limit = 500): UsageSegment[] {
    const sql = exe
      ? `SELECT id, exe, title, start_ts AS startTs, end_ts AS endTs, active_sec AS activeSec
         FROM app_usage WHERE exe = ? AND start_ts >= ? AND start_ts < ?
         ORDER BY start_ts LIMIT ?`
      : `SELECT id, exe, title, start_ts AS startTs, end_ts AS endTs, active_sec AS activeSec
         FROM app_usage WHERE start_ts >= ? AND start_ts < ?
         ORDER BY start_ts LIMIT ?`;
    const rows = exe
      ? this.all<UsageSegment>(sql, exe, fromTs, toTs, limit)
      : this.all<UsageSegment>(sql, fromTs, toTs, limit);
    return rows.map((row) => ({
      id: Number(row.id),
      exe: row.exe,
      title: row.title,
      startTs: Number(row.startTs),
      endTs: Number(row.endTs),
      activeSec: Number(row.activeSec),
    }));
  }

  querySessionEvents(fromTs: number, toTs: number): SessionEventRow[] {
    return this.all<SessionEventRow>(
      'SELECT id, type, ts FROM sessions WHERE ts >= ? AND ts < ? ORDER BY ts',
      fromTs,
      toTs,
    ).map((row) => ({ id: Number(row.id), type: row.type, ts: Number(row.ts) }));
  }

  queryTotalKeys(fromBucket: number, toBucket: number): number {
    const row = this.get<{ total: number }>(
      'SELECT COALESCE(SUM(count),0) AS total FROM key_stats WHERE hour_bucket >= ? AND hour_bucket < ?',
      fromBucket,
      toBucket,
    );
    return Number(row?.total) || 0;
  }

  queryWheelHourly(fromBucket: number, toBucket: number): Record<number, number> {
    const rows = this.all<{ hour_bucket: number; wheel: number }>(
      `SELECT hour_bucket, COALESCE(SUM(wheel),0) AS wheel FROM mouse_stats
       WHERE hour_bucket >= ? AND hour_bucket < ? GROUP BY hour_bucket`,
      fromBucket,
      toBucket,
    );
    const map: Record<number, number> = {};
    for (const row of rows) {
      const hour = Number(row.hour_bucket) % 100;
      map[hour] = (map[hour] || 0) + (Number(row.wheel) || 0);
    }
    return map;
  }

  queryWheelByApp(fromBucket: number, toBucket: number): Record<string, number> {
    const rows = this.all<{ app_exe: string; wheel: number }>(
      `SELECT app_exe, COALESCE(SUM(wheel),0) AS wheel FROM mouse_stats
       WHERE hour_bucket >= ? AND hour_bucket < ? GROUP BY app_exe`,
      fromBucket,
      toBucket,
    );
    const map: Record<string, number> = {};
    for (const row of rows) map[row.app_exe] = Number(row.wheel) || 0;
    return map;
  }

  queryMouseByApp(
    fromBucket: number,
    toBucket: number,
    appExe: string,
  ): { clicks: number; wheel: number; distancePx: number } {
    const row = this.get<{ clicks: number; wheel: number; distancePx: number }>(
      `SELECT COALESCE(SUM(clicks_l + clicks_r + clicks_m),0) AS clicks,
              COALESCE(SUM(wheel),0) AS wheel,
              COALESCE(SUM(distance_px),0) AS distancePx
       FROM mouse_stats WHERE hour_bucket >= ? AND hour_bucket < ? AND app_exe = ?`,
      fromBucket,
      toBucket,
      appExe,
    );
    return {
      clicks: Number(row?.clicks) || 0,
      wheel: Number(row?.wheel) || 0,
      distancePx: Number(row?.distancePx) || 0,
    };
  }

  queryTrack(date: string): TrackSegment[] {
    const rows = this.all<{ date: string; minute: number; points: string }>(
      'SELECT date, minute, points FROM mouse_track WHERE date = ? ORDER BY minute',
      date,
    );
    const list: TrackSegment[] = [];
    for (const row of rows) {
      try {
        const pts = JSON.parse(row.points) as number[][];
        if (!Array.isArray(pts)) continue;
        list.push({
          date: row.date,
          minute: Number(row.minute),
          points: pts
            .filter((p) => Array.isArray(p) && p.length >= 2)
            .map((p) => [Number(p[0]), Number(p[1])]),
        });
      } catch {
        /* 跳过损坏行 */
      }
    }
    return list;
  }

  saveDailySummary(date: string, jsonPayload: string): void {
    this.run(
      `INSERT INTO daily_summary(date, json_payload) VALUES(?, ?)
       ON CONFLICT(date) DO UPDATE SET json_payload = excluded.json_payload;`,
      date,
      jsonPayload,
    );
  }

  loadDailySummary(date: string): string | undefined {
    return this.get<{ json_payload: string }>('SELECT json_payload FROM daily_summary WHERE date = ?', date)?.json_payload;
  }

  saveReport(date: string, period: string, contentMd: string): number {
    // 同一 date+period 只保留最新一份，避免报告列表出现重复条目
    return this.transaction(() => {
      this.run('DELETE FROM reports WHERE date = ? AND period = ?', date, period);
      const result = this.run(
        'INSERT INTO reports(date, period, content_md, created_ts) VALUES(?, ?, ?, ?)',
        date,
        period,
        contentMd,
        Math.floor(Date.now() / 1000),
      );
      return Number(result.lastInsertRowid);
    });
  }

  queryReports(limit = 50): ReportRow[] {
    const rows = this.all<ReportRow>(
      'SELECT id, date, period, content_md AS content, created_ts AS createdTs FROM reports ORDER BY id DESC',
    ).map((row) => ({
      id: Number(row.id),
      date: row.date,
      period: row.period,
      content: row.content,
      createdTs: Number(row.createdTs),
    }));
    // 历史遗留数据可能同一 date+period 存在多行：按 id 最大保留一条
    const seen = new Set<string>();
    const deduped: ReportRow[] = [];
    for (const row of rows) {
      const key = `${row.date}|${row.period}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(row);
    }
    return deduped.slice(0, limit);
  }

  cleanupBefore(cutoffBucket: number, cutoffTs: number): number {
    return this.transaction(() => {
      let affected = 0;
      affected += Number(this.run('DELETE FROM key_stats WHERE hour_bucket < ?', cutoffBucket).changes) || 0;
      affected += Number(this.run('DELETE FROM key_device_stats WHERE hour_bucket < ?', cutoffBucket).changes) || 0;
      affected += Number(this.run('DELETE FROM mouse_stats WHERE hour_bucket < ?', cutoffBucket).changes) || 0;
      affected += Number(this.run('DELETE FROM app_usage WHERE start_ts < ?', cutoffTs).changes) || 0;
      affected += Number(this.run('DELETE FROM sessions WHERE ts < ?', cutoffTs).changes) || 0;
      affected += Number(
        this.run('DELETE FROM mouse_track WHERE date < ?', localDateStr(new Date(cutoffTs * 1000))).changes,
      ) || 0;
      return affected;
    });
  }

  wipeAllData(): void {
    this.transaction(() => {
      for (const table of ['key_stats', 'key_device_stats', 'mouse_stats', 'mouse_track', 'app_usage', 'sessions', 'daily_summary', 'reports']) {
        this.run(`DELETE FROM ${table}`);
      }
      this.run("DELETE FROM meta WHERE key = 'last_summary_date'");
    });
    this.db.exec('VACUUM');
  }

  dedupeSessionEvents(): number {
    const rows = this.all<SessionEventRow>('SELECT id, type, ts FROM sessions ORDER BY ts');
    const kept: SessionEventRow[] = [];
    for (const row of rows) {
      const duplicate = kept.some((prev) => prev.type === row.type && Math.abs(prev.ts - row.ts) < 60);
      if (!duplicate) kept.push(row);
    }
    const keepIds = new Set(kept.map((r) => r.id));
    const remove = rows.filter((r) => !keepIds.has(r.id));
    if (remove.length === 0) return 0;
    this.transaction(() => {
      for (const row of remove) this.run('DELETE FROM sessions WHERE id = ?', row.id);
    });
    return remove.length;
  }

  getMeta(key: string): string | undefined {
    return this.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value;
  }

  setMeta(key: string, value: string): void {
    this.run(
      `INSERT INTO meta(key, value) VALUES(?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
      key,
      value,
    );
  }

  getDbSizeMb(): number {
    let size = 0;
    try {
      size += fs.statSync(this.dbPath).size;
    } catch {
      /* ignore */
    }
    try {
      size += fs.statSync(`${this.dbPath}-wal`).size;
    } catch {
      /* ignore */
    }
    return Math.round((size / 1024 / 1024) * 10) / 10;
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      /* ignore */
    }
  }
}
