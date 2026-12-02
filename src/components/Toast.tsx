import { createPortal } from 'react-dom';

export interface ToastItem {
  id: number;
  message: string;
  kind: 'ok' | 'error' | 'info';
}

export function ToastStack({ items }: { items: ToastItem[] }) {
  return createPortal(
    <div className="toast-stack">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.message}
        </div>
      ))}
    </div>,
    document.body,
  );
}
