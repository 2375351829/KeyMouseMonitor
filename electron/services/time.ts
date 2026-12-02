/** 时间工具：与旧版 C# TimeUtil 保持相同口径（本地时区）。 */

export function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

/** 小时桶：yyyyMMddHH（数值）。 */
export function hourBucket(date: Date): number {
  return (
    date.getFullYear() * 1_000_000 +
    (date.getMonth() + 1) * 10_000 +
    date.getDate() * 100 +
    date.getHours()
  );
}

export function hourBucketOfUnix(unixSec: number): number {
  return hourBucket(new Date(unixSec * 1000));
}

export function nowHourBucket(): number {
  return hourBucket(new Date());
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

/** 某天 0 点与次日 0 点的 Unix 秒。 */
export function dayRangeUnix(date: Date): [number, number] {
  const from = startOfDay(date);
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1, 0, 0, 0, 0);
  return [Math.floor(from.getTime() / 1000), Math.floor(to.getTime() / 1000)];
}

/** 某天 0 点与次日 0 点的小时桶。 */
export function dayRangeBucket(date: Date): [number, number] {
  const from = startOfDay(date);
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1, 0, 0, 0, 0);
  return [hourBucket(from), hourBucket(to)];
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 0, 0, 0, 0);
}

export function localDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalDate(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

export function formatTime(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`;
}

/** 本地日期偏移：-1 昨天，7 近七天，30 近三十天，其他今天。 */
export function rangeOfDays(range: number): [Date, Date] {
  const today = new Date();
  switch (range) {
    case -1:
      return [addDays(today, -1), addDays(today, 0)];
    case 7:
      return [addDays(today, -6), addDays(today, 1)];
    case 30:
      return [addDays(today, -29), addDays(today, 1)];
    default:
      return [addDays(today, 0), addDays(today, 1)];
  }
}
