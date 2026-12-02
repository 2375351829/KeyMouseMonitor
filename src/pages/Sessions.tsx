import { useEffect, useState } from 'react';
import { History, Lock, Moon, Power, Sun, Unlock } from 'lucide-react';
import { invoke } from '../api/bridge';
import type { SessionsSnapshot } from '../api/types';
import { Card, EmptyState, PageHeader, StatCard } from '../components/Card';
import { useApp } from '../context';
import { formatDuration, formatUnix } from '../utils/format';

const TYPE_META: Record<string, { label: string; color: string; icon: typeof Lock }> = {
  lock: { label: '锁屏', color: 'var(--status-lock)', icon: Lock },
  unlock: { label: '解锁', color: 'var(--status-unlock)', icon: Unlock },
  boot: { label: '开机', color: 'var(--status-boot)', icon: Power },
  shutdown: { label: '关机', color: 'var(--status-shutdown)', icon: Power },
  sleep: { label: '睡眠', color: 'var(--status-sleep)', icon: Moon },
  resume: { label: '唤醒', color: 'var(--status-resume)', icon: Sun },
};

export function SessionsPage() {
  const { toast } = useApp();
  const [data, setData] = useState<SessionsSnapshot | null>(null);

  useEffect(() => {
    let alive = true;
    invoke<SessionsSnapshot>('sessions.snapshot')
      .then((d) => alive && setData(d))
      .catch((e) => alive && toast(`加载会话失败：${(e as Error).message}`, 'error'));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="page">
      <PageHeader title="会话记录" subtitle="锁屏、开关机、睡眠唤醒（近 7 天）" />

      <div className="stat-grid">
        <StatCard icon={Lock} label="今日锁屏" value={`${data?.lockToday ?? 0} 次`} accent="var(--chart-orange)" />
        <StatCard
          icon={History}
          label="近 7 天锁屏"
          value={`${data?.lockWeek ?? 0} 次`}
          accent="var(--chart-purple)"
        />
        <StatCard
          icon={Power}
          label="今日开机时间"
          value={data?.bootToday ?? '—'}
          hint="来自系统开机记录"
          accent="var(--chart-blue)"
        />
        <StatCard
          icon={Sun}
          label="近 7 天事件"
          value={`${data?.events?.length ?? 0} 条`}
          hint="近 7 天"
          accent="var(--chart-primary)"
        />
      </div>

      <Card title="时间线" sub="倒序排列，最近事件在最上方">
        {!data?.events?.length ? (
          <EmptyState text="近 7 天暂无会话事件" />
        ) : (
          <div className="session-timeline">
            {data.events.map((ev, i) => {
              const meta = TYPE_META[ev.type] ?? {
                label: ev.type,
                color: 'var(--text-tertiary)',
                icon: History,
              };
              const Icon = meta.icon;
              return (
                <div className="session-row" key={`${ev.ts}-${i}`}>
                  <span
                    className="session-icon"
                    style={{
                      color: meta.color,
                      background: `color-mix(in srgb, ${meta.color} 14%, transparent)`,
                    }}
                  >
                    <Icon size={13} />
                  </span>
                  <div className="session-main">
                    <div className="title-line">{meta.label}</div>
                    <div className="note-line">{ev.note || '系统会话事件'}</div>
                  </div>
                  <span className="session-time">{formatUnix(ev.ts, true)}</span>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <p className="hint">
        说明：锁屏与睡眠事件由 Windows 会话事件驱动；开机时间在启动时按系统运行时长推算（普通权限即可读取）。
      </p>
    </div>
  );
}
