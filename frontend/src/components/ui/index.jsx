import { useEffect, useId, useRef } from 'react';
import { Loader2, AlertCircle, Inbox, X, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { cx } from '../../lib/format.js';

// ---------- buttons ----------
const BUTTON = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:ring-indigo-300',
  secondary: 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 focus-visible:ring-slate-200',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 focus-visible:ring-rose-300',
  ghost: 'text-slate-600 hover:bg-slate-100 focus-visible:ring-slate-200',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:ring-emerald-300',
};
export function Button({ variant = 'primary', size = 'md', loading = false, icon: Icon, children, className, disabled, type = 'button', ...rest }) {
  const sizes = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2.5 text-sm';
  return (
    <button type={type} disabled={disabled || loading} className={cx('inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition focus:outline-none focus-visible:ring-4 disabled:cursor-not-allowed disabled:opacity-50', sizes, BUTTON[variant], className)} {...rest}>
      {loading ? <Loader2 size={16} className="animate-spin" /> : Icon ? <Icon size={size === 'sm' ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

// ---------- form fields ----------
export function Field({ label, error, hint, required, children, htmlFor }) {
  return (
    <div>
      {label && <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-semibold text-slate-600">{label}{required && <span className="text-rose-500"> *</span>}</label>}
      {children}
      {error ? <p className="mt-1 text-xs font-medium text-rose-600" role="alert">{error}</p> : hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}
const inputClass = (error) => cx('w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:ring-4 disabled:bg-slate-50 disabled:text-slate-500', error ? 'border-rose-300 focus:border-rose-400 focus:ring-rose-100' : 'border-slate-200 focus:border-indigo-400 focus:ring-indigo-100');

export function Input({ label, error, hint, required, className, ...rest }) {
  const id = useId();
  return <Field label={label} error={error} hint={hint} required={required} htmlFor={id}><input id={id} aria-invalid={!!error} className={cx(inputClass(error), className)} {...rest} /></Field>;
}
export function Select({ label, error, hint, required, children, className, ...rest }) {
  const id = useId();
  return <Field label={label} error={error} hint={hint} required={required} htmlFor={id}><select id={id} aria-invalid={!!error} className={cx(inputClass(error), className)} {...rest}>{children}</select></Field>;
}
export function Textarea({ label, error, hint, required, className, ...rest }) {
  const id = useId();
  return <Field label={label} error={error} hint={hint} required={required} htmlFor={id}><textarea id={id} rows={3} aria-invalid={!!error} className={cx(inputClass(error), className)} {...rest} /></Field>;
}

// ---------- layout atoms ----------
export const Card = ({ className, children, ...rest }) => <section className={cx('rounded-2xl border border-slate-200/80 bg-white shadow-sm', className)} {...rest}>{children}</section>;

export function PageHeader({ title, subtitle, eyebrow, actions }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.16em] text-indigo-600">{eyebrow}</p>}
        <h1 className="truncate text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const TONES = {
  green: 'bg-emerald-100 text-emerald-800', red: 'bg-rose-100 text-rose-800', amber: 'bg-amber-100 text-amber-800',
  blue: 'bg-sky-100 text-sky-800', slate: 'bg-slate-100 text-slate-700', indigo: 'bg-indigo-100 text-indigo-800',
};
export const Badge = ({ tone = 'slate', children, className, ...rest }) => <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold', TONES[tone], className)} {...rest}>{children}</span>;

const STATUS_TONE = {
  PRESENT: 'green', ABSENT: 'red', PENDING: 'amber', COMPLETED: 'green', OVERRIDDEN: 'indigo', HOLIDAY: 'blue',
  ACTIVE: 'green', INACTIVE: 'slate', SENT: 'green', FAILED: 'red', QUEUED: 'amber', CANCELLED: 'slate',
  CREATE: 'blue', OVERRIDE: 'indigo',
};
export const StatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status] || 'slate'} data-status={status}>{String(status ?? '-').replace('_', ' ')}</Badge>;

export const Spinner = ({ label = 'Loading…' }) => (
  <div className="flex items-center justify-center gap-3 py-16 text-sm text-slate-500" role="status"><Loader2 className="animate-spin" size={20} />{label}</div>
);
export const Skeleton = ({ className }) => <div className={cx('animate-pulse rounded-xl bg-slate-200/70', className)} />;

export function PageSkeleton({ rows = 4 }) {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-14" />)}
    </div>
  );
}

export function EmptyState({ title, message, action, icon: Icon = Inbox, heading: Heading = 'p' }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-3 rounded-2xl bg-slate-100 p-3 text-slate-400"><Icon size={24} /></div>
      <Heading className="font-semibold text-slate-700">{title}</Heading>
      {message && <p className="mt-1 max-w-sm text-sm text-slate-500">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-rose-100 bg-rose-50/60 px-6 py-12 text-center" role="alert">
      <AlertCircle className="mb-3 text-rose-500" size={28} />
      <p className="font-semibold text-rose-900">We couldn't load this</p>
      <p className="mt-1 max-w-md text-sm text-rose-700">{message}</p>
      {onRetry && <Button variant="secondary" className="mt-4" icon={RefreshCw} onClick={() => onRetry()}>Try again</Button>}
    </div>
  );
}

export function Alert({ tone = 'info', title, children, className, ...rest }) {
  const styles = {
    info: 'border-sky-200 bg-sky-50 text-sky-900', warning: 'border-amber-200 bg-amber-50 text-amber-900',
    error: 'border-rose-200 bg-rose-50 text-rose-900', success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  };
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-xl border px-4 py-3 text-sm', styles[tone], className)} {...rest}>
      {title && <p className="font-semibold">{title}</p>}
      <div className={title ? 'mt-0.5' : ''}>{children}</div>
    </div>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone = 'indigo' }) {
  const bg = { indigo: 'bg-indigo-50 text-indigo-600', green: 'bg-emerald-50 text-emerald-600', red: 'bg-rose-50 text-rose-600', amber: 'bg-amber-50 text-amber-600', blue: 'bg-sky-50 text-sky-600' }[tone];
  return (
    <Card className="p-5" data-testid="stat-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
          <p className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900" data-testid="stat-value">{value}</p>
          {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
        </div>
        {Icon && <div className={cx('rounded-xl p-2.5', bg)}><Icon size={20} /></div>}
      </div>
    </Card>
  );
}

// ---------- modal / confirm ----------
export function Modal({ open, onClose, title, description, children, footer, size = 'md' }) {
  const ref = useRef(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose; // callers usually pass a new function every render; the effect below must not restart because of that
  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    const focusable = () => [...(ref.current?.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])') || [])].filter((el) => el.offsetParent !== null);
    const onKey = (e) => {
      if (e.key === 'Escape') { closeRef.current?.(); return; }
      if (e.key !== 'Tab') return;
      // keep keyboard focus inside the dialog while it is open
      const items = focusable(); if (!items.length) return;
      const first = items[0]; const last = items[items.length - 1];
      if (!ref.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    (ref.current?.querySelector('input,select,textarea') || focusable()[0])?.focus?.();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; if (opener && document.contains(opener)) opener.focus?.(); };
  }, [open]);
  if (!open) return null;
  const width = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl' }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={cx('flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl', width)}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div><h2 id={titleId} className="text-lg font-bold text-slate-900">{title}</h2>{description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}</div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={20} /></button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-6 py-4 sm:flex-row sm:justify-end">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title, message, confirmLabel = 'Confirm', tone = 'primary', loading, children }) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm"
      footer={<><Button variant="secondary" onClick={onClose} disabled={loading}>Cancel</Button><Button variant={tone} onClick={onConfirm} loading={loading}>{confirmLabel}</Button></>}>
      {message && <p className="text-sm text-slate-600">{message}</p>}
      {children}
    </Modal>
  );
}

// ---------- tables ----------
export function Table({ columns, rows, rowKey, empty, onRowClick, caption }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead><tr className="border-b border-slate-100 bg-slate-50/80">{columns.map((c) => <th key={c.key} scope="col" className={cx('whitespace-nowrap px-4 py-3 text-[11px] font-bold uppercase tracking-wider text-slate-500', c.align === 'right' && 'text-right', c.className)}>{c.header}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={columns.length}>{empty}</td></tr>}
          {rows.map((row) => (
            <tr key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined} className={cx('border-b border-slate-50 last:border-0', onRowClick && 'cursor-pointer hover:bg-slate-50/70')}>
              {columns.map((c) => <td key={c.key} className={cx('px-4 py-3 align-middle text-slate-600', c.align === 'right' && 'text-right', c.cellClass)}>{c.render ? c.render(row) : row[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ pagination, onPage }) {
  if (!pagination || pagination.totalPages <= 1) return pagination ? <p className="px-4 py-3 text-xs text-slate-500">{pagination.total} {pagination.total === 1 ? 'result' : 'results'}</p> : null;
  const { page, totalPages, total, pageSize } = pagination;
  const from = (page - 1) * pageSize + 1; const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500" data-testid="pagination">
      <span>Showing {from}-{to} of {total}</span>
      <div className="flex items-center gap-1">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft size={14} /></Button>
        <span className="px-2 font-semibold text-slate-700">Page {page} of {totalPages}</span>
        <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight size={14} /></Button>
      </div>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="mb-5 flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1" role="tablist">
      {tabs.map((t) => (
        <button key={t.value} type="button" role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={cx('whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition', value === t.value ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-800')}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Wraps the standard loading / error / content states of a data-driven section. */
export function Async({ state, children, skeleton }) {
  if (state.loading && !state.data) return skeleton || <Spinner />;
  if (state.error && !state.data) return <ErrorState message={state.error} onRetry={state.reload} />;
  return children(state.data);
}

export function Toolbar({ children }) {
  return <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:flex-wrap sm:items-end">{children}</div>;
}
