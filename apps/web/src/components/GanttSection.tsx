import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { compareBaseline, type BaselineDetail, type ProjectDetail, type RescheduleInput, type RescheduleResult, type SchedulePlan, type Task } from '@kanbankun/shared';
import { api, ApiErr, get } from '../api.ts';
import { BaselineControls } from './BaselineControls.tsx';
import { GanttChart, NO_PROJECT_ID, type GanttChartProps } from './GanttChart.tsx';
import { ReschedulePanel, UndoBar } from './ReschedulePanel.tsx';
import { ShiftRangeDialog } from './ShiftRangeDialog.tsx';

/** 確定前の変更案 */
export interface Draft {
  /** 変更案を作った時点のプロジェクト。確定にはこの version を送る（その後に他の人が変えていたら衝突にする） */
  project: ProjectDetail;
  plan: SchedulePlan;
  /** ドラッグしたタスク（まとめてずらすときは null） */
  originId: number | null;
  /** 内訳でチェックを外したタスク */
  excluded: ReadonlySet<number>;
}

interface Undo {
  projectId: number;
  input: RescheduleInput;
}

type Props = Omit<GanttChartProps, 'draft' | 'comparison' | 'onDragPlan' | 'onTaskMenu'> & {
  /** まとめてずらすボタンと計画との比較を出す（マイガントでは出さない） */
  projectTools?: boolean;
};

/** 日程を保存する。プロジェクトなしのタスクは後続がなく、動くのは1件だけなので、タスクの更新として保存する */
async function saveSchedule(projectId: number, input: RescheduleInput): Promise<RescheduleResult> {
  if (projectId !== NO_PROJECT_ID) return api('POST', `/projects/${projectId}/reschedule`, input);
  const { id, ...body } = input.tasks[0]!;
  return { tasks: [await api<Task>('PUT', `/tasks/${id}`, body)], milestones: [] };
}

/** 変更案を、確定で送る形にする */
function toInput(project: ProjectDetail, plan: SchedulePlan): RescheduleInput {
  const tasks = new Map(project.milestones.flatMap((m) => m.tasks).map((t) => [t.id, t.version]));
  const milestones = new Map(project.milestones.map((m) => [m.id, m.version]));
  return {
    tasks: plan.tasks.map((c) => ({ id: c.id, version: tasks.get(c.id)!, ...c.after })),
    milestones: plan.milestones.map((c) => ({ id: c.id, version: milestones.get(c.id)!, due_date: c.after })),
  };
}

