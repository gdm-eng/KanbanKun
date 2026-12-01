import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { isOverdue, PROJECT_STATUS_LABELS, todayString, type Milestone, type ProjectDetail, type Task } from '@sps/shared';
import { api, dateOrNull, get, useCategories, useUsers } from '../api.ts';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { CategoryChip, Field, fmtDate, fmtH, Loading, Modal, ProgressBar, StatusBadge, WaitBadge } from '../components/ui.tsx';
import { ProjectDialog } from './ProjectsPage.tsx';

export function ProjectDetailPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['project', id], queryFn: () => get<ProjectDetail>(`/projects/${id}`) });
  const [editing, setEditing] = useState(false);
  const [msDialog, setMsDialog] = useState<{ ms?: Milestone } | null>(null);
  const [taskDialog, setTaskDialog] = useState<{ task?: Task; milestoneId?: number } | null>(null);
  const remove = useMutation({ mutationFn: () => api('DELETE', `/projects/${id}`), onSuccess: () => navigate('/') });

  if (!q.data) return <Loading q={q} />;
  const p = q.data;

  return (
    <div>
      <div className="mb-1 text-sm"><Link to="/" className="text-blue-700 hover:underline">プロジェクト</Link> /</div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">{p.name}</h1>
        <span className="text-sm text-slate-600">{PROJECT_STATUS_LABELS[p.status]}・{fmtDate(p.start_date)} 〜 {fmtDate(p.end_date)}</span>
        <ProgressBar value={p.progress} />
        <div className="ml-auto flex gap-2">
          <button className="btn" onClick={() => setEditing(true)}>編集</button>
          <button className="btn btn-danger" onClick={() => confirm(`プロジェクト「${p.name}」を削除します。マイルストーン・タスク・実績工数もすべて消えます。よろしいですか？`) && remove.mutate()}>削除</button>
        </div>
      </div>
      {p.description && <p className="mb-4 whitespace-pre-wrap text-sm text-slate-700">{p.description}</p>}

      <div className="space-y-4">
        {p.milestones.map((m) => (
          <MilestoneCard key={m.id} m={m} onEditMs={() => setMsDialog({ ms: m })} onAddTask={() => setTaskDialog({ milestoneId: m.id })} onEditTask={(t) => setTaskDialog({ task: t })} />
        ))}
        <button className="btn" onClick={() => setMsDialog({})}>＋ マイルストーン</button>
      </div>

      {editing && <ProjectDialog project={p} onClose={() => setEditing(false)} />}
      {msDialog && <MilestoneDialog projectId={id} ms={msDialog.ms} onClose={() => setMsDialog(null)} />}
      {taskDialog && <TaskDialog {...taskDialog} onClose={() => setTaskDialog(null)} />}
    </div>
  );
}

function MilestoneCard({ m, onEditMs, onAddTask, onEditTask }: { m: ProjectDetail['milestones'][number]; onEditMs: () => void; onAddTask: () => void; onEditTask: (t: Task) => void }) {
  const users = useUsers();
  const categories = useCategories();
  const userName = (id: number | null) => users.data?.find((u) => u.id === id)?.name ?? '未割当';
  const cat = (id: number | null) => categories.data?.find((c) => c.id === id);
  const today = todayString();

  return (
    <section className="card">
      <div className="flex items-center gap-3 border-b border-slate-200 px-3 py-2">
        <span className="text-amber-500">◆</span>
        <h2 className="font-semibold">{m.name}</h2>
        <span className="text-sm text-slate-500">期限 {fmtDate(m.due_date)}</span>
        <ProgressBar value={m.progress} />
        <div className="ml-auto flex gap-2">
          <button className="btn btn-sm" onClick={onEditMs}>編集</button>
          <button className="btn btn-sm btn-primary" onClick={onAddTask}>＋ タスク</button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[800px]">
          <thead>
            <tr>
              <th className="th">タスク</th><th className="th">状態</th><th className="th">担当</th><th className="th">業務区分</th>
              <th className="th">開始</th><th className="th">期限</th><th className="th text-right">進捗</th>
              <th className="th text-right">予定</th><th className="th text-right">実績</th>
            </tr>
          </thead>
          <tbody>
            {m.tasks.map((t) => {
              const c = cat(t.category_id);
              return (
                <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onEditTask(t)}>
                  <td className="td">
                    <span className="flex items-center gap-1.5">
                      {t.kind === 'wait' && <WaitBadge />}
                      {t.name}
                      {t.kind === 'wait' && t.waiting_for && <span className="text-xs text-slate-500">（{t.waiting_for}）</span>}
                    </span>
                  </td>
                  <td className="td"><StatusBadge status={t.status} /></td>
                  <td className="td">{userName(t.assignee_id)}</td>
                  <td className="td"><CategoryChip name={c?.name} color={c?.color} /></td>
                  <td className="td tabular-nums">{fmtDate(t.start_date)}</td>
                  <td className={`td tabular-nums ${isOverdue(t, today) ? 'font-semibold text-red-600' : ''}`}>{fmtDate(t.due_date)}</td>
                  <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : `${t.status === 'done' ? 100 : t.progress}%`}</td>
                  <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : fmtH(t.estimate_h)}</td>
                  <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : fmtH(t.actual_h)}</td>
                </tr>
              );
            })}
            {m.tasks.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={9}>タスクがありません</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MilestoneDialog({ projectId, ms, onClose }: { projectId: number; ms?: Milestone; onClose: () => void }) {
  const [name, setName] = useState(ms?.name ?? '');
  const [due, setDue] = useState(ms?.due_date ?? '');
  const save = useMutation({
    mutationFn: () =>
      ms
        ? api('PUT', `/milestones/${ms.id}`, { name, due_date: dateOrNull(due), version: ms.version })
        : api('POST', `/projects/${projectId}/milestones`, { name, due_date: dateOrNull(due) }),
    onSuccess: onClose,
  });
  const remove = useMutation({ mutationFn: () => api('DELETE', `/milestones/${ms!.id}`), onSuccess: onClose });
  return (
    <Modal title={ms ? 'マイルストーンを編集' : 'マイルストーンを追加'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="名前"><input className="input" value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
        <Field label="期限"><input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          {ms && <button type="button" className="btn btn-danger ml-auto" onClick={() => confirm(`マイルストーン「${ms.name}」と、その中のタスクをすべて削除します。よろしいですか？`) && remove.mutate()}>削除</button>}
        </div>
      </form>
    </Modal>
  );
}
