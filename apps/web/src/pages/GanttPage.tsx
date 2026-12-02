import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ProjectDetail, Task } from '@sps/shared';
import { get, useCalendar } from '../api.ts';
import { DependencyWarnings, GanttChart, HEAT_COLOR, HEAT_LEVELS, HideNonWorkdaysToggle, useHideNonWorkdays, ZoomSwitch, type Zoom } from '../components/GanttChart.tsx';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { Loading } from '../components/ui.tsx';

/** 全プロジェクトの俯瞰ガント */
export function GanttPage() {
  const [includeClosed, setIncludeClosed] = useState(false);
  const [zoom, setZoom] = useState<Zoom>('week');
  const [hideNonWorkdays, setHideNonWorkdays] = useHideNonWorkdays();
  const [projectId, setProjectId] = useState('');
  const q = useQuery({
    queryKey: ['gantt', includeClosed],
    queryFn: () => get<ProjectDetail[]>(`/gantt${includeClosed ? '?include_closed=1' : ''}`),
  });
  const cal = useCalendar();
  const [editing, setEditing] = useState<Task | null>(null);

  const projects = (q.data ?? []).filter((p) => !projectId || p.id === Number(projectId));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">ガントチャート</h1>
        <select className="input w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">全プロジェクト</option>
          {q.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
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
          <GanttChart projects={projects} zoom={zoom} overrides={cal.data} hideNonWorkdays={hideNonWorkdays} showProjectRows onOpenTask={setEditing} />
          <DependencyWarnings projects={projects} />
        </>
      )}
      {editing && <TaskDialog task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function GanttLegend() {
  return (
    <p className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      <span>バーをドラッグで日程を移動、右端をドラッグで期限を変更、クリックで編集</span>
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
