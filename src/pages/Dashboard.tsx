import { useEffect, useMemo, useState } from 'react';
import { Clock, Keyboard, Lock, Mouse, MousePointerClick, Monitor } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { invoke } from '../api/bridge';
import type { DashboardSnapshot, LiveSnapshot } from '../api/types';
import { Card, EmptyState, PageHeader, StatCard } from '../components/Card';
import { Chart, baseChartOption, cssVar } from '../components/Chart';
import { useApp } from '../context';
import { formatDuration, formatNumber } from '../utils/format';

/** 前后各取 radius 个点做滑动平均，抹平每秒计数的尖峰。 */
function smoothSeries(values: number[], radius = 3): number[] {
  if (values.length === 0) return values;
  return values.map((_, i) => {
    let sum = 0;
    let count = 0;
    const from = Math.max(0, i - radius);
    const to = Math.min(values.length - 1, i + radius);
    for (let j = from; j <= to; j++) {
      sum += values[j];
      count++;
    }
    return +(sum / count).toFixed(2);
  });
}

interface TrackView {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** 轨迹视野最小跨度（屏幕像素）：移动范围很小时也留出合理比例。 */
const TRACK_MIN_SPAN = 160;

/**
 * 实时输入速率：参考资源管理器的平滑滚动。
 * 数据每秒落一次，但 X 轴窗口每 250ms 前进一次；数据点时间戳固定在最近一次拉取时刻，
 * 两次拉取之间窗口持续左移，拉取时新点补到右端，避免「每秒跳一格」的顿挫感。
 */
function LiveRateChart({ live, anchor }: { live: LiveSnapshot | null; anchor: number }) {
  const { theme } = useApp();
  const [clock, setClock] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const option = useMemo<EChartsOption>(() => {
    const keys = smoothSeries(live?.keys ?? new Array(120).fill(0));
    const clicks = smoothSeries(live?.clicks ?? new Array(120).fill(0));
    const wheels = smoothSeries((live?.wheels ?? new Array(120).fill(0)).map((v) => v / 120));
    const right = Math.max(clock, anchor);
    const toPoints = (values: number[]) =>
      values.map((value, index) => [anchor - (values.length - 1 - index) * 1000, value]);
    return {
      ...baseChartOption(),
      // 实时曲线不重播动画：每 250ms 刷新一次，动画会被反复打断造成「一闪一闪」
      animation: false,
      animationDuration: 0,
      animationDurationUpdate: 0,
      grid: { left: 36, right: 36, top: 12, bottom: 22 },
      xAxis: {
        type: 'time',
        min: right - 119000,
        max: right,
        axisLine: { lineStyle: { color: cssVar('--chart-line') } },
        axisTick: { show: false },
        axisLabel: { show: false },
        splitLine: { show: false },
      },
      yAxis: [
        {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: cssVar('--chart-grid') } },
          axisLabel: { color: cssVar('--chart-axis'), fontSize: 10 },
        },
        {
          // 右轴：滚轮圈数/秒（量级小于按键点击，单独刻度）
          type: 'value',
          min: 0,
          splitLine: { show: false },
          axisLabel: { color: cssVar('--chart-orange'), fontSize: 9 },
        },
      ],
      series: [
        {
          name: '按键',
          type: 'line',
          data: toPoints(keys),
          showSymbol: false,
          smooth: 0.45,
          lineStyle: { width: 1.8, color: cssVar('--chart-blue') },
          areaStyle: { color: cssVar('--chart-area-blue') },
        },
        {
          name: '点击',
          type: 'line',
          data: toPoints(clicks),
          showSymbol: false,
          smooth: 0.45,
          lineStyle: { width: 1.8, color: cssVar('--chart-purple') },
          areaStyle: { color: cssVar('--chart-area-purple') },
        },
        {
          name: '滚轮',
          type: 'line',
          yAxisIndex: 1,
          data: toPoints(wheels),
          showSymbol: false,
          smooth: 0.45,
          lineStyle: { width: 1.4, color: cssVar('--chart-orange') },
        },
      ],
    };
  }, [live, theme, clock, anchor]);

  return <Chart option={option} height={248} />;
}

