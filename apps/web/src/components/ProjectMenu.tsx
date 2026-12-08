import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { PROJECT_STATUS_LABELS, type ProjectSummary } from '@kanbankun/shared';
import { get } from '../api.ts';
import { recentProjectIds } from '../recentProjects.ts';
import { Loading } from './ui.tsx';

const RECENT_COUNT = 5;

/** 上のメニューの「プロジェクト」の横の ▾。どの画面からでも、プロジェクトのページを直接開く */
export function ProjectMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const location = useLocation();

  // 画面を移ったら閉じる（ブラウザの「戻る」でも）
  useEffect(() => setOpen(false), [location.key]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        className={`rounded-md px-2 py-1.5 text-sm ${open ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-700/60 hover:text-white'}`}
        aria-label="プロジェクトを選んで開く"
        title="プロジェクトを選んで開く"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        ▾
      </button>
      {open && <ProjectMenuPanel onClose={() => setOpen(false)} />}
    </div>
  );
}

function ProjectMenuPanel({ onClose }: { onClose: () => void }) {
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [recentIds] = useState(recentProjectIds);

  const all = projects.data ?? [];
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  // 探しているときは、完了したプロジェクトも出す（うしろに並べる）
  const found = all
    .filter((p) => words.every((w) => p.name.toLowerCase().includes(w)))
    .sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed'));
  const recent = recentIds.flatMap((id) => all.find((p) => p.id === id) ?? []).slice(0, RECENT_COUNT);
  const others = all.filter((p) => p.status !== 'closed' && !recent.includes(p));

  const item = (p: ProjectSummary) => (
    <Link key={p.id} to={`/projects/${p.id}`} onClick={onClose} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-slate-100 focus:bg-slate-100">
      <span className="truncate" title={p.name}>{p.name}</span>
      {p.status !== 'active' && <span className="ml-auto shrink-0 text-xs text-slate-500">{PROJECT_STATUS_LABELS[p.status]}</span>}
    </Link>
  );
  const heading = (text: string) => <div className="px-3 pb-1 pt-2 text-xs font-semibold text-slate-500">{text}</div>;

  return (
    // 狭い画面では、はみ出さないように画面の幅いっぱいに出す
    <div className="card absolute left-0 z-50 mt-1 w-80 shadow-lg max-sm:fixed max-sm:inset-x-4 max-sm:w-auto">
      <div className="border-b border-slate-200 p-2">
        <input
          className="input"
          placeholder="名前で絞り込み"
          aria-label="プロジェクトを名前で絞り込み"
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            // 日本語の変換を確定する Enter では開かない
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || !searching || !found[0]) return;
            navigate(`/projects/${found[0].id}`);
            onClose();
          }}
        />
      </div>
      <div className="max-h-[60vh] overflow-y-auto pb-1">
        <Loading q={projects} />
        {projects.data &&
          (searching ? (
            <div className="pt-1">
              {found.map(item)}
              {found.length === 0 && <p className="px-3 py-2 text-sm text-slate-400">見つかりません</p>}
            </div>
          ) : (
            <>
              {recent.length > 0 && heading('最近開いたプロジェクト')}
              {recent.map(item)}
              {others.length > 0 && heading(recent.length > 0 ? 'ほかのプロジェクト' : 'プロジェクト')}
              {others.map(item)}
              {recent.length + others.length === 0 && <p className="px-3 py-2 text-sm text-slate-400">プロジェクトがありません</p>}
            </>
          ))}
      </div>
    </div>
  );
}
