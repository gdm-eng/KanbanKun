import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NO_PROJECT_LABEL, type NoProjectGantt, type ProjectDetail, type Task } from '@kanbankun/shared';
import { get, useCalendar, useMe } from '../api.ts';
import { HideNonWorkdaysToggle, NO_PROJECT_ID, ScheduleWarnings, useHideNonWorkdays, ZoomSwitch, type Zoom } from '../components/GanttChart.tsx';
import { GanttSection } from '../components/GanttSection.tsx';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { Loading } from '../components/ui.tsx';
import { filterTasks, GanttLegend, GroupBySwitch, useGanttGroupBy } from './GanttPage.tsx';

const GROUP_BYS = ['date', 'project'] as const;

/** プロジェクトなしのタスクを、ほかと同じように描けるように、1つのプロジェクトの形にする */
function asProject({ tasks, work_days }: NoProjectGantt): ProjectDetail {
  const audit = { version: 0, updated_by: null, updated_at: '' };
  return {
    ...audit,
    id: NO_PROJECT_ID,
    name: NO_PROJECT_LABEL,
    description: '',
    start_date: null,
    end_date: null,
    status: 'active',
    category_id: null,
    status_note: '',
    status_note_updated_at: null,
    progress: null,
    milestones: [{ ...audit, id: NO_PROJECT_ID, project_id: NO_PROJECT_ID, name: '', due_date: null, sort_order: 0, progress: null, tasks }],
    dependencies: [],
    work_days,
  };
}

/** 自分が担当するタスクだけのガント。プロジェクトなしのタスクも出す */
export function MyGanttPage() {
  const me = useMe();
  const myId = me.data?.id;
  const [showDone, setShowDone] = useState(false);
  const [zoom, setZoom] = useState<Zoom>('day');
  const [hideNonWorkdays, setHideNonWorkdays] = useHideNonWorkdays();
  const [groupBy, setGroupBy] = useGanttGroupBy('myGanttGroupBy', GROUP_BYS);
  const [editing, setEditing] = useState<Task | null>(null);
  const cal = useCalendar();
  const q = useQuery({
    queryKey: ['gantt', showDone],
    queryFn: () => get<ProjectDetail[]>(`/gantt${showDone ? '?include_closed=1' : ''}`),
  });
  const own = useQuery({
    queryKey: ['gantt-no-project', myId],
    queryFn: () => get<NoProjectGantt>(`/gantt/no-project?assignee_id=${myId}`),
    enabled: myId !== undefined,
  });

  // 後続の連動には、ほかの人のタスクも使う
  const all = useMemo(() => (q.data && own.data ? [...q.data, asProject(own.data)] : null), [q.data, own.data]);
  const projects = useMemo(
    () => filterTasks(all ?? [], (t) => t.assignee_id === myId && (showDone || t.status !== 'done')),
    [all, myId, showDone],
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">マイガント</h1>
        <GroupBySwitch options={GROUP_BYS} value={groupBy} onChange={setGroupBy} />
        <label className="flex items-center gap-1 text-sm text-slate-600">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> 完了したものも表示
        </label>
        <div className="ml-auto flex items-center gap-3">
          <HideNonWorkdaysToggle value={hideNonWorkdays} onChange={setHideNonWorkdays} />
          <ZoomSwitch zoom={zoom} onChange={setZoom} />
        </div>
      </div>
      <GanttLegend />
      <Loading q={q.data ? own : q} />
      {all && cal.data && (
        <>
          <GanttSection projects={projects} allProjects={all} zoom={zoom} overrides={cal.data} hideNonWorkdays={hideNonWorkdays} showProjectRows groupBy={groupBy} onOpenTask={setEditing} projectTools={false} />
          <ScheduleWarnings projects={projects} />
        </>
      )}
      {editing && <TaskDialog task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
