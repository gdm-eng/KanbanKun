import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  NO_GROUP_LABEL,
  NO_PROJECT_CATEGORY_LABEL,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUSES,
  todayString,
  type Project,
  type ProjectCategory,
  type ProjectStatus,
  type ProjectSummary,
  type DashboardData,
  type TemplateSummary,
} from '@kanbankun/shared';
import { api, dateOrNull, get, numOrNull, useGroups, useProjectCategories } from '../api.ts';
import { CategoryChip, Field, fmtDate, fmtH, isSelectingText, Loading, Modal, ProgressBar } from '../components/ui.tsx';
import { StatusNoteEditor } from '../components/StatusNote.tsx';
import { ExportDialog } from '../components/ExportDialog.tsx';
import { CategoryHours, GroupStatus, KpiTiles, OverdueTasks, ScheduleDiff, UpcomingMilestones } from '../components/Dashboard.tsx';
import { DateInput } from '../components/DateInput.tsx';

export function ProjectsPage() {
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });
  const navigate = useNavigate();
  // グループの絞り込みは URL に持つ（その状態のまま共有できるように）
  const [search, setSearch] = useSearchParams();
  const groupId = search.get('group_id') ?? '';
  const setGroupId = (v: string) => {
    const next = new URLSearchParams(search);
    if (v) next.set('group_id', v);
    else next.delete('group_id');
    setSearch(next, { replace: true });
  };
  const groups = useGroups();
  const groupName = !groupId ? null : groupId === 'none' ? NO_GROUP_LABEL : (groups.data?.find((g) => g.id === Number(groupId))?.name ?? '');
  const dashboard = useQuery({
    queryKey: ['dashboard', groupId],
    queryFn: () => get<DashboardData>(`/dashboard${groupId ? `?group_id=${groupId}` : ''}`),
  });
  const [showClosed, setShowClosed] = useState(false);
  const [exporting, setExporting] = useState(false);

  // グループで絞り込んだときは、そのグループの人が担当するタスクのあるプロジェクトだけ
  const groupProjects = dashboard.data?.project_ids ? new Set(dashboard.data.project_ids) : null;
  const inGroup = (p: ProjectSummary) => !groupProjects || groupProjects.has(p.id);
  const rows = projects.data?.filter((p) => (showClosed || p.status !== 'closed') && inGroup(p)) ?? [];

  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <h1 className="text-lg font-bold">ダッシュボード</h1>
        <label className="flex items-center gap-1 text-sm text-slate-600">
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> 完了したものも表示
        </label>
        <select className="input w-auto" value={groupId} onChange={(e) => setGroupId(e.target.value)} aria-label="グループ">
          <option value="">全グループ</option>
          <option value="none">{NO_GROUP_LABEL}（未割当を含む）</option>
          {groups.data?.filter((g) => g.active || String(g.id) === groupId).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <button className="btn ml-auto" onClick={() => setExporting(true)}>Excel出力</button>
      </div>
      <Loading q={projects} />
      {projects.data && dashboard.data && <KpiTiles projects={projects.data.filter(inGroup)} data={dashboard.data} groupName={groupName} />}
      {groupName && (
        <p className="mb-2 text-xs text-slate-500">
          「{groupName}」の人が担当するタスクで集計しています。プロジェクトの進捗・工数の列はプロジェクト全体の値です。
        </p>
      )}
      {projects.data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead>
              <tr>
                <th className="th">プロジェクト</th>
                <th className="th">状態</th>
                <th className="th">期間</th>
                <th className="th">進捗（線＝予定）</th>
                <th className="th">予定との差</th>
                <th className="th text-right">完了/タスク</th>
                <th className="th text-right">期限超過</th>
                <th className="th text-right">予定工数</th>
                <th className="th text-right">実績工数</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="cursor-pointer hover:bg-slate-50" onClick={() => !isSelectingText() && navigate(`/projects/${p.id}`)}>
                  <td className="td font-medium">
                    <Link className="text-blue-700 hover:underline" to={`/projects/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                    {p.category_name && <span className="ml-2 font-normal"><CategoryChip name={p.category_name} color={p.category_color} /></span>}
                  </td>
                  <td className="td">{PROJECT_STATUS_LABELS[p.status]}</td>
                  <td className="td whitespace-nowrap text-slate-600">{fmtDate(p.start_date)} 〜 {fmtDate(p.end_date)}</td>
                  <td className="td"><ProgressBar value={p.progress} planned={p.planned_progress} /></td>
                  <td className="td"><ScheduleDiff p={p} /></td>
                  <td className="td text-right tabular-nums">{p.done_count}/{p.task_count}</td>
                  <td className={`td text-right tabular-nums ${p.overdue_count ? 'font-semibold text-red-600' : 'text-slate-400'}`}>{p.overdue_count}</td>
                  <td className="td text-right tabular-nums">{fmtH(p.estimate_h)}</td>
                  <td className="td text-right tabular-nums">{fmtH(p.actual_h)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td className="td text-center text-slate-400" colSpan={9}>プロジェクトがありません。「<Link className="text-blue-700 hover:underline" to="/projects">プロジェクト</Link>」画面から作成してください。</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {dashboard.data && dashboard.data.groups.length > 0 && (
        <GroupStatus data={dashboard.data} selected={groupId} onSelect={(k) => setGroupId(k === groupId ? '' : k)} />
      )}
      {dashboard.data && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <CategoryHours data={dashboard.data} groupId={groupId} />
          <div className="space-y-4">
            <UpcomingMilestones data={dashboard.data} />
            <OverdueTasks data={dashboard.data} />
          </div>
        </div>
      )}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </div>
  );
}

export function FromTemplateDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const templates = useQuery({ queryKey: ['templates', 'project'], queryFn: () => get<TemplateSummary[]>('/templates?kind=project') });
  const [templateId, setTemplateId] = useState('');
  const [name, setName] = useState('');
  const [start, setStart] = useState(todayString());
  const [categoryId, setCategoryId] = useState('');
  const projectCategories = useProjectCategories();
  const create = useMutation({
    mutationFn: () => api<Project>('POST', `/templates/${templateId}/instantiate`, { name, start_date: start, category_id: numOrNull(categoryId) }),
    onSuccess: (p) => {
      onClose();
      navigate(`/projects/${p.id}`);
    },
  });
  return (
    <Modal title="テンプレートからプロジェクトを作成" onClose={onClose}>
      {templates.data && templates.data.length === 0 ? (
        <p className="text-sm text-slate-600">
          プロジェクトテンプレートがまだありません。既存のプロジェクト画面の「テンプレートとして保存」か、「テンプレート」画面で作成してください。
        </p>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <Field label="テンプレート">
            <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
              <option value="">選んでください</option>
              {templates.data?.map((t) => (
                <option key={t.id} value={t.id}>{t.name}（マイルストーン{t.milestone_count}・タスク{t.task_count}・{t.span_days}稼働日）</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Field label="プロジェクト名"><input className="input" value={name} onChange={(e) => setName(e.target.value)} required /></Field>
            </div>
            <Field label="区分">
              <ProjectCategorySelect value={categoryId} onChange={setCategoryId} options={projectCategories.data} />
            </Field>
          </div>
          <Field label="開始日（休日なら次の稼働日から）"><DateInput value={start} onChange={setStart} required /></Field>
          <p className="text-xs text-slate-500">マイルストーン・タスクの日付は、開始日からの稼働日数で自動で入ります（土日・指定休日を除く）。担当者は作成後に設定してください。</p>
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={create.isPending}>作成</button>
            <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** プロジェクト区分の選択。無効な区分は、いま設定されているものだけ出す */
function ProjectCategorySelect({
  value,
  onChange,
  current,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  current?: number | null;
  options: ProjectCategory[] | undefined;
}) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{NO_PROJECT_CATEGORY_LABEL}</option>
      {options?.filter((c) => c.active || c.id === current).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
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
    category_id: project?.category_id?.toString() ?? '',
    status_note: project?.status_note ?? '',
  });
  const projectCategories = useProjectCategories();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, start_date: dateOrNull(f.start_date), end_date: dateOrNull(f.end_date), category_id: numOrNull(f.category_id) };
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
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <Field label="名前"><input className="input" value={f.name} onChange={set('name')} required autoFocus={!project} /></Field>
          </div>
          <Field label="区分">
            <ProjectCategorySelect value={f.category_id} onChange={(v) => setF((s) => ({ ...s, category_id: v }))} current={project?.category_id} options={projectCategories.data} />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="開始日"><DateInput value={f.start_date} onChange={(v) => setF((s) => ({ ...s, start_date: v }))} /></Field>
          <Field label="終了日"><DateInput value={f.end_date} onChange={(v) => setF((s) => ({ ...s, end_date: v }))} min={f.start_date || undefined} /></Field>
          <Field label="状態">
            <select className="input" value={f.status} onChange={set('status')}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABELS[s]}</option>)}
            </select>
          </Field>
        </div>
        <Field label="説明"><textarea className="input min-h-20" value={f.description} onChange={set('description')} /></Field>
        <Field label="進捗状況（今どうなっているか）">
          {/* 編集でいちばんよく書き換えるので、ここから始める（新規作成は名前から） */}
          <StatusNoteEditor autoFocus={!!project} value={f.status_note} onChange={(v) => setF((s) => ({ ...s, status_note: v }))} />
        </Field>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
        </div>
      </form>
    </Modal>
  );
}
