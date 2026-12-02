import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AppWindow,
  Clock3,
  Keyboard,
  MousePointerClick,
  Search,
  Share2,
} from 'lucide-react';
import { invoke } from '../api/bridge';
import type { AppDetail, AppDuration } from '../api/types';
import { Card, EmptyState, PageHeader } from '../components/Card';
import { Segmented } from '../components/Segmented';
import { useApp } from '../context';
import { formatDistance, formatDuration, formatNumber, formatUnix, truncate } from '../utils/format';

type Range = 1 | -1 | 7 | 30;

const RANGE_OPTIONS = [
  { value: 1 as Range, label: '今天' },
  { value: -1 as Range, label: '昨天' },
  { value: 7 as Range, label: '近 7 天' },
  { value: 30 as Range, label: '近 30 天' },
];

function initials(name: string): string {
  const clean = name.replace(/\.exe$/i, '').trim();
  if (!clean) return '?';
  return clean.slice(0, 2).toUpperCase();
}

/** 应用图标底色：按名称做稳定哈希，避免每次渲染变色。调色板为深色，白字对比度 ≥ 4.5:1。 */
function avatarColor(name: string): string {
  const palette = ['#0b7a5f', '#1a5fb4', '#5b4bc4', '#8a5a00', '#a83b62', '#0b7f7a', '#7a3e0a'];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}

