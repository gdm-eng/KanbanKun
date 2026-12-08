import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PROJECT_STATUS_LABELS, todayString, type Milestone, type ProjectDetail, type Task, type TemplateSummary } from '@kanbankun/shared';
import { api, dateOrNull, get, useCalendar } from '../api.ts';
import { ScheduleWarnings, HideNonWorkdaysToggle, useHideNonWorkdays, ZoomSwitch, type Zoom } from '../components/GanttChart.tsx';
import { GanttSection } from '../components/GanttSection.tsx';
import { GanttLegend } from './GanttPage.tsx';
import { MilestoneList } from '../components/MilestoneList.tsx';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { CategoryChip, Field, fmtDate, Loading, Modal, ProgressBar } from '../components/ui.tsx';
import { ProjectDialog } from './ProjectsPage.tsx';
import { StatusNote, StatusNoteDate } from '../components/StatusNote.tsx';
import { rememberProject } from '../recentProjects.ts';

type View = 'list' | 'gantt';

/** 前に使った表示。URL に ?view= がないときに使う */
function storedView(): View {
  try {
    return localStorage.getItem('projectView') === 'gantt' ? 'gantt' : 'list';
  } catch {
    return 'list';
  }
}

export function ProjectDetailPage() {
  const id = Number(useParams().id);
  // 上のメニューから別のプロジェクトへ直接移ったときに、開いていたダイアログなどを持ち越さない
  return <ProjectDetailView key={id} id={id} />;
}

