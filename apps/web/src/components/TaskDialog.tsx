import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  NO_PROJECT_LABEL,
  TASK_KIND_LABELS,
  TASK_KINDS,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  todayString,
  type ProjectDetail,
  type ProjectSummary,
  type Task,
  type TaskDependencyInfo,
  type TaskKind,
  type TaskStatus,
  type WorkLog,
} from '@kanbankun/shared';
import { api, dateOrNull, get, numOrNull, useCategories, useTaskTemplates, useUsers } from '../api.ts';
import { Field, fmtH, Modal } from './ui.tsx';
import { DateInput } from './DateInput.tsx';

interface Props {
  /** 編集するタスク。なければ新規作成 */
  task?: Task;
  /** 新規作成時の追加先。なければ「所属」欄で選ぶ（既定はプロジェクトなし） */
  milestoneId?: number;
  /** 新規作成時の担当者の初期値（null は未割当） */
  defaultAssigneeId?: number | null;
  /** 新規作成時の状態の初期値 */
  defaultStatus?: TaskStatus;
  onClose: () => void;
}

export function TaskDialog(props: Props) {
  // 「コピー」を押したら、元のタスクの内容を写した追加画面に切り替える
  const [copyFrom, setCopyFrom] = useState<Task>();
  if (copyFrom) return <TaskForm key="copy" copyFrom={copyFrom} onClose={props.onClose} />;
  return <TaskForm {...props} onCopy={setCopyFrom} />;
}

interface FormProps extends Props {
  /** コピー元。あればその内容を写した新しいタスクを作る */
  copyFrom?: Task;
  onCopy?: (task: Task) => void;
}