export function DashboardPage() {
  const { status, theme } = useApp();
  const [snap, setSnap] = useState<DashboardSnapshot | null>(null);
  const [live, setLive] = useState<LiveSnapshot | null>(null);
  // 最近一次实时数据的拉取时刻：与 live 同步更新，保证曲线时间锚点不落后一帧
  const [liveAnchor, setLiveAnchor] = useState(() => Date.now());
  const [trackView, setTrackView] = useState<TrackView | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const data = await invoke<DashboardSnapshot>('dashboard.snapshot');
        if (alive) setSnap(data);
      } catch {
        /* 下一轮重试 */
      }
    };
    void load();
    const timer = window.setInterval(load, 3000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const data = await invoke<LiveSnapshot>('dashboard.live');
        if (alive) {
          setLive(data);
          setLiveAnchor(Date.now());
        }
      } catch {
        /* 下一轮重试 */
      }
    };
    void load();
    const timer = window.setInterval(load, 1000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  // 轨迹视野：新轨迹扩张时立即容纳，范围缩小时逐秒渐进，避免画面来回跳
  useEffect(() => {
    const points = live?.track ?? [];
    if (points.length < 2) {
      setTrackView(null);
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const point of points) {
      const chartY = -point.y;
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, chartY);
      maxY = Math.max(maxY, chartY);
    }
    const spanX = Math.max(maxX - minX, TRACK_MIN_SPAN);
    const spanY = Math.max(maxY - minY, TRACK_MIN_SPAN);
    const padX = spanX * 0.1 + 16;
    const padY = spanY * 0.1 + 16;
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const target: TrackView = {
      x0: centerX - spanX / 2 - padX,
      x1: centerX + spanX / 2 + padX,
      y0: centerY - spanY / 2 - padY,
      y1: centerY + spanY / 2 + padY,
    };
    setTrackView((prev) => {
      if (!prev) return target;
      const mix = (from: number, to: number) => from + (to - from) * 0.35;
      return {
        // 扩张即时生效（保证新点不裁切），收缩逐秒靠近目标视野
        x0: Math.min(mix(prev.x0, target.x0), target.x0),
        x1: Math.max(mix(prev.x1, target.x1), target.x1),
        y0: Math.min(mix(prev.y0, target.y0), target.y0),
        y1: Math.max(mix(prev.y1, target.y1), target.y1),
      };
    });
  }, [live?.track]);

  /** 实时鼠标轨迹：最近 60 秒坐标连线（y 轴翻转，符合屏幕坐标系方向）。 */
  const trackOption = useMemo<EChartsOption>(() => {
    const data = (live?.track ?? []).map((p) => [p.x, -p.y]);
    return {
      ...baseChartOption(),
      animation: true,
      animationDuration: 260,
      animationDurationUpdate: 520,
      animationEasingUpdate: 'cubicOut',
      grid: { left: 8, right: 8, top: 8, bottom: 8 },
      xAxis: {
        type: 'value',
        show: false,
        ...(trackView ? { min: trackView.x0, max: trackView.x1 } : { scale: true }),
      },
      yAxis: {
        type: 'value',
        show: false,
        ...(trackView ? { min: trackView.y0, max: trackView.y1 } : { scale: true }),
      },
      series: [
        {
          type: 'line',
          data,
          showSymbol: false,
          lineStyle: { width: 1.6, color: cssVar('--chart-blue'), opacity: 0.9 },
          areaStyle: { color: cssVar('--chart-area-blue') },
        },
      ],
    };
  }, [live, theme, trackView]);

  const hourlyOption = useMemo<EChartsOption>(() => {
    const hourly = snap?.hourly ?? [];
    const labels = Array.from({ length: 24 }, (_, h) => `${h}`);
    const keys = Array.from({ length: 24 }, (_, h) => hourly.find((x) => x.hour === h)?.keyCount ?? 0);
    const clicks = Array.from({ length: 24 }, (_, h) => hourly.find((x) => x.hour === h)?.clickCount ?? 0);
    return {
      ...baseChartOption(),
      grid: { left: 46, right: 12, top: 16, bottom: 26 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: cssVar('--chart-line') } },
        axisTick: { show: false },
        axisLabel: { color: cssVar('--chart-axis'), fontSize: 10, interval: 2 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: cssVar('--chart-grid') } },
        axisLabel: { color: cssVar('--chart-axis'), fontSize: 10 },
      },
      series: [
        {
          name: '按键',
          type: 'bar',
          data: keys,
          barWidth: '48%',
          itemStyle: { color: cssVar('--chart-primary'), borderRadius: [3, 3, 0, 0] },
        },
        {
          name: '点击',
          type: 'bar',
          data: clicks,
          barWidth: '48%',
          itemStyle: { color: cssVar('--chart-blue'), opacity: 0.55, borderRadius: [3, 3, 0, 0] },
        },
      ],
    };
  }, [snap, theme]);

  const topApps = snap?.topApps ?? [];
  const today = new Date().toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
  });

  return (
    <div className="page">
      <PageHeader title="仪表盘" subtitle={`${today} · 今日实时与概览`} />

      <div className="current-app-bar">
        <Monitor size={14} />
        <span className="app-tag">前台应用</span>
        <span className="app-name">{snap?.currentApp || '—'}</span>
        <span className="app-title">{snap?.currentTitle || '等待前台窗口信息…'}</span>
      </div>

      <div className="page-section">
        <div className="section-title">
          今日统计
          <span className="section-sub">截至当前 · 每 3 秒刷新</span>
        </div>
        <div className="stat-grid">
          <StatCard
            icon={Keyboard}
            label="今日按键"
            value={formatNumber(snap?.todayKeys ?? 0)}
            hint="仅键码计数，不记录内容"
            accent="var(--chart-blue)"
          />
          <StatCard
            icon={MousePointerClick}
            label="今日点击"
            value={formatNumber(snap?.todayClicks ?? 0)}
            hint="左键 / 右键 / 中键合计"
            accent="var(--chart-purple)"
          />
          <StatCard
            icon={Clock}
            label="活跃时长"
            value={formatDuration(snap?.activeSec ?? 0)}
            hint="按窗口活跃时段累计"
            accent="var(--chart-primary)"
          />
          <StatCard
            icon={Lock}
            label="今日锁屏"
            value={`${snap?.locks ?? 0} 次`}
            hint="系统锁屏事件"
            accent="var(--chart-blue)"
          />
          <StatCard
            icon={Mouse}
            label="今日滚轮"
            value={`${formatNumber(snap?.todayWheel ?? 0)} 圈`}
            hint={`移动 ${formatNumber(snap?.todayDistancePx ?? 0)} px`}
            accent="var(--chart-orange)"
          />
        </div>
      </div>

      <div className="page-section">
        <div className="section-title">
          实时
          <span className="section-sub">最近 2 分钟 · 每秒刷新</span>
        </div>
        <div className="grid-2">
          <Card
            title="实时输入速率"
            sub="最近 120 秒 · 平滑显示"
            extra={
              <div className="legend">
                <span className="legend-item">
                  <span className="swatch" style={{ background: 'var(--chart-blue)' }} />
                  按键
                </span>
                <span className="legend-item">
                  <span className="swatch" style={{ background: 'var(--chart-purple)' }} />
                  点击
                </span>
                <span className="legend-item">
                  <span className="swatch" style={{ background: 'var(--chart-orange)' }} />
                  滚轮
                </span>
              </div>
            }
          >
            <LiveRateChart live={live} anchor={liveAnchor} />
          </Card>

          <Card title="应用使用 Top 5" sub={`${status?.paused ? '采集已暂停' : '按累计使用时长'}`}>
            {topApps.length === 0 ? (
              <EmptyState text="今天还没有应用使用记录" />
            ) : (
              <div className="list">
                {topApps.map((app, i) => (
                  <div className="list-row" key={app.exe}>
                    <span className="rank">{i + 1}</span>
                    <span className="row-main" title={app.exe}>
                      {app.exe}
                    </span>
                    <span className="row-value">{formatDuration(app.totalSec)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="grid-2-even">
          <Card
            title="实时鼠标轨迹"
            sub="最近 60 秒 · 视野自动跟随"
            extra={
              <span className="hint">
                {(live?.track?.length ?? 0) > 0 ? `${live?.track?.length ?? 0} 个采样点` : '等待鼠标移动…'}
              </span>
            }
          >
            {(live?.track?.length ?? 0) < 2 ? (
              <EmptyState text="移动鼠标即可看到实时轨迹" />
            ) : (
              <Chart option={trackOption} height={228} />
            )}
          </Card>

          <Card
            title="实时按键流"
            sub="含按键映射结果 · 原始键 → 映射后"
            extra={
              <span className="hint">
                {(live?.recentKeys?.length ?? 0) > 0 ? `最近 ${live?.recentKeys?.length ?? 0} 次` : ''}
              </span>
            }
          >
            {(live?.recentKeys?.length ?? 0) === 0 ? (
              <EmptyState text="按下键盘任意键试试" />
            ) : (
              <div className="list">
                {[...(live?.recentKeys ?? [])]
                  .slice(-10)
                  .reverse()
                  .map((k, i) => (
                    <div className="list-row" key={`${k.ts}-${i}`}>
                      <span className="row-main">
                        {k.modText ? `${k.modText}+${k.key}` : k.key}
                      </span>
                      {k.mappedText ? (
                        <span className="row-value mapped-value">→ {k.mappedText}</span>
                      ) : (
                        <span className="row-value unmapped-value">未映射</span>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <div className="page-section">
        <div className="section-title">
          分时与会话
          <span className="section-sub">24 小时分布 · 锁屏与开关机</span>
        </div>
        <div className="grid-2">
          <Card title="24 小时输入分布" sub="按键与点击分时统计">
            <Chart option={hourlyOption} height={228} />
          </Card>

          <Card title="今日会话事件" sub="锁屏、开关机与睡眠唤醒">
            <div className="list">
              <div className="list-row">
                <span className="row-main">锁屏</span>
                <span className="row-value">{snap?.locks ?? 0} 次</span>
              </div>
              <div className="list-row">
                <span className="row-main">开机</span>
                <span className="row-value">{snap?.boots ?? 0} 次</span>
              </div>
              <div className="list-row">
                <span className="row-main">事件总数</span>
                <span className="row-value">{snap?.sessionTotal ?? 0} 条</span>
              </div>
            </div>
            <p className="hint hint-block">
              锁屏与开关机来自系统会话事件；完整时间线见「会话记录」。
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
