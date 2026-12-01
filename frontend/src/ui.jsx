import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X, CircleCheck, TriangleAlert, Info, Inbox } from 'lucide-react';
import { errMsg } from './api.js';

export const STATUSES = ['Pending', 'Assigned', 'In Progress', 'Information Requested', 'Awaiting Restaurant Response', 'Under Review', 'Escalated', 'Resolved', 'Rejected'];
export const CATEGORIES = ['Hygiene', 'Adulteration', 'Mislabeling', 'Foreign-Object', 'Service', 'Unclassified'];
export const fmtDate = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '-');
export const fmtDay = (d) => (d ? new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '-');
export const cx = (...a) => a.filter(Boolean).join(' ');
export const isOverdue = (c) => c.slaDeadline && !['Resolved', 'Rejected'].includes(c.status) && new Date(c.slaDeadline) < new Date();

/* ---------- data fetching ---------- */
export function useFetch(fn, deps = []) {
  const [state, set] = useState({ data: null, loading: true, error: null });
  const seq = useRef(0);
  const run = useCallback(async () => {
    const id = ++seq.current; set((s) => ({ ...s, loading: true, error: null }));
    try { const data = await fn(); if (id === seq.current) set({ data, loading: false, error: null }); }
    catch (e) { if (id === seq.current) set({ data: null, loading: false, error: errMsg(e) }); }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run };
}
export function useDebounced(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/* ---------- toasts ---------- */
const ToastCtx = createContext({ push: () => {} });
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, type = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setItems((l) => [...l.slice(-3), { id, message, type }]);
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), 5000);
  }, []);
  const api = { push, success: (m) => push(m, 'success'), error: (m) => push(m, 'error'), info: (m) => push(m, 'info') };
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`}>
            {t.type === 'success' ? <CircleCheck size={18} /> : t.type === 'error' ? <TriangleAlert size={18} /> : <Info size={18} />}
            <span>{t.message}</span>
            <button className="icon-btn" aria-label="Dismiss" onClick={() => setItems((l) => l.filter((x) => x.id !== t.id))}><X size={16} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- primitives ---------- */
export function Button({ variant = 'primary', size, loading, icon: Icon, children, className, ...p }) {
  return (
    <button className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', className)} disabled={loading || p.disabled} {...p}>
      {loading ? <span className="spinner spinner-sm" aria-hidden="true" /> : Icon ? <Icon size={16} aria-hidden="true" /> : null}{children}
    </button>
  );
}
export function Field({ label, error, hint, children, id }) {
  return (
    <div className={cx('field', error && 'has-error')}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <small className="hint">{hint}</small>}
      {error && <small className="err" role="alert">{error}</small>}
    </div>
  );
}
export const Card = ({ title, actions, children, className, pad = true }) => (
  <section className={cx('card', className)}>
    {(title || actions) && <header className="card-h"><h2>{title}</h2><div className="card-actions">{actions}</div></header>}
    <div className={pad ? 'card-b' : undefined}>{children}</div>
  </section>
);
export const PageHeader = ({ title, subtitle, actions }) => (
  <div className="page-h"><div><h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div><div className="page-actions">{actions}</div></div>
);
export const Stat = ({ label, value, tone, icon: Icon, sub }) => (
  <div className={cx('stat', tone && `stat-${tone}`)}>
    {Icon && <span className="stat-ic"><Icon size={20} aria-hidden="true" /></span>}
    <div><div className="stat-v">{value ?? '-'}</div><div className="stat-l">{label}</div>{sub && <div className="stat-s">{sub}</div>}</div>
  </div>
);
const SLUG = (s) => String(s).toLowerCase().replace(/\s+/g, '-');
export const StatusBadge = ({ status }) => <span className={`badge st-${SLUG(status)}`}>{status}</span>;
export const PriorityBadge = ({ priority, emergency }) => <span className={`badge pr-${priority}`} title={emergency ? 'Emergency override' : undefined}>P{priority}{emergency ? ' ⚡' : ''}</span>;
export const Spinner = ({ label = 'Loading' }) => <div className="center-pad" role="status"><span className="spinner" /><span className="sr-only">{label}</span></div>;
export function Skeleton({ rows = 5 }) {
  return <div className="skeleton-wrap" aria-hidden="true">{Array.from({ length: rows }).map((_, i) => <div key={i} className="skeleton" style={{ width: `${95 - ((i * 13) % 35)}%` }} />)}</div>;
}
export const Empty = ({ title = 'Nothing here yet', children, icon: Icon = Inbox }) => (
  <div className="empty"><Icon size={36} aria-hidden="true" /><h3>{title}</h3>{children && <p className="muted">{children}</p>}</div>
);
export const ErrorBox = ({ message, onRetry }) => (
  <div className="alert alert-error" role="alert"><TriangleAlert size={18} /><span>{message}</span>{onRetry && <Button variant="ghost" size="sm" onClick={onRetry}>Retry</Button>}</div>
);
export const Alert = ({ type = 'info', children }) => <div className={`alert alert-${type}`} role={type === 'error' ? 'alert' : 'status'}>{type === 'error' ? <TriangleAlert size={18} /> : type === 'success' ? <CircleCheck size={18} /> : <Info size={18} />}<span>{children}</span></div>;

export function Pagination({ page, pages, total, onPage }) {
  if (!total) return null;
  return (
    <nav className="pager" aria-label="Pagination">
      <span className="muted">{total} result{total === 1 ? '' : 's'}</span>
      <div>
        <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <span className="pager-n">Page {page} of {pages}</span>
        <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </nav>
  );
}

/* ---------- modal & confirm ---------- */
export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('input,select,textarea,button:not(.modal-x)')?.focus();
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'modal-wide')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header><h2>{title}</h2><button className="icon-btn modal-x" aria-label="Close dialog" onClick={onClose}><X size={18} /></button></header>
        <div className="modal-b">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}
export function ConfirmDialog({ title, message, confirmLabel = 'Confirm', danger, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const go = async () => { setBusy(true); try { await onConfirm(); onClose(); } catch (e) { toast.error(errMsg(e)); setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={go}>{confirmLabel}</Button></>}>
      <p>{message}</p>
    </Modal>
  );
}