export function AppsPage() {
  const { toast } = useApp();
  const [range, setRange] = useState<Range>(7);
  const [apps, setApps] = useState<AppDuration[]>([]);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<AppDetail | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    invoke<AppDuration[]>('apps.list', { range })
      .then((list) => {
        if (!alive) return;
        setApps(list);
        setSelected((prev) => (list.some((item) => item.exe === prev) ? prev : list[0]?.exe ?? ''));
        if (!list.length) setDetail(null);
      })
      .catch((e) => alive && toast(`加载应用列表失败：${(e as Error).message}`, 'error'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [range]);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    invoke<AppDetail>('apps.detail', { exe: selected, range })
      .then((d) => alive && setDetail(d))
      .catch((e) => alive && toast(`加载应用明细失败：${(e as Error).message}`, 'error'));
    return () => {
      alive = false;
    };
  }, [selected, range]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return apps;
    return apps.filter((item) => item.exe.toLowerCase().includes(keyword));
  }, [apps, query]);

  const totalAll = useMemo(() => apps.reduce((sum, item) => sum + item.totalSec, 0), [apps]);
  const totalActive = useMemo(() => apps.reduce((sum, item) => sum + item.activeSec, 0), [apps]);
  const totalWheel = useMemo(() => apps.reduce((sum, item) => sum + (item.wheel ?? 0), 0), [apps]);
  const maxDuration = useMemo(
    () => Math.max(...apps.map((item) => item.totalSec), 1),
    [apps],
  );
  const selectedApp = apps.find((item) => item.exe === selected) || null;
  const maxSegment = useMemo(
    () => Math.max(...(detail?.segments ?? []).map((s) => s.endTs - s.startTs), 1),
    [detail],
  );
  const maxTitle = useMemo(
    () => Math.max(...(detail?.titles ?? []).map((t) => t.totalSec), 1),
    [detail],
  );
  const maxKey = useMemo(
    () => Math.max(...(detail?.keys ?? []).map((k) => k.count), 1),
    [detail],
  );

  return (
    <div className="page apps-page">
      <PageHeader
        title="应用明细"
        subtitle="应用 → 窗口标题停留 / 使用时段 / 键鼠活动"
        actions={<Segmented value={range} options={RANGE_OPTIONS} onChange={setRange} />}
      />

      <div className="apps-summary">
        <div className="apps-summary-item">
          <AppWindow size={14} />
          <div>
            <div className="as-label">覆盖应用</div>
            <div className="as-value">{apps.length}</div>
          </div>
        </div>
        <div className="apps-summary-item">
          <Clock3 size={14} />
          <div>
            <div className="as-label">应用使用累计</div>
            <div className="as-value">{formatDuration(totalAll)}</div>
          </div>
        </div>
        <div className="apps-summary-item">
          <Activity size={14} />
          <div>
            <div className="as-label">活跃时长</div>
            <div className="as-value">{formatDuration(totalActive)}</div>
          </div>
        </div>
        <div className="apps-summary-item">
          <Share2 size={14} />
          <div>
            <div className="as-label">活跃时长占比</div>
            <div className="as-value">
              {totalAll > 0 ? `${Math.round((totalActive / totalAll) * 100)}%` : '—'}
            </div>
          </div>
        </div>
        <div className="apps-summary-item">
          <MousePointerClick size={14} />
          <div>
            <div className="as-label">滚轮圈数</div>
            <div className="as-value">{formatNumber(totalWheel)}</div>
          </div>
        </div>
      </div>

      <div className="apps-workspace">
        <aside className="apps-master card">
          <div className="apps-master-head">
            <div>
              <h3>应用列表</h3>
              <span className="apps-master-sub">
                {query ? `${filtered.length} / ${apps.length} 个匹配` : `共 ${apps.length} 个应用`}
              </span>
            </div>
            <div className="apps-search">
              <Search size={13} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索应用"
              />
            </div>
          </div>

          <div className="apps-list">
            {loading && apps.length === 0 ? (
              <EmptyState text="正在读取应用记录…" />
            ) : filtered.length === 0 ? (
              <EmptyState text={query ? '没有匹配的应用' : '该周期暂无应用记录'} />
            ) : (
              filtered.map((app) => {
                const share = totalAll > 0 ? (app.totalSec / totalAll) * 100 : 0;
                return (
                  <button
                    key={app.exe}
                    className={`app-item ${selected === app.exe ? 'active' : ''}`}
                    onClick={() => setSelected(app.exe)}
                    title={`${app.exe} · 累计 ${formatDuration(app.totalSec)} · 活跃 ${formatDuration(app.activeSec)}`}
                  >
                    <span className="app-avatar" style={{ background: avatarColor(app.exe) }}>
                      {initials(app.exe)}
                    </span>
                    <span className="app-item-main">
                      <span className="app-item-top">
                        <span className="app-item-name">{app.exe}</span>
                        <span className="app-item-dur">{formatDuration(app.totalSec)}</span>
                      </span>
                      <span className="app-item-bar">
                        <span
                          className="app-item-bar-fill"
                          style={{ width: `${Math.max(2, (app.totalSec / maxDuration) * 100)}%` }}
                        />
                      </span>
                      <span className="app-item-meta">
                        活跃 {formatDuration(app.activeSec)}
                        <span className="dot-sep">·</span>
                        {share.toFixed(1)}%
                        {app.wheel ? (
                          <>
                            <span className="dot-sep">·</span>滚轮 {formatNumber(app.wheel)}
                          </>
                        ) : null}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className="apps-detail">
          {!selectedApp ? (
            <Card>
              <EmptyState text="从左侧选择一个应用查看明细" />
            </Card>
          ) : (
            <>
              <div className="card app-hero">
                <div className="app-hero-top">
                  <span className="app-avatar lg" style={{ background: avatarColor(selectedApp.exe) }}>
                    {initials(selectedApp.exe)}
                  </span>
                  <div className="app-hero-title">
                    <h2>{selectedApp.exe}</h2>
                    <p>
                      {range === 1
                        ? '今日'
                        : range === -1
                          ? '昨日'
                          : range === 7
                            ? '近 7 天'
                            : '近 30 天'}
                      {' · '}累计 {formatDuration(detail?.totalSec ?? selectedApp.totalSec)}
                    </p>
                  </div>
                  <div className="app-hero-share">
                    <span>使用占比</span>
                    <b>
                      {totalAll > 0
                        ? `${((selectedApp.totalSec / totalAll) * 100).toFixed(1)}%`
                        : '—'}
                    </b>
                  </div>
                </div>

                <div className="app-hero-metrics">
                  <div className="app-metric">
                    <span className="am-label">活跃时长</span>
                    <span className="am-value">{formatDuration(detail?.activeSec ?? selectedApp.activeSec)}</span>
                  </div>
                  <div className="app-metric">
                    <span className="am-label">按键次数</span>
                    <span className="am-value">{formatNumber(detail?.totalKeys ?? 0)}</span>
                  </div>
                  <div className="app-metric">
                    <span className="am-label">鼠标点击</span>
                    <span className="am-value">{formatNumber(detail?.clicks ?? 0)}</span>
                  </div>
                  <div className="app-metric">
                    <span className="am-label">滚轮圈数</span>
                    <span className="am-value">{formatNumber(detail?.wheel ?? 0)}</span>
                  </div>
                  <div className="app-metric">
                    <span className="am-label">移动距离</span>
                    <span className="am-value">{formatDistance(detail?.distancePx ?? 0)}</span>
                  </div>
                  <div className="app-metric">
                    <span className="am-label">使用时段</span>
                    <span className="am-value">{detail?.segments.length ?? 0} 段</span>
                  </div>
                </div>
              </div>

              <div className="apps-detail-grid">
                <Card
                  className="span-2"
                  title="使用时段"
                  sub="按时间倒序，条形长度表示该段持续时间"
                  extra={<span className="tag">{detail?.segments.length ?? 0} 段</span>}
                >
                  {!detail?.segments?.length ? (
                    <EmptyState />
                  ) : (
                    <div className="timeline-list">
                      {detail.segments.map((s, i) => {
                        const duration = Math.max(0, s.endTs - s.startTs);
                        return (
                          <div className="timeline-item" key={`${s.startTs}-${i}`}>
                            <div className="tl-head">
                              <span className="tl-time">
                                {formatUnix(s.startTs)} ~ {formatUnix(s.endTs).slice(6)}
                              </span>
                              <span className="tl-duration">{formatDuration(duration)}</span>
                            </div>
                            <div className="tl-track">
                              <span
                                className="tl-bar"
                                style={{ width: `${Math.max(2, (duration / maxSegment) * 100)}%` }}
                              />
                            </div>
                            <div className="tl-title" title={s.title}>
                              {s.title ? truncate(s.title, 96) : '（无标题 / 已脱敏）'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>

                <Card title="窗口标题停留时长 Top 12" sub="按时长排序" extra={<span className="tag">{detail?.titles.length ?? 0} 条</span>}>
                  {!detail?.titles?.length ? (
                    <EmptyState text="暂无标题记录（可能已开启脱敏）" />
                  ) : (
                    <div className="titles-list">
                      {detail.titles.map((t, i) => (
                        <div className="title-row" key={`${t.title}-${i}`}>
                          <div className="title-row-top">
                            <span className="title-text" title={t.title}>
                              {t.title || '（无标题 / 已脱敏）'}
                            </span>
                            <span className="title-dur">{formatDuration(t.totalSec)}</span>
                          </div>
                          <div className="title-bar">
                            <span style={{ width: `${Math.max(2, (t.totalSec / maxTitle) * 100)}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card title="应用内按键 Top 12" sub="键码计数，不含输入内容">
                  {!detail?.keys?.length ? (
                    <EmptyState />
                  ) : (
                    <div className="keys-list">
                      {detail.keys.map((k, i) => (
                        <div className="key-row" key={`${k.key}-${i}`}>
                          <span className="rank">{i + 1}</span>
                          <span className="key-badge">{k.key}</span>
                          <span className="key-bar">
                            <span style={{ width: `${Math.max(2, (k.count / maxKey) * 100)}%` }} />
                          </span>
                          <span className="key-count">{formatNumber(k.count)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card title="鼠标活动" sub="仅统计该应用处于前台时的输入">
                  <div className="mouse-metrics">
                    <div className="mm-item">
                      <MousePointerClick size={15} />
                      <span className="mm-label">点击</span>
                      <span className="mm-value">{formatNumber(detail?.clicks ?? 0)}</span>
                    </div>
                    <div className="mm-item">
                      <Share2 size={15} />
                      <span className="mm-label">滚轮</span>
                      <span className="mm-value">{formatNumber(detail?.wheel ?? 0)} 圈</span>
                    </div>
                    <div className="mm-item">
                      <Activity size={15} />
                      <span className="mm-label">移动</span>
                      <span className="mm-value">{formatDistance(detail?.distancePx ?? 0)}</span>
                    </div>
                    <div className="mm-item">
                      <Keyboard size={15} />
                      <span className="mm-label">按键</span>
                      <span className="mm-value">{formatNumber(detail?.totalKeys ?? 0)} 次</span>
                    </div>
                  </div>
                  <p className="hint">
                    键鼠数据按前台应用归属；窗口切换时的短暂停留可能落在相邻应用。
                  </p>
                </Card>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
