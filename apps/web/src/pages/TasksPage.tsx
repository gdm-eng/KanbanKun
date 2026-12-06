import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { isOverdue, NO_GROUP_LABEL, NO_PROJECT_LABEL, todayString, UNASSIGNED_LABEL, type Group, type TaskRow, type User } from '@kanbankun/shared';
import { get, useGroups, useUsers } from '../api.ts';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { exportUrl } from '../components/ExportDialog.tsx';
import { TaskFilterBar, useTaskFilters } from '../components/TaskFilters.tsx';
import { CategoryChip, fmtDate, fmtH, Loading, StatusBadge, WaitBadge } from '../components/ui.tsx';

/** 一覧の区切り方。なし / 担当者のグループごと / 担当者ごと */
type SectionMode = 'none' | 'group' | 'person';
const SECTION_LABELS: Record<SectionMode, string> = { none: 'なし', group: 'グループ', person: '担当者' };
const SECTION_KEY = 'taskListSections';

function useSectionMode() {
  const [mode, setMode] = useState<SectionMode>(() => {
    try {
      const v = localStorage.getItem(SECTION_KEY);
      return v === 'group' || v === 'person' ? v : 'none';
    } catch {
      return 'none';
    }
  });
  const change = (v: SectionMode) => {
    setMode(v);
    try {
      localStorage.setItem(SECTION_KEY, v);
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [mode, change] as const;
}

interface Section {
  key: string;
  label: string;
  sub?: string;
  color?: string;
  tasks: TaskRow[];
}

/**
 * タスクを区切りごとに分ける（区切りの中は一覧の並び＝期限順のまま）。
 * グループ: グループの並び順 → グループなし → 未割当。担当者: グループの並び順 → 名前順、最後に未割当。
 */
function buildSections(mode: SectionMode, tasks: TaskRow[], users: User[], groups: Group[]): Section[] {
  if (mode === 'none') return [{ key: 'all', label: '', tasks }];
  const groupIndex = (id: number | null) => {
    const i = groups.findIndex((g) => g.id === id);
    return i < 0 ? groups.length : i;
  };
  const byKey = new Map<string, TaskRow[]>();
  const keyOf = (t: TaskRow) =>
    t.assignee_id === null ? 'u' : mode === 'person' ? `p${t.assignee_id}` : t.assignee_group_id === null ? 'g0' : `g${t.assignee_group_id}`;
  for (const t of tasks) byKey.set(keyOf(t), [...(byKey.get(keyOf(t)) ?? []), t]);

  let heads: Omit<Section, 'tasks'>[];
  if (mode === 'group') {
    heads = [...groups.map((g) => ({ key: `g${g.id}`, label: g.name, color: g.color })), { key: 'g0', label: NO_GROUP_LABEL }];
  } else {
    heads = [...users]
      .sort((a, b) => groupIndex(a.group_id) - groupIndex(b.group_id) || a.name.localeCompare(b.name, 'ja'))
      .map((u) => {
        const g = groups.find((x) => x.id === u.group_id);
        return { key: `p${u.id}`, label: u.name, sub: g?.name ?? NO_GROUP_LABEL, color: g?.color };
      });
  }
  heads.push({ key: 'u', label: UNASSIGNED_LABEL });
  return heads.filter((h) => byKey.has(h.key)).map((h) => ({ ...h, tasks: byKey.get(h.key)! }));
}

const sumHours = (ts: TaskRow[]) => {
  const work = ts.filter((t) => t.kind === 'work');
  return { est: work.reduce((s, t) => s + (t.estimate_h ?? 0), 0), act: work.reduce((s, t) => s + t.actual_h, 0) };
};

export function TasksPage() {
  const { query } = useTaskFilters();
  const tasks = useQuery({ queryKey: ['tasks', query], queryFn: () => get<TaskRow[]>(`/tasks?${query}`) });
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [mode, setMode] = useSectionMode();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const users = useUsers();
  const groups = useGroups();
  const today = todayString();

  const { est: totalEst, act: totalAct } = sumHours(tasks.data ?? []);
  const sections = buildSections(mode, tasks.data ?? [], users.data ?? [], groups.data ?? []);
  const toggle = (k: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const taskRow = (t: TaskRow) => (
    <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setEditing(t)}>
      <td className="td text-slate-600">
        {t.project_id === null ? (
          <span className="text-slate-400">{NO_PROJECT_LABEL}</span>
        ) : (
          <>
            <Link to={`/projects/${t.project_id}`} className="text-blue-700 hover:underline" onClick={(e) => e.stopPropagation()}>{t.project_name}</Link>
            <span className="text-slate-400"> / </span>{t.milestone_name}
          </>
        )}
      </td>
      <td className="td">
        <span className="flex items-center gap-1.5">{t.kind === 'wait' && <WaitBadge />}{t.name}</span>
      </td>
      <td className="td"><StatusBadge status={t.status} /></td>
      <td className="td">{t.assignee_name ?? <span className="text-slate-400">{UNASSIGNED_LABEL}</span>}</td>
      <td className="td"><CategoryChip name={t.category_name} color={t.category_color} /></td>
      <td className="td tabular-nums">{fmtDate(t.start_date)}</td>
      <td className={`td tabular-nums ${isOverdue(t, today) ? 'font-semibold text-red-600' : ''}`}>{fmtDate(t.due_date)}</td>
      <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : `${t.status === 'done' ? 100 : t.progress}%`}</td>
      <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : fmtH(t.estimate_h)}</td>
      <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : fmtH(t.actual_h)}</td>
    </tr>
  );

  const sectionHeader = (s: Section) => {
    const { est, act } = sumHours(s.tasks);
    const overdue = s.tasks.filter((t) => isOverdue(t, today)).length;
    const isCollapsed = collapsed.has(s.key);
    return (
      <tr key={`h-${s.key}`} className="cursor-pointer bg-slate-100 hover:bg-slate-200" onClick={() => toggle(s.key)}>
        <td className="td" colSpan={7}>
          <span className="flex items-center gap-2">
            <span className="w-3 text-slate-500">{isCollapsed ? '▸' : '▾'}</span>
            <span className="inline-block h-3 w-3 rounded-full" style={{ background: s.color ?? '#cbd5e1' }} />
            <span className="font-semibold">{s.label}</span>
            {s.sub && <span className="text-xs text-slate-500">{s.sub}</span>}
            <span className="text-xs text-slate-500">{s.tasks.length}件</span>
            {overdue > 0 && <span className="text-xs font-semibold text-red-600">期限超過 {overdue}</span>}
          </span>
        </td>
        <td className="td" />
        <td className="td text-right text-sm font-semibold tabular-nums">{fmtH(est)}</td>
        <td className="td text-right text-sm font-semibold tabular-nums">{fmtH(act)}</td>
      </tr>
    );
  };

  return (
    <div>
      <div className="mb-3 flex items-center">
        <h1 className="text-lg font-bold">タスク一覧</h1>
        <a className="btn ml-auto" href={exportUrl('tasks.xlsx', new URLSearchParams(query))} download>
          Excel出力（この条件で）
        </a>
      </div>
      <TaskFilterBar />
      <div className="mb-2 flex items-center gap-2 text-sm text-slate-600">
        まとめて表示
        <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
          {(Object.keys(SECTION_LABELS) as SectionMode[]).map((m) => (
            <button
              key={m}
              className={`px-3 py-1 text-sm ${mode === m ? 'bg-slate-700 text-white' : 'bg-white hover:bg-slate-100'}`}
              onClick={() => setMode(m)}
            >
              {SECTION_LABELS[m]}
            </button>
          ))}
        </div>
      </div>
      <Loading q={tasks} />
      {tasks.data && (
        <>
          <p className="mb-2 text-sm text-slate-600">
            {tasks.data.length}件 ／ 予定工数 {fmtH(totalEst)} ／ 実績工数 {fmtH(totalAct)}
          </p>
          <div className="card overflow-x-auto">
            <table className="w-full min-w-[1000px]">
              <thead>
                <tr>
                  <th className="th">プロジェクト / マイルストーン</th><th className="th">タスク</th><th className="th">状態</th>
                  <th className="th">担当</th><th className="th">業務区分</th><th className="th">開始</th><th className="th">期限</th>
                  <th className="th text-right">進捗</th><th className="th text-right">予定</th><th className="th text-right">実績</th>
                </tr>
              </thead>
              <tbody>
                {mode === 'none'
                  ? tasks.data.map(taskRow)
                  : sections.flatMap((sec) => [sectionHeader(sec), ...(collapsed.has(sec.key) ? [] : sec.tasks.map(taskRow))])}
                {tasks.data.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={10}>該当するタスクはありません</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      {editing && <TaskDialog task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
