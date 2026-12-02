import { useEffect, useMemo, useState } from 'react';
import { Clock, Keyboard, Mouse, MousePointerClick, Route } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { invoke } from '../api/bridge';
import type { TrendSnapshot } from '../api/types';
import { Card, EmptyState, PageHeader, StatCard } from '../components/Card';
import { Chart, baseChartOption, cssVar } from '../components/Chart';
import { Segmented } from '../components/Segmented';
import { useApp } from '../context';
import { formatDistance, formatDuration, formatNumber } from '../utils/format';

type Range = 1 | -1 | 7 | 30;

const RANGE_OPTIONS = [
  { value: 1 as Range, label: '今天' },
  { value: -1 as Range, label: '昨天' },
  { value: 7 as Range, label: '近 7 天' },
  { value: 30 as Range, label: '近 30 天' },
];

export function TrendsPage() {
  const { toast, theme } = useApp();
  const [range, setRange] = useState<Range>(7);
  const [data, setData] = useState<TrendSnapshot | null>(null);

  useEffect(() => {
    let alive = true;
    invoke<TrendSnapshot>('trends.snapshot', { range })
      .then((d) => alive && setData(d))
      .catch((e) => alive && toast(`加载趋势失败：${(e as Error).message}`, 'error'));
    return () => {
      alive = false;
    };
  }, [range]);

  const trendOption = useMemo<EChartsOption>(() => {
    const series = data?.series ?? [];
    return {
      ...baseChartOption(),
      grid: { left: 48, right: 16, top: 18, bottom: 30 },
      xAxis: {
        type: 'category',
        data: series.map((s) => s.label),
        boundaryGap: false,
        axisLine: { lineStyle: { color: cssVar('--chart-line') } },
        axisTick: { show: false },
        axisLabel: {
          color: cssVar('--chart-axis'),
          fontSize: 10,
          interval: series.length > 14 ? Math.ceil(series.length / 10) : 0,
        },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: cssVar('--chart-grid') } },
        axisLabel: { color: cssVar('--chart-axis'), fontSize: 10 },
      },
      series: [
        {
          name: '按键',
          type: 'line',
          data: series.map((s) => s.keys),
          showSymbol: series.length <= 32,
          symbolSize: 5,
          smooth: true,
          lineStyle: { width: 2, color: cssVar('--chart-primary') },
          itemStyle: { color: cssVar('--chart-primary') },
          areaStyle: { color: cssVar('--chart-area-primary') },
        },
        {
          name: '点击',
          type: 'line',
          data: series.map((s) => s.clicks),
          showSymbol: series.length <= 32,
          symbolSize: 5,
          smooth: true,
          lineStyle: { width: 2, color: cssVar('--chart-blue') },
          itemStyle: { color: cssVar('--chart-blue') },
        },
      ],
    };
  }, [data, theme]);

  const hourOption = useMemo<EChartsOption>(() => {
    const avg = data?.hourAvg ?? new Array(24).fill(0);
    return {
      ...baseChartOption(),
      grid: { left: 48, right: 14, top: 18, bottom: 30 },
      xAxis: {
        type: 'category',
        data: Array.from({ length: 24 }, (_, h) => `${h}时`),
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
          name: '分时平均输入',
          type: 'bar',
          data: avg,
          barWidth: '55%',
          itemStyle: { color: cssVar('--chart-primary'), borderRadius: [3, 3, 0, 0] },
        },
      ],
    };
  }, [data, theme]);

  const rangeLabel = RANGE_OPTIONS.find((o) => o.value === range)?.label ?? '';

  return (
    <div className="page">
      <PageHeader
        title="趋势分析"
        subtitle="按周期比较键盘、鼠标与活跃时长"
        actions={<Segmented value={range} options={RANGE_OPTIONS} onChange={setRange} />}
      />

      <div className="stat-grid">
        <StatCard
          icon={Keyboard}
          label="按键总量"
          value={formatNumber(data?.totalKeys ?? 0)}
          hint={rangeLabel}
          accent="var(--chart-blue)"
        />
        <StatCard
          icon={MousePointerClick}
          label="点击总量"
          value={formatNumber(data?.totalClicks ?? 0)}
          hint={rangeLabel}
          accent="var(--chart-purple)"
        />
        <StatCard
          icon={Clock}
          label="活跃时长"
          value={formatDuration(data?.activeSec ?? 0)}
          hint="窗口活跃累计"
          accent="var(--chart-primary)"
        />
        <StatCard
          icon={Route}
          label="鼠标移动距离"
          value={formatDistance(data?.distancePx ?? 0)}
          hint="按 96 DPI 估算"
          accent="var(--chart-orange)"
        />
        <StatCard
          icon={Mouse}
          label="滚轮圈数"
          value={`${formatNumber(data?.totalWheel ?? 0)} 圈`}
          hint={rangeLabel}
          accent="var(--chart-orange)"
        />
      </div>

      <Card
        title={data?.perDay ? '输入量趋势（按天）' : '输入量趋势（按小时）'}
        sub={rangeLabel}
        extra={
          <div className="legend">
            <span className="legend-item">
              <span className="swatch" style={{ background: 'var(--chart-primary)' }} />
              按键
            </span>
            <span className="legend-item">
              <span className="swatch" style={{ background: 'var(--chart-blue)' }} />
              点击
            </span>
          </div>
        }
      >
        <Chart option={trendOption} height={280} />
      </Card>

      <div className="grid-2">
        <Card title="应用使用排行 Top 20" sub="按累计使用时长">
          {!data?.topApps?.length ? (
            <EmptyState />
          ) : (
            <div className="page-scroll">
              <div className="list">
                {data.topApps.map((app, i) => (
                  <div className="list-row" key={app.exe}>
                    <span className="rank">{i + 1}</span>
                    <span className="row-main" title={app.exe}>
                      {app.exe}
                    </span>
                    <span className="row-sub">活跃 {formatDuration(app.activeSec)}</span>
                    <span className="row-value row-value-offset">
                      {formatDuration(app.totalSec)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card title="分时平均输入" sub="跨天均值（按键 + 点击）">
          <Chart option={hourOption} height={300} />
        </Card>
      </div>
    </div>
  );
}
