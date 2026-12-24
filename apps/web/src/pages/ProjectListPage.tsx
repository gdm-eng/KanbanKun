import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { NO_PROJECT_CATEGORY_LABEL, PROJECT_STATUS_LABELS, PROJECT_STATUSES, todayString, type ProjectStatus, type ProjectSummary } from '@kanbankun/shared';
import { get, useProjectCategories } from '../api.ts';
import { CategoryChip, fmtDate, fmtH, isSelectingText, Loading, ProgressBar } from '../components/ui.tsx';
import { SearchInput } from '../components/SearchInput.tsx';
import { ScheduleDiff } from '../components/Dashboard.tsx';
import { FromTemplateDialog, ProjectDialog } from './ProjectsPage.tsx';
import { StatusNote, StatusNoteDate } from '../components/StatusNote.tsx';

/** 次のマイルストーン（今いるところ）。「2/4 試作」と期日。期日を過ぎていれば赤 */
function NextMilestoneCell({ p }: { p: ProjectSummary }) {
  const m = p.next_milestone;
  if (!m) {
    return <span className="text-xs text-slate-400">{p.milestone_count ? 'すべて完了' : '—'}</span>;
  }
  const late = !!m.due_date && m.due_date < todayString();
  return (
    <div className="whitespace-nowrap">
      <div>
        <span className="mr-1 text-xs text-slate-500">{m.index}/{p.milestone_count}</span>
        <span className="font-medium">{m.name}</span>
      </div>
      <div className={`text-xs ${late ? 'font-semibold text-red-600' : 'text-slate-500'}`}>
        期日 {fmtDate(m.due_date)}
        {m.progress != null && <span className="ml-2 text-slate-500">{Math.round(m.progress)}%</span>}
      </div>
    </div>
  );
}

/** 並べ替えられる列 */
type SortKey = 'name' | 'category' | 'status' | 'next_milestone' | 'start_date' | 'end_date' | 'progress' | 'diff' | 'tasks' | 'overdue' | 'estimate_h' | 'actual_h' | 'updated_at';

/** 並べ替えに使う値。null は向きによらず末尾に置く */
const sortValue: Record<SortKey, (p: ProjectSummary, categoryOrder: Map<number, number>) => string | number | null> = {
  name: (p) => p.name,
  category: (p, order) => (p.category_id === null ? null : (order.get(p.category_id) ?? Infinity)),
  status: (p) => PROJECT_STATUSES.indexOf(p.status),
  // 次のマイルストーンの期日の近い順（期日なし・マイルストーンなしは末尾）
  next_milestone: (p) => p.next_milestone?.due_date ?? null,
  start_date: (p) => p.start_date,
  end_date: (p) => p.end_date,
  progress: (p) => p.progress,
  diff: (p) => (p.progress == null || p.planned_progress == null ? null : p.progress - p.planned_progress),
  tasks: (p) => p.task_count,
  overdue: (p) => p.overdue_count,
  estimate_h: (p) => p.estimate_h,
  actual_h: (p) => p.actual_h,
  updated_at: (p) => p.updated_at,
};

/**
 * 印刷（PDF出力）のときの紙と文字の大きさ。14列を A4 横の幅に収める。
 * ほかの画面の印刷を変えないように、この画面を開いている間だけ効かせる。
 */
const PRINT_CSS = `
@page { size: A4 landscape; margin: 10mm 8mm 12mm; @top-left { content: " "; } @bottom-right { content: counter(page) " / " counter(pages); font-size: 8pt; color: #64748b; } }
@media print {
  html { font-size: 12px; }
  .th, .td { padding-left: 4px; padding-right: 4px; }
  body { background: #fff; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
}`;

/** 状態の初期値（何も指定がないとき）: 完了以外 */
const DEFAULT_STATUSES: ProjectStatus[] = ['active', 'on_hold'];