function TaskForm({ task, copyFrom, milestoneId, defaultAssigneeId, defaultStatus, onClose, onCopy }: FormProps) {
  const users = useUsers();
  const categories = useCategories();
  const templates = useTaskTemplates();

  // コピーでは、状態・進捗は写さず未着手・0% から始める（実績工数も写さない）
  const src = task ?? copyFrom;
  const initial = {
    name: src?.name ?? '',
    description: src?.description ?? '',
    kind: (src?.kind ?? 'work') as TaskKind,
    waiting_for: src?.waiting_for ?? '',
    category_id: src?.category_id?.toString() ?? '',
    status: (task?.status ?? defaultStatus ?? 'todo') as TaskStatus,
    assignee_id: (src ? src.assignee_id : defaultAssigneeId)?.toString() ?? '',
    start_date: src?.start_date ?? '',
    due_date: src?.due_date ?? '',
    progress: task?.progress?.toString() ?? '0',
    estimate_h: src?.estimate_h?.toString() ?? '',
  };
  const [f, setF] = useState(initial);
  const [copyDeps, setCopyDeps] = useState(true);
  const copyDepInfo = useQuery({
    queryKey: ['dependencies', copyFrom?.id],
    queryFn: () => get<TaskDependencyInfo>(`/tasks/${copyFrom!.id}/dependencies`),
    enabled: copyFrom !== undefined && copyFrom.milestone_id !== null,
  });
  const copyDepNames = copyDepInfo.data
    ? [...copyDepInfo.data.predecessors.map((t) => `先行: ${t.name}`), ...copyDepInfo.data.successors.map((t) => `後続: ${t.name}`)]
    : [];
  // プロジェクトに属さないタスク（新規・既存とも）は、所属するマイルストーンを選べる。
  // 依存関係が壊れないよう、プロジェクトに属するタスクをここで外へ出すことはしない。
  // コピーは元と同じ所属に作る。
  const canPickOwner = copyFrom ? false : task ? task.milestone_id === null : milestoneId === undefined;
  const [ownerProject, setOwnerProject] = useState('');
  const [ownerMilestone, setOwnerMilestone] = useState('');
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => get<ProjectSummary[]>('/projects'),
    enabled: canPickOwner,
  });
  const ownerDetail = useQuery({
    queryKey: ['project', Number(ownerProject)],
    queryFn: () => get<ProjectDetail>(`/projects/${ownerProject}`),
    enabled: canPickOwner && ownerProject !== '',
  });

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const applyTemplate = (id: string) => {
    const t = templates.data?.find((x) => x.id === Number(id))?.task;
    if (!t) return;
    setF((s) => ({
      ...s,
      name: t.name,
      description: t.description,
      kind: t.kind,
      category_id: t.category_id?.toString() ?? '',
      estimate_h: t.estimate_h?.toString() ?? '',
    }));
  };

  const body = () => ({
    name: f.name,
    description: f.description,
    kind: f.kind,
    waiting_for: f.kind === 'wait' ? f.waiting_for : '',
    category_id: numOrNull(f.category_id),
    status: f.status,
    assignee_id: numOrNull(f.assignee_id),
    start_date: dateOrNull(f.start_date),
    due_date: dateOrNull(f.due_date),
    progress: Number(f.progress) || 0,
    estimate_h: f.kind === 'wait' ? null : numOrNull(f.estimate_h),
  });

  const save = useMutation({
    mutationFn: () => {
      if (copyFrom) return api('POST', `/tasks/${copyFrom.id}/copy`, { ...body(), copy_dependencies: copyDeps });
      const owner = canPickOwner && ownerMilestone ? Number(ownerMilestone) : undefined;
      if (task) return api('PUT', `/tasks/${task.id}`, { ...body(), ...(owner ? { milestone_id: owner } : {}), version: task.version });
      const target = milestoneId ?? owner;
      return target === undefined ? api('POST', '/tasks', body()) : api('POST', `/milestones/${target}/tasks`, body());
    },
    onSuccess: onClose,
  });
  const remove = useMutation({ mutationFn: () => api('DELETE', `/tasks/${task!.id}`), onSuccess: onClose });

  const isWait = f.kind === 'wait';

  return (
    <Modal title={task ? 'タスクを編集' : copyFrom ? 'タスクをコピー' : 'タスクを追加'} onClose={onClose} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-3"
      >
        {copyFrom && (
          <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
            <p>
              「{copyFrom.name}」の内容を写しています。
              {copyFrom.milestone_id === null
                ? `${NO_PROJECT_LABEL}のタスクとして作ります。`
                : '同じマイルストーンの、元のタスクのすぐ後に作ります。'}
              実績工数は写しません。
            </p>
            {copyDepNames.length > 0 && (
              <label className="mt-1 flex items-center gap-2">
                <input type="checkbox" checked={copyDeps} onChange={(e) => setCopyDeps(e.target.checked)} />
                依存関係も写す（{copyDepNames.join('、')}）
              </label>
            )}
          </div>
        )}

        {!task && !copyFrom && (templates.data?.length ?? 0) > 0 && (
          <Field label="雛形から入力">
            <select className="input" defaultValue="" onChange={(e) => applyTemplate(e.target.value)}>
              <option value="">（選択すると下の項目に入ります）</option>
              {templates.data!.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </Field>
        )}

        {canPickOwner && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="プロジェクト">
              <select
                className="input"
                value={ownerProject}
                onChange={(e) => {
                  setOwnerProject(e.target.value);
                  setOwnerMilestone('');
                }}
              >
                <option value="">{NO_PROJECT_LABEL}</option>
                {projects.data?.filter((p) => p.status !== 'closed').map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>
            {ownerProject !== '' && (
              <Field label="マイルストーン">
                <select className="input" value={ownerMilestone} onChange={(e) => setOwnerMilestone(e.target.value)} required>
                  <option value="">選んでください</option>
                  {ownerDetail.data?.milestones.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </Field>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <Field label="種別">
            <select className="input" value={f.kind} onChange={set('kind')}>
              {TASK_KINDS.map((k) => <option key={k} value={k}>{TASK_KIND_LABELS[k]}</option>)}
            </select>
          </Field>
          <Field label="タスク名" className="sm:col-span-3">
            <input className="input" value={f.name} onChange={set('name')} required autoFocus />
          </Field>
        </div>

        {isWait && (
          <Field label="待ち相手・内容（例: ○○社からの部品納入）">
            <input className="input" value={f.waiting_for} onChange={set('waiting_for')} />
          </Field>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="状態">
            <select className="input" value={f.status} onChange={set('status')}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>)}
            </select>
          </Field>
          <Field label={isWait ? '担当者（フォローする人）' : '担当者'}>
            <select className="input" value={f.assignee_id} onChange={set('assignee_id')}>
              <option value="">未割当</option>
              {users.data?.filter((u) => u.active || u.id === (src ? src.assignee_id : defaultAssigneeId)).map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
          </Field>
          <Field label="業務区分">
            <select className="input" value={f.category_id} onChange={set('category_id')}>
              <option value="">なし</option>
              {categories.data?.filter((c) => c.active || c.id === src?.category_id).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
          <Field label="進捗率(%)">
            <input className="input" type="number" min={0} max={100} step={5} value={f.status === 'done' ? '100' : f.progress} onChange={set('progress')} disabled={f.status === 'done'} />
          </Field>
          <Field label="開始日">
            <DateInput value={f.start_date} onChange={(v) => setF((s) => ({ ...s, start_date: v }))} />
          </Field>
          <Field label="期限">
            <DateInput value={f.due_date} onChange={(v) => setF((s) => ({ ...s, due_date: v }))} min={f.start_date || undefined} />
          </Field>
          {!isWait && (
            <Field label="予定工数(h)">
              <input className="input" type="number" min={0} step={0.5} value={f.estimate_h} onChange={set('estimate_h')} />
            </Field>
          )}
          {task && !isWait && (
            <Field label="実績工数">
              <div className="py-1.5 text-sm tabular-nums">{fmtH(task.actual_h)}</div>
            </Field>
          )}
        </div>

        <Field label="説明">
          <textarea className="input min-h-20" value={f.description} onChange={set('description')} />
        </Field>

        {task?.updated_by_name && (
          <p className="text-xs text-slate-500">最終更新: {task.updated_by_name}（{task.updated_at}）</p>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          {task && onCopy && (
            <button
              type="button"
              className="btn ml-auto"
              onClick={() => {
                const dirty = (Object.keys(initial) as (keyof typeof initial)[]).some((k) => initial[k] !== f[k]);
                if (!dirty || confirm('変更はまだ保存されていません。変更を捨てて、保存済みの内容をコピーしますか？')) onCopy(task);
              }}
            >
              コピー
            </button>
          )}
          {task && (
            <button
              type="button"
              className={`btn btn-danger ${onCopy ? '' : 'ml-auto'}`}
              onClick={() => confirm(`タスク「${task.name}」を削除します。実績工数の記録も消えます。よろしいですか？`) && remove.mutate()}
            >
              削除
            </button>
          )}
        </div>
      </form>

      {task && task.milestone_id !== null && <DependencySection taskId={task.id} />}
      {task && !isWait && <WorkLogSection taskId={task.id} />}
    </Modal>
  );
}

/** 先行タスク（このタスクの前に終わっている必要があるタスク）の設定 */
function DependencySection({ taskId }: { taskId: number }) {
  const info = useQuery({ queryKey: ['dependencies', taskId], queryFn: () => get<TaskDependencyInfo>(`/tasks/${taskId}/dependencies`) });
  const [pick, setPick] = useState('');
  const add = useMutation({
    mutationFn: () => api('POST', '/dependencies', { predecessor_id: Number(pick), successor_id: taskId }),
    onSuccess: () => setPick(''),
  });
  const remove = useMutation({
    mutationFn: (d: { predecessor_id: number; successor_id: number }) => api('DELETE', '/dependencies', d),
  });
  if (!info.data) return null;
  const linked = new Set(info.data.predecessors.map((p) => p.id));

  return (
    <div className="mt-6 border-t border-slate-200 pt-4">
      <h3 className="mb-2 text-sm font-semibold">先行タスク（これが終わってから始める）</h3>
      <ul className="mb-2 space-y-1">
        {info.data.predecessors.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-sm">
            <span>{p.name}</span>
            <span className="text-xs text-slate-500">期限 {p.due_date ?? '—'}</span>
            <button className="btn btn-sm ml-auto" onClick={() => remove.mutate({ predecessor_id: p.id, successor_id: taskId })}>外す</button>
          </li>
        ))}
        {info.data.predecessors.length === 0 && <li className="text-sm text-slate-400">なし</li>}
      </ul>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <select className="input" value={pick} onChange={(e) => setPick(e.target.value)} required>
          <option value="">同じプロジェクトのタスクから選ぶ</option>
          {info.data.candidates.filter((c) => !linked.has(c.id)).map((c) => (
            <option key={c.id} value={c.id}>{c.milestone_name} / {c.name}</option>
          ))}
        </select>
        <button className="btn whitespace-nowrap" disabled={add.isPending}>追加</button>
      </form>
      {info.data.successors.length > 0 && (
        <p className="mt-2 text-xs text-slate-500">後続タスク: {info.data.successors.map((s) => s.name).join('、')}</p>
      )}
    </div>
  );
}

function WorkLogSection({ taskId }: { taskId: number }) {
  const logs = useQuery({ queryKey: ['worklogs', 'task', taskId], queryFn: () => get<WorkLog[]>(`/worklogs?task_id=${taskId}`) });
  const [date, setDate] = useState(todayString());
  const [hours, setHours] = useState('');
  const [note, setNote] = useState('');
  const add = useMutation({
    mutationFn: () => api('PUT', '/worklogs', { task_id: taskId, work_date: date, hours: Number(hours), note }),
    onSuccess: () => {
      setHours('');
      setNote('');
    },
  });

  return (
    <div className="mt-6 border-t border-slate-200 pt-4">
      <h3 className="mb-2 text-sm font-semibold">実績工数</h3>
      <form
        className="mb-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="日付"><DateInput value={date} onChange={setDate} required /></Field>
        <Field label="時間(h)"><input className="input w-24" type="number" min={0} max={24} step={0.25} value={hours} onChange={(e) => setHours(e.target.value)} required /></Field>
        <Field label="メモ" className="min-w-40 flex-1"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="btn" disabled={add.isPending}>自分の実績として記録</button>
      </form>
      <p className="mb-2 text-xs text-slate-500">同じ日にもう一度記録すると上書きされます。0h にすると削除されます。</p>
      {logs.data && logs.data.length > 0 ? (
        <table className="w-full">
          <thead><tr><th className="th">日付</th><th className="th">担当</th><th className="th text-right">時間</th><th className="th">メモ</th></tr></thead>
          <tbody>
            {logs.data.map((l) => (
              <tr key={l.id}>
                <td className="td">{l.work_date}</td>
                <td className="td">{l.user_name}</td>
                <td className="td text-right tabular-nums">{fmtH(l.hours)}</td>
                <td className="td text-slate-600">{l.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-slate-400">まだ記録がありません</p>
      )}
    </div>
  );
}
