import { useEffect, type ReactNode } from 'react';
import { TASK_STATUS_LABELS, type TaskStatus } from '@kanbankun/shared';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onMouseDown={onClose}>
      <div
        className={`card my-8 w-full ${wide ? 'max-w-3xl' : 'max-w-lg'}`}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={title}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button className="text-slate-400 hover:text-slate-700" onClick={onClose} aria-label="閉じる">✕</button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function ProgressBar({ value, planned }: { value: number | null; planned?: number | null }) {
  if (value === null) return <span className="text-xs text-slate-400">—</span>;
  const behind = planned != null && value + 10 < planned;
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-2 w-28 overflow-hidden rounded bg-slate-200">
        <div className={`h-full ${behind ? 'bg-orange-500' : 'bg-blue-500'}`} style={{ width: `${value}%` }} />
        {planned != null && <div className="absolute top-0 h-full w-0.5 bg-slate-700" style={{ left: `${Math.min(planned, 99.5)}%` }} title={`予定 ${Math.round(planned)}%`} />}
      </div>
      <span className={`text-xs tabular-nums ${behind ? 'font-semibold text-orange-600' : 'text-slate-600'}`}>{Math.round(value)}%</span>
    </div>
  );
}

export const STATUS_COLORS: Record<TaskStatus, string> = {
  todo: 'bg-slate-100 text-slate-700',
  doing: 'bg-blue-100 text-blue-800',
  hold: 'bg-amber-100 text-amber-800',
  stalled: 'bg-violet-100 text-violet-800',
  done: 'bg-emerald-100 text-emerald-800',
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${STATUS_COLORS[status]}`}>{TASK_STATUS_LABELS[status]}</span>;
}

export function CategoryChip({ name, color }: { name: string | null | undefined; color: string | null | undefined }) {
  if (!name) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-600">
      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color ?? '#64748b' }} />
      {name}
    </span>
  );
}

export function WaitBadge() {
  return <span className="rounded border border-dashed border-slate-400 px-1 text-xs text-slate-500">待ち</span>;
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className ?? ''}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export function Loading({ q }: { q: { isLoading: boolean; error: Error | null } }) {
  if (q.isLoading) return <p className="text-sm text-slate-500">読み込み中…</p>;
  if (q.error) return <p className="text-sm text-red-600">読み込めませんでした: {q.error.message}</p>;
  return null;
}

export function fmtH(h: number | null | undefined) {
  if (h == null) return '—';
  return `${Math.round(h * 10) / 10}h`;
}

export function fmtDate(d: string | null | undefined) {
  if (!d) return '—';
  return d.slice(5).replace('-', '/');
}

/** 文字を選択している途中か。押すと画面を移る行で、文字をコピーしようとしたときに移らないようにする */
export const isSelectingText = () => !!window.getSelection()?.toString();
