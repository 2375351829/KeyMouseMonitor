import { Fragment, useEffect, useState } from 'react';
import { Download, FileText, Sparkles } from 'lucide-react';
import { invoke } from '../api/bridge';
import type { GeneratedReport, ReportItem, SettingsData } from '../api/types';
import { Card, EmptyState, PageHeader } from '../components/Card';
import { MarkdownReport } from '../components/MarkdownReport';
import { Segmented } from '../components/Segmented';
import type { SegmentOption } from '../components/Segmented';
import { useApp } from '../context';
import { formatUnix, periodText } from '../utils/format';

type Period = 'day' | 'week' | 'month';
type ReportFilter = 'all' | Period;

interface CurrentReport {
  label: string;
  period: string;
  markdown: string;
}

/** 单个摘要值的展示文本：数组用顿号连接，对象转 JSON，空值显示占位符。 */
function formatSummaryValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) return value.map((item) => formatSummaryValue(item)).join('、');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** 把脱敏摘要解析成键值对；顶层不是对象或解析失败时返回 null，交给调用方回退展示。 */
function parseSummary(raw: string): Array<[string, string]> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return Object.entries(parsed).map(([key, value]) => [key, formatSummaryValue(value)]);
  } catch {
    return null;
  }
}

export function ReportsPage() {
  const { toast, status } = useApp();
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [current, setCurrent] = useState<CurrentReport | null>(null);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [fromHistory, setFromHistory] = useState(false);
  const [aiSummary, setAiSummary] = useState('');
  const [filter, setFilter] = useState<ReportFilter>('all');
  const [busy, setBusy] = useState('');
  const [aiEnabled, setAiEnabled] = useState(false);

  const loadList = async () => {
    try {
      setReports(await invoke<ReportItem[]>('reports.list'));
    } catch (e) {
      toast(`加载报告列表失败：${(e as Error).message}`, 'error');
    }
  };

  useEffect(() => {
    void loadList();
    invoke<SettingsData>('settings.get')
      .then((s) => setAiEnabled(s.aiEnabled))
      .catch(() => setAiEnabled(false));
  }, []);

  const generate = async (period: Period) => {
    setBusy(period);
    try {
      const result = await invoke<GeneratedReport>('reports.generate', { period });
      setCurrent({ label: result.label, period: result.period, markdown: result.markdown });
      setAiSummary(result.aiSummary || '');
      setCurrentId(null);
      setFromHistory(false);
      await loadList();
      toast('报告已生成（本地规则引擎）', 'ok');
    } catch (e) {
      toast(`生成失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy('');
    }
  };

  const openHistory = (r: ReportItem) => {
    setCurrent({ label: r.date, period: r.period, markdown: r.content });
    setCurrentId(r.id);
    setFromHistory(true);
    setAiSummary('');
  };

  const askAi = async () => {
    if (!current || !aiSummary) return;
    setBusy('ai');
    try {
      const result = await invoke<{ markdown: string }>('reports.ai', {
        label: current.label,
        period: current.period,
        markdown: current.markdown,
        summary: aiSummary,
      });
      setCurrent((prev) => (prev ? { ...prev, markdown: result.markdown } : prev));
      await loadList();
      toast('AI 建议已并入报告', 'ok');
    } catch (e) {
      toast(`AI 分析失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy('');
    }
  };

  const exportMd = async () => {
    if (!current) return;
    try {
      const result = await invoke<{ path: string }>('reports.export', {
        label: current.label,
        markdown: current.markdown,
      });
      toast(`已导出：${result.path}`, 'ok');
    } catch (e) {
      toast(`导出失败：${(e as Error).message}`, 'error');
    }
  };

  const countOf = (period: Period) => reports.filter((r) => r.period === period).length;
  const filterOptions: SegmentOption<ReportFilter>[] = [
    { value: 'all', label: `全部 ${reports.length}` },
    { value: 'day', label: `日报 ${countOf('day')}` },
    { value: 'week', label: `周报 ${countOf('week')}` },
    { value: 'month', label: `月报 ${countOf('month')}` },
  ];
  const filtered = filter === 'all' ? reports : reports.filter((r) => r.period === filter);
  const aiVisible = aiEnabled || !!status?.aiEnabled;
  const aiSummaryEntries = aiSummary ? parseSummary(aiSummary) : null;

  return (
    <div className="page">
      <PageHeader
        title="分析报告"
        subtitle="本地规则引擎生成日报 / 周报 / 月报，AI 深度建议可选"
        actions={
          <>
            <button className="btn btn-secondary" disabled={!!busy} onClick={() => generate('day')}>
              <FileText size={14} /> {busy === 'day' ? '生成中…' : '生成日报'}
            </button>
            <button className="btn btn-secondary" disabled={!!busy} onClick={() => generate('week')}>
              {busy === 'week' ? '生成中…' : '生成周报'}
            </button>
            <button className="btn btn-secondary" disabled={!!busy} onClick={() => generate('month')}>
              {busy === 'month' ? '生成中…' : '生成月报'}
            </button>
          </>
        }
      />

      <div className="report-shell">
        <Card
          title={current?.label ?? '报告内容'}
          sub={
            current
              ? `${periodText(current.period)} · ${fromHistory ? '归档' : '本地生成'}`
              : undefined
          }
          extra={
            current && (
              <button className="btn btn-ghost btn-sm" onClick={exportMd}>
                <Download size={13} /> 导出 .md
              </button>
            )
          }
        >
          {busy && busy !== 'ai' ? (
            <EmptyState text="正在分析数据…" />
          ) : current ? (
            <div className="report-doc">
              <MarkdownReport markdown={current.markdown} />
            </div>
          ) : (
            <EmptyState text="选择周期生成报告，或从右侧归档打开历史报告" />
          )}
        </Card>

        <div className="report-side">
          <Card title="报告归档" sub={`共 ${reports.length} 份`}>
            <div className="report-archive-toolbar">
              <Segmented value={filter} options={filterOptions} onChange={setFilter} />
              <div className="report-archive-hint">筛选仅作用于归档列表</div>
            </div>
            {filtered.length === 0 ? (
              <EmptyState text="该类型暂无报告" />
            ) : (
              <div className="report-archive">
                {filtered.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className={`report-history-item${currentId === r.id ? ' active' : ''}`}
                    onClick={() => openHistory(r)}
                  >
                    <span className="report-history-main">
                      <span className="report-history-date">{r.date}</span>
                      <span className="report-type-chip">{r.periodText}</span>
                    </span>
                    <span className="report-history-time">{formatUnix(r.createdTs)}</span>
                  </button>
                ))}
              </div>
            )}
          </Card>

          {aiVisible && (
            <Card
              title={
                <>
                  <Sparkles size={14} style={{ color: 'var(--chart-purple)' }} /> AI 深度建议
                </>
              }
              sub={current && aiSummary ? '仅发送脱敏统计摘要，发送前请核对' : undefined}
            >
              {!current ? (
                <EmptyState text="生成报告后可请求 AI 建议" />
              ) : aiSummary ? (
                <>
                  <div className="report-ai-kv-title">脱敏统计摘要</div>
                  {aiSummaryEntries ? (
                    <dl className="report-ai-kv">
                      {aiSummaryEntries.map(([key, value]) => (
                        <Fragment key={key}>
                          <dt>{key}</dt>
                          <dd>{value}</dd>
                        </Fragment>
                      ))}
                    </dl>
                  ) : (
                    <pre className="report-ai-summary">{aiSummary}</pre>
                  )}
                  <div className="report-ai-actions">
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={!!busy}
                      onClick={askAi}
                    >
                      <Sparkles size={13} />
                      {busy === 'ai' ? '分析中…' : '发送 AI 分析'}
                    </button>
                  </div>
                </>
              ) : (
                <p className="report-empty">
                  归档报告不携带脱敏摘要，如需 AI 建议请重新生成当期报告。
                </p>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
