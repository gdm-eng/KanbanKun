import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { isOverdue, NO_PROJECT_LABEL, todayString, type TaskRow } from '@sps/shared';
import { get } from '../api.ts';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { exportUrl } from '../components/ExportDialog.tsx';
import { TaskFilterBar, useTaskFilters } from '../components/TaskFilters.tsx';
import { CategoryChip, fmtDate, fmtH, Loading, StatusBadge, WaitBadge } from '../components/ui.tsx';

export function TasksPage() {
  const { query } = useTaskFilters();
  const tasks = useQuery({ queryKey: ['tasks', query], queryFn: () => get<TaskRow[]>(`/tasks?${query}`) });
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const today = todayString();

  const work = tasks.data?.filter((t) => t.kind === 'work') ?? [];
  const totalEst = work.reduce((s, t) => s + (t.estimate_h ?? 0), 0);
  const totalAct = work.reduce((s, t) => s + t.actual_h, 0);

  return (
    <div>
      <div className="mb-3 flex items-center">
        <h1 className="text-lg font-bold">タスク一覧</h1>
        <a className="btn ml-auto" href={exportUrl('tasks.xlsx', new URLSearchParams(query))} download>
          Excel出力（この条件で）
        </a>
      </div>
      <TaskFilterBar />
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
                {tasks.data.map((t) => (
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
                    <td className="td">{t.assignee_name ?? <span className="text-slate-400">未割当</span>}</td>
                    <td className="td"><CategoryChip name={t.category_name} color={t.category_color} /></td>
                    <td className="td tabular-nums">{fmtDate(t.start_date)}</td>
                    <td className={`td tabular-nums ${isOverdue(t, today) ? 'font-semibold text-red-600' : ''}`}>{fmtDate(t.due_date)}</td>
                    <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : `${t.status === 'done' ? 100 : t.progress}%`}</td>
                    <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : fmtH(t.estimate_h)}</td>
                    <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : fmtH(t.actual_h)}</td>
                  </tr>
                ))}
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
