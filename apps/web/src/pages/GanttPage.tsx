import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NO_GROUP_LABEL, type ProjectDetail, type Task, type User } from '@kanbankun/shared';
import { get, useCalendar, useGroups, useUsers } from '../api.ts';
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

/** 全プロジェクトの俯瞰ガント */
export function GanttPage() {
  const [includeClosed, setIncludeClosed] = useState(false);
  const [zoom, setZoom] = useState<Zoom>('week');
  const [hideNonWorkdays, setHideNonWorkdays] = useHideNonWorkdays();
  const [projectId, setProjectId] = useState('');
  const [groupBy, setGroupBy] = useGanttGroupBy();
  const [groupId, setGroupId] = useState('');
  const users = useUsers();
  const groups = useGroups();
  const q = useQuery({
    queryKey: ['gantt', includeClosed],
    queryFn: () => get<ProjectDetail[]>(`/gantt${includeClosed ? '?include_closed=1' : ''}`),
  });
  const cal = useCalendar();
  const [editing, setEditing] = useState<Task | null>(null);

  const selected = (q.data ?? []).filter((p) => !projectId || p.id === Number(projectId));
  const projects = filterByGroup(selected, groupId, users.data ?? []);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">ガントチャート</h1>
        <select className="input w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">全プロジェクト</option>
          {q.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="input w-auto" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">全グループ</option>
          <option value="none">{NO_GROUP_LABEL}（未割当を含む）</option>
          {groups.data?.filter((g) => g.active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
          {(Object.keys(GANTT_GROUP_BY_LABELS) as GanttGroupBy[]).map((g) => (
            <button
              key={g}
              className={`px-3 py-1 text-sm ${groupBy === g ? 'bg-slate-700 text-white' : 'bg-white hover:bg-slate-100'}`}
              onClick={() => setGroupBy(g)}
            >
              {GANTT_GROUP_BY_LABELS[g]}
            </button>
          ))}
        </div>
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

/**
 * 担当者の所属グループでタスクを絞る（'none' はグループなし・未割当）。
 * 絞り込んだときは、タスクの残らないマイルストーン・プロジェクトも隠す。
 */
function filterByGroup(projects: ProjectDetail[], groupId: string, users: User[]): ProjectDetail[] {
  if (!groupId) return projects;
  const groupOf = new Map(users.map((u) => [u.id, u.group_id]));
  const match = (t: Task) => {
    const g = t.assignee_id === null ? null : (groupOf.get(t.assignee_id) ?? null);
    return groupId === 'none' ? g === null : g === Number(groupId);
  };
  return projects
    .map((p) => ({
      ...p,
      milestones: p.milestones.map((m) => ({ ...m, tasks: m.tasks.filter(match) })).filter((m) => m.tasks.length > 0),
    }))
    .filter((p) => p.milestones.length > 0);
}

const GROUP_BY_KEY = 'ganttGroupBy';

/** ガントの行の並べ方。ブラウザに覚えておく */
function useGanttGroupBy() {
  const [v, setV] = useState<GanttGroupBy>(() => {
    try {
      return localStorage.getItem(GROUP_BY_KEY) === 'group' ? 'group' : 'project';
    } catch {
      return 'project';
    }
  });
  const change = (x: GanttGroupBy) => {
    setV(x);
    try {
      localStorage.setItem(GROUP_BY_KEY, x);
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [v, change] as const;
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
