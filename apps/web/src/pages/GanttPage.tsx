import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NO_GROUP_LABEL, UNASSIGNED_LABEL, type ProjectDetail, type Task, type User } from '@kanbankun/shared';
import { get, useCalendar, useGroups, useMe, useUsers } from '../api.ts';
import {
  ScheduleWarnings,
  GANTT_GROUP_BY_LABELS,
  HEAT_COLOR,
  HEAT_LEVELS,
  HideNonWorkdaysToggle,
  useHideNonWorkdays,
  ZoomSwitch,
  type GanttGroupBy,
  type Zoom,
} from '../components/GanttChart.tsx';
import { GanttSection } from '../components/GanttSection.tsx';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { Loading } from '../components/ui.tsx';

const GROUP_BYS = ['project', 'group'] as const;

/** 全プロジェクトの俯瞰ガント */
export function GanttPage() {
  const [includeClosed, setIncludeClosed] = useState(false);
  const [zoom, setZoom] = useState<Zoom>('week');
  const [hideNonWorkdays, setHideNonWorkdays] = useHideNonWorkdays();
  const [projectId, setProjectId] = useState('');
  const [groupBy, setGroupBy] = useGanttGroupBy('ganttGroupBy', GROUP_BYS);
  const [groupId, setGroupId] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const me = useMe();
  const users = useUsers();
  const groups = useGroups();
  const q = useQuery({
    queryKey: ['gantt', includeClosed],
    queryFn: () => get<ProjectDetail[]>(`/gantt${includeClosed ? '?include_closed=1' : ''}`),
  });
  const cal = useCalendar();
  const [editing, setEditing] = useState<Task | null>(null);

  const selected = (q.data ?? []).filter((p) => !projectId || p.id === Number(projectId));
  // グループは担当者の今の所属で決める（'none' はグループなし・未割当）
  const groupOf = new Map((users.data ?? []).map((u: User) => [u.id, u.group_id]));
  const matches = (t: Task) => {
    const g = t.assignee_id === null ? null : (groupOf.get(t.assignee_id) ?? null);
    return (
      (!groupId || (groupId === 'none' ? g === null : g === Number(groupId))) &&
      (!assigneeId || (assigneeId === 'none' ? t.assignee_id === null : t.assignee_id === Number(assigneeId)))
    );
  };
  const projects = groupId || assigneeId ? filterTasks(selected, matches) : selected;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">ガント一覧</h1>
        <select className="input w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">全プロジェクト</option>
          {q.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="input w-auto" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} aria-label="担当者">
          <option value="">全担当者</option>
          {me.data && <option value={me.data.id}>自分</option>}
          <option value="none">{UNASSIGNED_LABEL}</option>
          {users.data?.filter((u) => u.active && u.id !== me.data?.id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <select className="input w-auto" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">全グループ</option>
          <option value="none">{NO_GROUP_LABEL}（未割当を含む）</option>
          {groups.data?.filter((g) => g.active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <GroupBySwitch options={GROUP_BYS} value={groupBy} onChange={setGroupBy} />
        <label className="flex items-center gap-1 text-sm text-slate-600">
          <input type="checkbox" checked={includeClosed} onChange={(e) => setIncludeClosed(e.target.checked)} /> 完了したものも表示
        </label>
        <div className="ml-auto flex items-center gap-3">
          <HideNonWorkdaysToggle value={hideNonWorkdays} onChange={setHideNonWorkdays} />
          <ZoomSwitch zoom={zoom} onChange={setZoom} />
        </div>
      </div>
      <GanttLegend />
      <Loading q={q} />
      {q.data && cal.data && (
        <>
          <GanttSection projects={projects} allProjects={selected} zoom={zoom} overrides={cal.data} hideNonWorkdays={hideNonWorkdays} showProjectRows groupBy={groupBy} onOpenTask={setEditing} />
          <ScheduleWarnings projects={projects} />
        </>
      )}
      {editing && <TaskDialog task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** 条件に合うタスクだけにする。タスクの残らないマイルストーン・プロジェクトも隠す */
export function filterTasks(projects: ProjectDetail[], match: (t: Task) => boolean): ProjectDetail[] {
  return projects
    .map((p) => ({
      ...p,
      milestones: p.milestones.map((m) => ({ ...m, tasks: m.tasks.filter(match) })).filter((m) => m.tasks.length > 0),
    }))
    .filter((p) => p.milestones.length > 0);
}

/** ガントの行の並べ方。ブラウザに覚えておく（覚えていなければ options の先頭） */
export function useGanttGroupBy<T extends GanttGroupBy>(key: string, options: readonly [T, ...T[]]) {
  const [v, setV] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return options.find((o) => o === saved) ?? options[0];
    } catch {
      return options[0];
    }
  });
  const change = (x: T) => {
    setV(x);
    try {
      localStorage.setItem(key, x);
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [v, change] as const;
}

export function GroupBySwitch<T extends GanttGroupBy>({ options, value, onChange }: { options: readonly T[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
      {options.map((g) => (
        <button key={g} className={`px-3 py-1 text-sm ${value === g ? 'bg-slate-700 text-white' : 'bg-white hover:bg-slate-100'}`} onClick={() => onChange(g)}>
          {GANTT_GROUP_BY_LABELS[g]}
        </button>
      ))}
    </div>
  );
}

export function GanttLegend() {
  return (
    <p className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      <span>バーをドラッグで日程を移動、右端をドラッグで期限を変更（後続も同じ稼働日数だけ連動）、クリックで編集、右クリックで「このタスク以降をずらす」</span>
      <span><span className="mr-1 inline-block h-2.5 w-5 rounded-sm border border-dashed border-slate-500 align-middle" />待ちタスク</span>
      <span><span className="mr-1 inline-block h-2.5 w-5 rounded-sm border-2 border-red-600 align-middle" />期限超過</span>
      <span><span className="text-amber-500">◆</span> マイルストーン</span>
      <span><span className="mr-1 inline-block h-2.5 w-5 bg-slate-100 align-middle" />休日</span>
      <span><span className="text-red-400">┆</span> 今日</span>
      <span className="inline-flex items-center gap-0.5">
        実績
        {HEAT_LEVELS.map((l) => (
          <span key={l.label} className="inline-flex items-center gap-0.5 pl-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: HEAT_COLOR, opacity: l.opacity }} />
            {l.label}
          </span>
        ))}
      </span>
    </p>
  );
}