/** ガントチャートと、その操作（後続の連動・まとめてずらす・元に戻す・計画との比較） */
export function GanttSection({ projects, allProjects, projectTools = true, ...chart }: Props) {
  const { overrides } = chart;
  const [draftState, setDraft] = useState<Draft | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null);
  const [range, setRange] = useState<{ project: ProjectDetail; from?: string } | null>(null);
  const [baselineId, setBaselineId] = useState<number | null>(null);
  const [onlyChanged, setOnlyChanged] = useState(false);

  // まとめてずらすボタンと計画との比較は、プロジェクトが1つに決まっているときだけ使える
  const target = projectTools && allProjects.length === 1 ? allProjects[0]! : null;
  // プロジェクトの絞り込みを変えて見えなくなった変更案は、出さない
  const draft = draftState && allProjects.some((p) => p.id === draftState.project.id) ? draftState : null;
  const plan = useMemo(
    () => draft && { ...draft.plan, tasks: draft.plan.tasks.filter((c) => !draft.excluded.has(c.id)) },
    [draft],
  );

  // ---- 保存と、元に戻す ----
  const save = useMutation({
    mutationFn: ({ project, plan }: { project: ProjectDetail; plan: SchedulePlan }) =>
      saveSchedule(project.id, toInput(project, plan)),
    onSuccess: (r, { project, plan }) => {
      setDraft(null);
      setUndo({
        projectId: project.id,
        input: {
          tasks: plan.tasks.map((c, i) => ({ id: c.id, version: r.tasks[i]!.version, ...c.before })),
          milestones: plan.milestones.map((c, i) => ({ ...r.milestones[i]!, due_date: c.before })),
        },
      });
    },
    // 他の人が先に変えていたら、古い日程をもとにした変更案は捨てる
    onError: (e) => e instanceof ApiErr && e.isConflict && setDraft(null),
  });
  const revert = useMutation({
    mutationFn: (u: Undo) => saveSchedule(u.projectId, u.input),
    onSettled: () => setUndo(null),
  });

  const propose = (project: ProjectDetail, p: SchedulePlan, originId: number | null) => {
    setUndo(null);
    // 1つだけ動かすドラッグは、確認なしですぐ保存する
    if (originId !== null && p.tasks.length === 1) save.mutate({ project, plan: p });
    else setDraft({ project, plan: p, originId, excluded: new Set() });
  };

  useEffect(() => {
    if (!draft && !menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenu(null);
      if (!save.isPending) setDraft(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, menu, save.isPending]);

  // ---- 計画との比較 ----
  const baseline = useQuery({
    queryKey: ['baseline', baselineId],
    queryFn: () => get<BaselineDetail>(`/baselines/${baselineId}`),
    enabled: baselineId !== null && target !== null,
  });
  const base = baselineId !== null && target && baseline.data?.project_id === target.id ? baseline.data : null;
  const comparison = useMemo(() => (base && target ? compareBaseline(target.milestones, base, overrides) : null), [base, target, overrides]);

  const shown = useMemo(() => {
    if (!comparison || !onlyChanged) return projects;
    const moving = new Set(plan?.tasks.map((c) => c.id));
    const keep = (t: Task) => comparison.tasks.get(t.id)?.changed || moving.has(t.id);
    return projects.map((p) => ({ ...p, milestones: p.milestones.map((m) => ({ ...m, tasks: m.tasks.filter(keep) })) }));
  }, [projects, comparison, onlyChanged, plan]);

  const visible = useMemo(() => new Set(shown.flatMap((p) => p.milestones.flatMap((m) => m.tasks.map((t) => t.id)))), [shown]);

  const projectOf = (t: Task) => allProjects.find((p) => p.milestones.some((m) => m.id === t.milestone_id));

  return (
    <>
      {projectTools && (
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            className="btn btn-sm"
            disabled={!target || !!draft}
            title={target ? undefined : 'プロジェクトを1つ選ぶと使えます（タスクの右クリックからも使えます）'}
            onClick={() => target && setRange({ project: target })}
          >
            まとめてずらす
          </button>
          {target ? (
            <BaselineControls
              key={target.id}
              projectId={target.id}
              value={base ? baselineId : null}
              onChange={setBaselineId}
              onlyChanged={onlyChanged}
              onOnlyChanged={setOnlyChanged}
            />
          ) : (
            <span className="text-xs text-slate-500">プロジェクトを1つ選ぶと、まとめてずらす・計画との比較が使えます</span>
          )}
        </div>
      )}

      <GanttChart
        {...chart}
        projects={shown}
        allProjects={allProjects}
        draft={plan}
        comparison={comparison}
        onDragPlan={propose}
        // プロジェクトなしのタスクには「以降」がないので、メニューを出さない
        onTaskMenu={(task, x, y) => projectOf(task) && setMenu({ task, x, y })}
      />

      {/* 帯に隠れる一番下の行まで、画面を送れるようにする */}
      {draft && <div className="h-20" />}

      {menu && (
        <div className="fixed inset-0 z-40" onPointerDown={() => setMenu(null)} onContextMenu={(e) => e.preventDefault()}>
          <div className="card absolute py-1" style={{ left: Math.min(menu.x, window.innerWidth - 260), top: Math.min(menu.y, window.innerHeight - 60) }} onPointerDown={(e) => e.stopPropagation()}>
            <button
              className="block w-full px-3 py-1.5 text-left text-sm hover:bg-slate-100"
              onClick={() => {
                const project = projectOf(menu.task);
                if (project) setRange({ project, from: menu.task.start_date ?? menu.task.due_date ?? undefined });
                setMenu(null);
              }}
            >
              このタスク以降をずらす…
            </button>
          </div>
        </div>
      )}
      {range && (
        <ShiftRangeDialog
          project={range.project}
          initialFrom={range.from}
          overrides={overrides}
          onPreview={(p) => {
            setRange(null);
            propose(range.project, p, null);
          }}
          onClose={() => setRange(null)}
        />
      )}
      {draft && plan && (
        <ReschedulePanel
          draft={draft}
          plan={plan}
          hiddenCount={plan.tasks.filter((c) => !visible.has(c.id)).length}
          saving={save.isPending}
          onExclude={(excluded) => setDraft({ ...draft, excluded })}
          onConfirm={(p) => save.mutate({ project: draft.project, plan: p })}
          onCancel={() => setDraft(null)}
        />
      )}
      {!draft && undo && (
        <UndoBar
          taskCount={undo.input.tasks.length}
          milestoneCount={undo.input.milestones.length}
          pending={revert.isPending}
          onUndo={() => revert.mutate(undo)}
          onClose={() => setUndo(null)}
        />
      )}
    </>
  );
}
