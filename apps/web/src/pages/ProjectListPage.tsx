import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { NO_PROJECT_CATEGORY_LABEL, PROJECT_STATUS_LABELS, PROJECT_STATUSES, type ProjectStatus, type ProjectSummary } from '@kanbankun/shared';
import { get, useProjectCategories } from '../api.ts';
import { CategoryChip, fmtDate, fmtH, Loading, ProgressBar } from '../components/ui.tsx';
import { ScheduleDiff } from '../components/Dashboard.tsx';
import { FromTemplateDialog, ProjectDialog } from './ProjectsPage.tsx';

/** 並べ替えられる列 */
type SortKey = 'name' | 'category' | 'status' | 'start_date' | 'end_date' | 'progress' | 'diff' | 'tasks' | 'overdue' | 'estimate_h' | 'actual_h' | 'updated_at';

/** 並べ替えに使う値。null は向きによらず末尾に置く */
const sortValue: Record<SortKey, (p: ProjectSummary, categoryOrder: Map<number, number>) => string | number | null> = {
  name: (p) => p.name,
  category: (p, order) => (p.category_id === null ? null : (order.get(p.category_id) ?? Infinity)),
  status: (p) => PROJECT_STATUSES.indexOf(p.status),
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

/** 状態の初期値（何も指定がないとき）: 完了以外 */
const DEFAULT_STATUSES: ProjectStatus[] = ['active', 'on_hold'];

export function ProjectListPage() {
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });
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
    .filter((p) => words.every((w) => `${p.name} ${p.description}`.toLowerCase().includes(w)))
    .sort((a, b) => {
      const va = value(a, categoryOrder);
      const vb = value(b, categoryOrder);
      if (va === null || vb === null) return va === vb ? a.id - b.id : va === null ? 1 : -1;
      const c = typeof va === 'string' ? va.localeCompare(vb as string, 'ja') : va - (vb as number);
      return (desc ? -c : c) || a.id - b.id;
    });
  const total = projects.data?.length ?? 0;

  const th = (k: SortKey, children: string, right = false) => (
    <th key={k} className={`th whitespace-nowrap ${right ? 'text-right' : ''}`}>
      <button className="inline-flex items-center gap-1 hover:text-slate-900" onClick={() => sortBy(k)}>
        {children}
        <span className="w-2 text-[10px]">{sortKey === k ? (desc ? '▼' : '▲') : ''}</span>
      </button>
    </th>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">プロジェクト</h1>
        <input className="input w-60" placeholder="名前・説明で検索" value={q} onChange={(e) => update('q', e.target.value)} />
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
        <button className="btn ml-auto" onClick={() => setFromTemplate(true)}>テンプレートから作成</button>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>＋ プロジェクト</button>
      </div>
      <Loading q={projects} />
      {projects.data && (
        <>
          <p className="mb-2 text-xs text-slate-500">{rows.length}件 / 全{total}件　行を押すと編集、名前を押すと詳細を開きます。見出しを押すと並べ替えます</p>
          <div className="card overflow-x-auto">
            <table className="w-full min-w-[1000px]">
              <thead>
                <tr>
                  {th('name', 'プロジェクト')}
                  {th('category', '区分')}
                  {th('status', '状態')}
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
                  <tr key={p.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setEditing(p)}>
                    <td className="td max-w-80">
                      <Link className="font-medium text-blue-700 hover:underline" to={`/projects/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                      {p.description && <div className="truncate text-xs text-slate-500" title={p.description}>{p.description}</div>}
                    </td>
                    <td className="td whitespace-nowrap">
                      {p.category_name ? <CategoryChip name={p.category_name} color={p.category_color} /> : <span className="text-xs text-slate-400">—</span>}
                    </td>
                    <td className="td whitespace-nowrap">{PROJECT_STATUS_LABELS[p.status]}</td>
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
                  <tr><td className="td text-center text-slate-400" colSpan={12}>条件に合うプロジェクトがありません</td></tr>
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
