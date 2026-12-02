/** 通用格式化：与 C# AnalysisRules.FormatDuration 保持一致的展示口径。 */
export function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('zh-CN');
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} 秒`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`;
}

export function formatDistance(px: number): string {
  const meters = (px / 96) * 0.0254;
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters.toFixed(0)} m`;
}

export function formatUnix(ts: number, withSeconds = false): string {
  const d = new Date(ts * 1000);
  const pad = (v: number) => String(v).padStart(2, '0');
  const base = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return withSeconds ? `${base}:${pad(d.getSeconds())}` : base;
}

export function formatTimeOnly(ts: number): string {
  const d = new Date(ts * 1000);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function truncate(text: string, len = 42): string {
  return text.length <= len ? text : `${text.slice(0, len)}…`;
}

export function periodText(period: string): string {
  if (period === 'week') return '周报';
  if (period === 'month') return '月报';
  return '日报';
}

export const heatColor = (ratio: number): string => {
  const r = Math.min(1, Math.max(0, ratio));
  if (r <= 0) return 'rgba(255,255,255,0.05)';
  if (r < 0.33) {
    const t = r / 0.33;
    const g = Math.round(0x66 + (0xc8 - 0x66) * t);
    return `rgb(0, ${g}, 204)`;
  }
  if (r < 0.66) {
    const t = (r - 0.33) / 0.33;
    const red = Math.round(0xff * t);
    const g = Math.round(0xc8 + (0xd0 - 0xc8) * t);
    const b = Math.round(0xcc + (0x50 - 0xcc) * t);
    return `rgb(${red}, ${g}, ${b})`;
  }
  const t = (r - 0.66) / 0.34;
  const g = Math.round(0xd0 + (0x45 - 0xd0) * t);
  const b = Math.round(0x50 + (0x40 - 0x50) * t);
  return `rgb(255, ${g}, ${b})`;
};
