import fs from 'node:fs';
import path from 'node:path';
import { DatabaseService } from './db';
import { buildMarkdownReport, rangeLabel } from './report';
import { dayRangeBucket, dayRangeUnix, localDateStr } from './time';

function escapeCsv(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** 导出 CSV / JSON / Markdown 到 data/exports。 */
export function exportData(
  db: DatabaseService,
  dataDir: string,
  from: Date,
  toExclusive: Date,
  csv: boolean,
  json: boolean,
  markdown: boolean,
): string[] {
  const exportDir = path.join(dataDir, 'exports');
  fs.mkdirSync(exportDir, { recursive: true });
  const last = new Date(toExclusive.getTime() - 24 * 3600 * 1000);
  const stamp = `${localDateStr(from).replace(/-/g, '')}-${localDateStr(last).replace(/-/g, '')}`;
  const [fromB, toB] = dayRangeBucket(from);
  const [fromTs, toTs] = dayRangeUnix(toExclusive);
  const files: string[] = [];

  if (csv) {
    const file = path.join(exportDir, `键鼠统计-${stamp}.csv`);
    const lines: string[] = ['type,bucket_or_exe,key_or_metric,count_or_value'];
    const hourly = db.queryHourlyInput(fromB, toB);
    for (const item of hourly) {
      lines.push(`hourly_keys,${item.hour},keys,${item.keyCount}`);
      lines.push(`hourly_clicks,${item.hour},clicks,${item.clickCount}`);
    }
    for (const app of db.queryAppDurations(fromTs, toTs, 1000)) {
      lines.push(`app_usage,${escapeCsv(app.exe)},total_sec,${app.totalSec}`);
      lines.push(`app_usage,${escapeCsv(app.exe)},active_sec,${app.activeSec}`);
    }
    fs.writeFileSync(file, `\uFEFF${lines.join('\n')}\n`, 'utf8');
    files.push(file);
  }

  if (json) {
    const file = path.join(exportDir, `键鼠统计-${stamp}.json`);
    const payload = {
      range: { from: localDateStr(from), to: localDateStr(last) },
      exportedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      totals: {
        keys: db.queryTotalKeys(fromB, toB),
        mouse: db.queryMouseTotals(fromB, toB),
      },
      hourly: db.queryHourlyInput(fromB, toB),
      apps: db.queryAppDurations(fromTs, toTs, 1000),
      sessions: db.querySessionEvents(fromTs, toTs),
      keyCounts: db.queryKeyCounts(fromB, toB),
    };
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
    files.push(file);
  }

  if (markdown) {
    const file = path.join(exportDir, `工作报告-${stamp}.md`);
    fs.writeFileSync(file, buildMarkdownReport(db, rangeLabel(from, toExclusive), from, toExclusive), 'utf8');
    files.push(file);
  }

  return files;
}
