import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export function Card({
  title,
  sub,
  extra,
  children,
  style,
  className = '',
}: {
  title?: ReactNode;
  sub?: ReactNode;
  extra?: ReactNode;
  children?: ReactNode;
  style?: React.CSSProperties;
  className?: string;
}) {
  return (
    <section className={`card ${className}`} style={style}>
      {(title || extra) && (
        <div className="card-header">
          <div>
            {title && <h3>{title}</h3>}
            {sub && <div className="card-sub" style={{ marginTop: 3 }}>{sub}</div>}
          </div>
          {extra && <div className="card-extra">{extra}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  accent = 'var(--chart-primary)',
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  accent?: string;
}) {
  return (
    <div className="card stat-card">
      <div
        className="stat-icon"
        style={{ color: accent, background: `color-mix(in srgb, ${accent} 14%, transparent)` }}
      >
        <Icon size={16} strokeWidth={2} />
      </div>
      <div className="stat-body">
        <div className="stat-label">{label}</div>
        <div className="stat-value">{value}</div>
        {hint && <div className="stat-hint">{hint}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ text = '暂无数据' }: { text?: string }) {
  return <div className="empty">{text}</div>;
}
