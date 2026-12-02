import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';

/** 读取根节点 CSS 变量的当前值，供 ECharts 跟随主题配色。 */
export function cssVar(name: string, fallback = ''): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** ECharts 基线：网格、坐标轴、提示框统一玻璃风格，颜色取自当前主题变量。 */
export function baseChartOption(): EChartsOption {
  return {
    backgroundColor: 'transparent',
    animationDuration: 320,
    /** 数据更新用更长缓动，避免每秒刷新时曲线跳变。 */
    animationDurationUpdate: 600,
    animationEasingUpdate: 'cubicOut',
    textStyle: {
      fontFamily: "'HarmonyOS Sans SC', 'Microsoft YaHei UI', sans-serif",
      color: cssVar('--text-secondary', '#5d5d66'),
    },
    grid: { left: 44, right: 18, top: 24, bottom: 30, containLabel: false },
    tooltip: {
      trigger: 'axis',
      // 提示框跟随鼠标实时刷新，关闭位移过渡避免抖动/闪烁
      transitionDuration: 0,
      backgroundColor: cssVar('--chart-tooltip-bg'),
      borderColor: cssVar('--chart-tooltip-border'),
      borderWidth: 1,
      padding: [8, 12],
      textStyle: { color: cssVar('--chart-tooltip-text'), fontSize: 12 },
      axisPointer: {
        type: 'line',
        lineStyle: { color: cssVar('--chart-pointer') },
      },
    },
    xAxis: {
      type: 'category',
      axisLine: { lineStyle: { color: cssVar('--chart-line') } },
      axisTick: { show: false },
      axisLabel: { color: cssVar('--chart-axis'), fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: cssVar('--chart-grid') } },
      axisLabel: { color: cssVar('--chart-axis'), fontSize: 11 },
    },
  };
}

export function Chart({
  option,
  height = 240,
}: {
  option: EChartsOption;
  height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    // 合并更新：保留图表实例与过渡动画，避免每秒 notMerge 重建导致的闪烁
    chartRef.current?.setOption(option);
  }, [option]);

  return <div ref={ref} style={{ width: '100%', height }} />;
}