function ProjectDetailView({ id }: { id: number }) {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['project', id], queryFn: () => get<ProjectDetail>(`/projects/${id}`) });
  const [editing, setEditing] = useState(false);
  const [msDialog, setMsDialog] = useState<{ ms?: Milestone } | null>(null);
  const [taskDialog, setTaskDialog] = useState<{ task?: Task; milestoneId?: number } | null>(null);
  const [taskSetFor, setTaskSetFor] = useState<Milestone | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  // 一覧かガントかは URL の ?view= で指定できる（プロジェクト一覧やガント画面から、直接開くため）
  const [search, setSearch] = useSearchParams();
  const viewParam = search.get('view');
  const [initialView] = useState(storedView);
  const view: View = viewParam === 'list' || viewParam === 'gantt' ? viewParam : initialView;
  const [zoom, setZoom] = useState<Zoom>('day');
  const [hideNonWorkdays, setHideNonWorkdays] = useHideNonWorkdays();
  const cal = useCalendar();
  const remove = useMutation({ mutationFn: () => api('DELETE', `/projects/${id}`), onSuccess: () => navigate('/') });
  const changeView = (v: View) => {
    const next = new URLSearchParams(search);
    next.set('view', v);
    setSearch(next, { replace: true });
  };
  useEffect(() => {
    try {
      localStorage.setItem('projectView', view);
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  }, [view]);
  const loadedId = q.data?.id;
  useEffect(() => {
    if (loadedId !== undefined) rememberProject(loadedId);
  }, [loadedId]);

  if (!q.data) return <Loading q={q} />;
  const p = q.data;

  return (
    <div>
      <div className="mb-1 text-sm"><Link to="/projects" className="text-blue-700 hover:underline">プロジェクト</Link> /</div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">{p.name}</h1>
        <CategoryChip name={p.category_name} color={p.category_color} />
        <span className="text-sm text-slate-600">{PROJECT_STATUS_LABELS[p.status]}・{fmtDate(p.start_date)} 〜 {fmtDate(p.end_date)}</span>
        <ProgressBar value={p.progress} />
        <div className="ml-auto flex gap-2">
          <button className="btn" onClick={() => setSavingTemplate(true)}>テンプレートとして保存</button>
          <button className="btn" onClick={() => setEditing(true)}>編集</button>
          <button className="btn btn-danger" onClick={() => confirm(`プロジェクト「${p.name}」を削除します。マイルストーン・タスク・実績工数もすべて消えます。よろしいですか？`) && remove.mutate()}>削除</button>
        </div>
      </div>
      {p.description && <p className="mb-4 whitespace-pre-wrap text-sm text-slate-700">{p.description}</p>}
      {p.status_note && (
        <div className="card mb-4 p-3 text-sm">
          <div className="mb-1 flex items-center gap-2">
            <span className="font-semibold">進捗状況</span>
            <StatusNoteDate at={p.status_note_updated_at} />
          </div>
          <StatusNote note={p.status_note} />
        </div>
      )}

      <div className="mb-3 flex items-center gap-3">
        <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
          {(['list', 'gantt'] as const).map((v) => (
            <button key={v} className={`px-3 py-1 text-sm ${view === v ? 'bg-slate-700 text-white' : 'bg-white hover:bg-slate-100'}`} onClick={() => changeView(v)}>
              {v === 'list' ? '一覧' : 'ガント'}
            </button>
          ))}
        </div>
        {view === 'gantt' && <ZoomSwitch zoom={zoom} onChange={setZoom} />}
        {view === 'gantt' && <HideNonWorkdaysToggle value={hideNonWorkdays} onChange={setHideNonWorkdays} />}
      </div>

      {view === 'gantt' ? (
        cal.data && (
          <>
            <GanttLegend />
            <GanttSection key={p.id} projects={[p]} allProjects={[p]} zoom={zoom} overrides={cal.data} hideNonWorkdays={hideNonWorkdays} onOpenTask={(t) => setTaskDialog({ task: t })} />
            <ScheduleWarnings projects={[p]} />
            <button className="btn mt-3" onClick={() => setMsDialog({})}>＋ マイルストーン</button>
          </>
        )
      ) : (
        <div className="space-y-4">
          <MilestoneList
            project={p}
            onEditMilestone={(ms) => setMsDialog({ ms })}
            onAddTask={(m) => setTaskDialog({ milestoneId: m.id })}
            onAddTaskSet={setTaskSetFor}
            onEditTask={(task) => setTaskDialog({ task })}
          />
          <ScheduleWarnings projects={[p]} />
          <button className="btn" onClick={() => setMsDialog({})}>＋ マイルストーン</button>
        </div>
      )}

      {editing && <ProjectDialog project={p} onClose={() => setEditing(false)} />}
      {savingTemplate && <SaveAsTemplateDialog project={p} onClose={() => setSavingTemplate(false)} />}
      {taskSetFor && <ApplyTaskSetDialog milestone={taskSetFor} onClose={() => setTaskSetFor(null)} />}
      {msDialog && <MilestoneDialog projectId={id} ms={msDialog.ms} onClose={() => setMsDialog(null)} />}
      {taskDialog && <TaskDialog {...taskDialog} onClose={() => setTaskDialog(null)} />}
    </div>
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

function SaveAsTemplateDialog({ project, onClose }: { project: ProjectDetail; onClose: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState(`${project.name} テンプレート`);
  const [description, setDescription] = useState(project.description);
  const save = useMutation({
    mutationFn: () => api<{ id: number }>('POST', `/projects/${project.id}/save-as-template`, { name, description }),
    onSuccess: (t) => {
      onClose();
      navigate(`/templates?edit=${t.id}`);
    },
  });
  return (
    <Modal title="テンプレートとして保存" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p className="text-sm text-slate-600">
          マイルストーン・タスク・依存関係と、開始日からの日程（稼働日数）を保存します。担当者・進捗・実績は保存しません。
          保存後、テンプレートの編集画面が開きます。
        </p>
        <Field label="テンプレート名"><input className="input" value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
        <Field label="説明"><textarea className="input min-h-16" value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
        </div>
      </form>
    </Modal>
  );
}

function ApplyTaskSetDialog({ milestone, onClose }: { milestone: Milestone; onClose: () => void }) {
  const sets = useQuery({ queryKey: ['templates', 'task_set'], queryFn: () => get<TemplateSummary[]>('/templates?kind=task_set') });
  const [templateId, setTemplateId] = useState('');
  const [base, setBase] = useState(todayString());
  const apply = useMutation({
    mutationFn: () => api('POST', `/templates/${templateId}/apply`, { milestone_id: milestone.id, base_date: base }),
    onSuccess: onClose,
  });
  return (
    <Modal title={`「${milestone.name}」にタスクセットを追加`} onClose={onClose}>
      {sets.data && sets.data.length === 0 ? (
        <p className="text-sm text-slate-600">タスクセットがまだありません。「テンプレート」画面で作成してください。</p>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); apply.mutate(); }}>
          <Field label="タスクセット">
            <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
              <option value="">選んでください</option>
              {sets.data?.map((s) => <option key={s.id} value={s.id}>{s.name}（{s.task_count}タスク・{s.span_days}稼働日）</option>)}
            </select>
          </Field>
          <Field label="基準日（最初のタスクの開始日。休日なら次の稼働日）">
            <input className="input" type="date" value={base} onChange={(e) => setBase(e.target.value)} required />
          </Field>
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={apply.isPending}>追加</button>
            <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
