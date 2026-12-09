import { ReactNode, useEffect, useRef, useState } from 'react';
import { Icon, IconName } from './icons';
import { QuestionType, TYPE_LABELS, TYPE_ORDER } from '../core/types';

export function TypeBadge({ type }: { type: QuestionType }) {
  return (
    <span className={`badge type type-${type}`}>
      <i className="dot" />
      {TYPE_LABELS[type]}
    </span>
  );
}

export function Badge({ tone = 'neutral', children, icon }: { tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'accent'; children: ReactNode; icon?: IconName }) {
  return (
    <span className={`badge tone-${tone}`}>
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  footer,
  wide,
  labelId = 'dlg-title',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  labelId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={labelId} tabIndex={-1} ref={ref}>
        <header className="dialog-head">
          <h2 id={labelId}>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Đóng">
            <Icon name="x" />
          </button>
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger,
  busy,
  disabled,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      labelId="confirm-title"
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} disabled={busy || disabled} data-testid="confirm-ok">
            {busy ? 'Đang xử lý…' : confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

export function Bars({ items, total }: { items: { label: ReactNode; value: number; className?: string }[]; total: number }) {
  return (
    <ul className="bars">
      {items.map((it, i) => (
        <li key={i}>
          <span className="bar-label">{it.label}</span>
          <span className="bar-track">
            <span className={`bar-fill ${it.className ?? ''}`} style={{ width: `${total ? Math.max(it.value ? 2 : 0, (it.value / total) * 100) : 0}%` }} />
          </span>
          <span className="bar-val">{it.value}</span>
        </li>
      ))}
    </ul>
  );
}

export function TypeBars({ byType, total }: { byType: Record<QuestionType, number>; total: number }) {
  return (
    <Bars
      total={total}
      items={TYPE_ORDER.filter((t) => byType[t] > 0 || t !== 'unknown').map((t) => ({
        label: <TypeBadge type={t} />,
        value: byType[t],
        className: `fill-${t}`,
      }))}
    />
  );
}

export function useToast() {
  const [msg, setMsg] = useState<{ text: string; tone: 'good' | 'bad' } | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 5000);
    return () => clearTimeout(t);
  }, [msg]);
  const node = msg ? (
    <div className={`toast tone-${msg.tone}`} role="status" aria-live="polite" data-testid="toast">
      <Icon name={msg.tone === 'good' ? 'check' : 'alert'} size={16} />
      <span>{msg.text}</span>
    </div>
  ) : null;
  return { show: (text: string, tone: 'good' | 'bad' = 'good') => setMsg({ text, tone }), node };
}

export function Empty({ title, children, icon = 'info' }: { title: string; children?: ReactNode; icon?: IconName }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
