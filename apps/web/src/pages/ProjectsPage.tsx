import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PROJECT_STATUS_LABELS, PROJECT_STATUSES, type Project, type ProjectStatus, type ProjectSummary } from '@sps/shared';
import { api, dateOrNull, get } from '../api.ts';
import { Field, fmtDate, fmtH, Loading, Modal, ProgressBar } from '../components/ui.tsx';

export function ProjectsPage() {
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });
  const [showClosed, setShowClosed] = useState(false);
  const [creating, setCreating] = useState(false);

  const rows = projects.data?.filter((p) => showClosed || p.status !== 'closed') ?? [];

  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <h1 className="text-lg font-bold">プロジェクト</h1>
        <label className="flex items-center gap-1 text-sm text-slate-600">
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> 完了したものも表示
        </label>
        <button className="btn btn-primary ml-auto" onClick={() => setCreating(true)}>＋ プロジェクト</button>
      </div>
      <Loading q={projects} />
      {projects.data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead>
              <tr>
                <th className="th">プロジェクト</th>
                <th className="th">状態</th>
                <th className="th">期間</th>
                <th className="th">進捗（線＝予定）</th>
                <th className="th text-right">完了/タスク</th>
                <th className="th text-right">期限超過</th>
                <th className="th text-right">予定工数</th>
                <th className="th text-right">実績工数</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="td font-medium"><Link className="text-blue-700 hover:underline" to={`/projects/${p.id}`}>{p.name}</Link></td>
                  <td className="td">{PROJECT_STATUS_LABELS[p.status]}</td>
                  <td className="td whitespace-nowrap text-slate-600">{fmtDate(p.start_date)} 〜 {fmtDate(p.end_date)}</td>
                  <td className="td"><ProgressBar value={p.progress} planned={p.planned_progress} /></td>
                  <td className="td text-right tabular-nums">{p.done_count}/{p.task_count}</td>
                  <td className={`td text-right tabular-nums ${p.overdue_count ? 'font-semibold text-red-600' : 'text-slate-400'}`}>{p.overdue_count}</td>
                  <td className="td text-right tabular-nums">{fmtH(p.estimate_h)}</td>
                  <td className="td text-right tabular-nums">{fmtH(p.actual_h)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td className="td text-center text-slate-400" colSpan={8}>プロジェクトがありません。「＋ プロジェクト」から作成してください。</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {creating && <ProjectDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

export function ProjectDialog({ project, onClose }: { project?: Project; onClose: () => void }) {
  const navigate = useNavigate();
  const [f, setF] = useState({
    name: project?.name ?? '',
    description: project?.description ?? '',
    start_date: project?.start_date ?? '',
    end_date: project?.end_date ?? '',
    status: (project?.status ?? 'active') as ProjectStatus,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, start_date: dateOrNull(f.start_date), end_date: dateOrNull(f.end_date) };
      return project
        ? api<Project>('PUT', `/projects/${project.id}`, { ...body, version: project.version })
        : api<Project>('POST', '/projects', body);
    },
    onSuccess: (p) => {
      onClose();
      if (!project) navigate(`/projects/${p.id}`);
    },
  });

  return (
    <Modal title={project ? 'プロジェクトを編集' : 'プロジェクトを作成'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="名前"><input className="input" value={f.name} onChange={set('name')} required autoFocus /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="開始日"><input className="input" type="date" value={f.start_date} onChange={set('start_date')} /></Field>
          <Field label="終了日"><input className="input" type="date" value={f.end_date} onChange={set('end_date')} min={f.start_date || undefined} /></Field>
          <Field label="状態">
            <select className="input" value={f.status} onChange={set('status')}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABELS[s]}</option>)}
            </select>
          </Field>
        </div>
        <Field label="説明"><textarea className="input min-h-20" value={f.description} onChange={set('description')} /></Field>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
        </div>
      </form>
    </Modal>
  );
}