export function ProjectListPage() {
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });
  const navigate = useNavigate();
  // 絞り込み・並べ替えは URL に持つ（その状態のまま共有できるように）
  const [search, setSearch] = useSearchParams();
  const update = (k: string, v: string | null) => {
    const next = new URLSearchParams(search);
    if (v) next.set(k, v);
    else next.delete(k);
    setSearch(next, { replace: true });
  };
  const q = search.get('q') ?? '';
  // 区分: 空はすべて、none は区分なし、数字はその区分
  const categoryParam = search.get('category') ?? '';
  const projectCategories = useProjectCategories();
  const categoryOrder = new Map((projectCategories.data ?? []).map((c, i) => [c.id, i]));
  const statusParam = search.get('status');
  const statuses = new Set<ProjectStatus>(
    statusParam === null ? DEFAULT_STATUSES : (statusParam.split(',').filter((s) => (PROJECT_STATUSES as readonly string[]).includes(s)) as ProjectStatus[]),
  );
  const sortKey = (search.get('sort') as SortKey | null) ?? 'start_date';
  const desc = search.get('dir') === 'desc';
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ProjectSummary | null>(null);
  const [fromTemplate, setFromTemplate] = useState(false);

  // PDF のファイル名は、ブラウザがページの題名から決める（Ctrl+P で印刷したときも同じ）
  useEffect(() => {
    const title = document.title;
    const before = () => {
      document.title = `プロジェクト一覧_${todayString()}`;
    };
    const after = () => {
      document.title = title;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      after();
    };
  }, []);

  const toggleStatus = (s: ProjectStatus) => {
    const n = new Set(statuses);
    if (n.has(s)) n.delete(s);
    else n.add(s);
    update('status', PROJECT_STATUSES.filter((x) => n.has(x)).join(',') || 'none');
  };
  const sortBy = (k: SortKey) => {
    const next = new URLSearchParams(search);
    next.set('sort', k);
    if (k === sortKey && !desc) next.set('dir', 'desc');
    else next.delete('dir');
    setSearch(next, { replace: true });
  };

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const value = sortValue[sortKey] ?? sortValue.start_date;
  const rows = (projects.data ?? [])
    .filter((p) => statuses.has(p.status))
    .filter((p) => !categoryParam || (categoryParam === 'none' ? p.category_id === null : String(p.category_id) === categoryParam))
    .filter((p) => words.every((w) => `${p.name} ${p.description} ${p.status_note}`.toLowerCase().includes(w)))
    .sort((a, b) => {
      const va = value(a, categoryOrder);
      const vb = value(b, categoryOrder);
      if (va === null || vb === null) return va === vb ? a.id - b.id : va === null ? 1 : -1;
      const c = typeof va === 'string' ? va.localeCompare(vb as string, 'ja') : va - (vb as number);
      return (desc ? -c : c) || a.id - b.id;
    });
  const total = projects.data?.length ?? 0;

  // 印刷したものだけを見ても、何の一覧か分かるように出す
  const conditions = [
    `状態: ${PROJECT_STATUSES.filter((s) => statuses.has(s)).map((s) => PROJECT_STATUS_LABELS[s]).join('・') || 'なし'}`,
    categoryParam && `区分: ${categoryParam === 'none' ? NO_PROJECT_CATEGORY_LABEL : (projectCategories.data?.find((c) => String(c.id) === categoryParam)?.name ?? '')}`,
    q.trim() && `検索: ${q.trim()}`,
  ].filter(Boolean);

  const th = (k: SortKey, children: string, right = false) => (
    <th key={k} className={`th whitespace-nowrap ${right ? 'text-right' : ''}`}>
      {/* ボタンの中の文字は、印刷の2ページ目以降の見出しに出ないので、印刷では文字だけにする */}
      <span className="hidden print:inline">{children}</span>
      <button className="inline-flex items-center gap-1 hover:text-slate-900 print:hidden" onClick={() => sortBy(k)}>
        {children}
        <span className="w-2 text-[10px]">{sortKey === k ? (desc ? '▼' : '▲') : ''}</span>
      </button>
    </th>
  );

  return (
    <div>
      <style>{PRINT_CSS}</style>
      <div className="mb-2 hidden items-baseline gap-4 print:flex">
        <h1 className="text-lg font-bold">プロジェクト一覧</h1>
        <span className="text-sm">{todayString().replaceAll('-', '/')} 現在</span>
        <span className="text-sm text-slate-600">{conditions.join('　')}　{rows.length}件</span>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3 print:hidden">
        <h1 className="text-lg font-bold">プロジェクト</h1>
        <SearchInput className="w-60" placeholder="名前・説明・進捗状況で検索" value={q} onChange={(v) => update('q', v)} />
        <select className="input w-auto" value={categoryParam} onChange={(e) => update('category', e.target.value)} aria-label="区分">
          <option value="">全区分</option>
          <option value="none">{NO_PROJECT_CATEGORY_LABEL}</option>
          {projectCategories.data?.filter((c) => c.active || String(c.id) === categoryParam).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="flex items-center gap-3 text-sm text-slate-600">
          {PROJECT_STATUSES.map((s) => (
            <label key={s} className="flex items-center gap-1">
              <input type="checkbox" checked={statuses.has(s)} onChange={() => toggleStatus(s)} /> {PROJECT_STATUS_LABELS[s]}
            </label>
          ))}
        </div>
        <button className="btn ml-auto" disabled={rows.length === 0} title="印刷の画面が開きます。送信先で「PDF に保存」を選びます" onClick={() => window.print()}>PDF出力</button>
        <button className="btn" onClick={() => setFromTemplate(true)}>テンプレートから作成</button>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>＋ プロジェクト</button>
      </div>
      <Loading q={projects} />
      {projects.data && (
        <>
          <p className="mb-2 text-xs text-slate-500 print:hidden">{rows.length}件 / 全{total}件　行を押すとプロジェクトを開きます。進捗状況を押すと編集、見出しを押すと並べ替えます</p>
          <div className="card overflow-x-auto print:overflow-visible print:rounded-none print:border-x-0 print:border-b-0 print:shadow-none">
            <table className="w-full min-w-[1400px] print:min-w-0">
              <thead>
                <tr>
                  {th('name', 'プロジェクト')}
                  {th('category', '区分')}
                  {th('status', '状態')}
                  {th('next_milestone', '次のマイルストーン')}
                  <th className="th whitespace-nowrap">進捗状況</th>
                  {th('start_date', '開始')}
                  {th('end_date', '終了')}
                  {th('progress', '進捗（線＝予定）')}
                  {th('diff', '予定との差')}
                  {th('tasks', '完了/タスク', true)}
                  {th('overdue', '期限超過', true)}
                  {th('estimate_h', '予定工数', true)}
                  {th('actual_h', '実績工数', true)}
                  {th('updated_at', '最終更新')}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="cursor-pointer break-inside-avoid hover:bg-slate-50" onClick={() => !isSelectingText() && navigate(`/projects/${p.id}`)}>
                    <td className="td min-w-44 max-w-80 print:min-w-32">
                      <Link className="font-medium text-blue-700 hover:underline print:text-slate-900" to={`/projects/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                      {p.description && <div className="truncate text-xs text-slate-500 print:whitespace-normal" title={p.description}>{p.description}</div>}
                      <div className="mt-1 flex gap-1 print:hidden">
                        <Link className="btn btn-sm whitespace-nowrap" to={`/projects/${p.id}?view=list`} onClick={(e) => e.stopPropagation()}>一覧</Link>
                        <Link className="btn btn-sm whitespace-nowrap" to={`/projects/${p.id}?view=gantt`} onClick={(e) => e.stopPropagation()}>ガント</Link>
                      </div>
                    </td>
                    <td className="td whitespace-nowrap">
                      {p.category_name ? <CategoryChip name={p.category_name} color={p.category_color} /> : <span className="text-xs text-slate-400">—</span>}
                    </td>
                    <td className="td whitespace-nowrap">{PROJECT_STATUS_LABELS[p.status]}</td>
                    <td className="td"><NextMilestoneCell p={p} /></td>
                    {/* ここだけは、行とは別に編集を開く */}
                    <td
                      className="td group min-w-64 max-w-md align-top text-sm hover:bg-blue-50 print:w-[32%] print:max-w-none"
                      title="押すと編集します"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isSelectingText()) setEditing(p);
                      }}
                    >
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          {p.status_note ? (
                            <>
                              <StatusNote note={p.status_note} className="line-clamp-4 print:line-clamp-none" />
                              <StatusNoteDate at={p.status_note_updated_at} />
                            </>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </div>
                        <button
                          className="shrink-0 text-slate-300 print:hidden group-hover:text-blue-700 focus-visible:text-blue-700"
                          aria-label={`${p.name} の進捗状況を編集`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditing(p);
                          }}
                        >
                          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden>
                            <path d="M2.5 13.5l.7-3L11 2.7l2.3 2.3-7.8 7.8z M9.5 4.2l2.3 2.3" />
                          </svg>
                        </button>
                      </div>
                    </td>
                    <td className="td whitespace-nowrap text-slate-600">{fmtDate(p.start_date)}</td>
                    <td className="td whitespace-nowrap text-slate-600">{fmtDate(p.end_date)}</td>
                    <td className="td"><ProgressBar value={p.progress} planned={p.planned_progress} /></td>
                    <td className="td"><ScheduleDiff p={p} /></td>
                    <td className="td text-right tabular-nums">{p.done_count}/{p.task_count}</td>
                    <td className={`td text-right tabular-nums ${p.overdue_count ? 'font-semibold text-red-600' : 'text-slate-400'}`}>{p.overdue_count}</td>
                    <td className="td text-right tabular-nums">{fmtH(p.estimate_h)}</td>
                    <td className="td text-right tabular-nums">{fmtH(p.actual_h)}</td>
                    <td className="td whitespace-nowrap text-xs text-slate-500">
                      {fmtDate(p.updated_at.slice(0, 10))}
                      {p.updated_by_name && <span className="ml-1">{p.updated_by_name}</span>}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td className="td text-center text-slate-400" colSpan={14}>条件に合うプロジェクトがありません</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
      {creating && <ProjectDialog onClose={() => setCreating(false)} />}
      {editing && <ProjectDialog project={editing} onClose={() => setEditing(null)} />}
      {fromTemplate && <FromTemplateDialog onClose={() => setFromTemplate(false)} />}
    </div>
  );
}
