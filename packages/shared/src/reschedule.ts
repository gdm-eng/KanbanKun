import { nextWorkday, prevWorkday, shiftWorkdays, workdayDiff, type CalendarOverrides } from './calendar.ts';
import { dependencyViolations, milestoneOverruns, type Dependency } from './dependencies.ts';

/**
 * 日程の変更案（ドラッグの連動・まとめてずらす）と、保存した計画との比較。
 * ずらす量はすべて稼働日で数え、動かした先は休日に置かない。
 */

export interface TaskDates {
  start_date: string | null;
  due_date: string | null;
}
type PlanTask = TaskDates & { id: number; status: string };
type PlanMilestone = { id: number; due_date: string | null; tasks: readonly PlanTask[] };

export interface SchedulePlan {
  /** ずらす稼働日数（負なら前倒し） */
  delta: number;
  tasks: { id: number; before: TaskDates; after: TaskDates }[];
  milestones: { id: number; before: string; after: string }[];
}

const sameDates = (a: TaskDates, b: TaskDates) => a.start_date === b.start_date && a.due_date === b.due_date;
const datesOf = (t: TaskDates): TaskDates => ({ start_date: t.start_date, due_date: t.due_date });

/** 休日にかかる端を稼働日に寄せてから n 稼働日動かす（所要稼働日数は変わらない） */
function moveDates(t: TaskDates, n: number, o: CalendarOverrides): TaskDates {
  const start = t.start_date && nextWorkday(t.start_date, o);
  let due = t.due_date && prevWorkday(t.due_date, o);
  if (start && due && due < start) due = start; // 期間がすべて休日
  return { start_date: start && shiftWorkdays(start, n, o), due_date: due && shiftWorkdays(due, n, o) };
}

/** タスクを n 稼働日ずらす。0 なら（休日にかかっていても）変えない。片方だけの日付は、ある方だけ動かす */
export function shiftTask(t: TaskDates, n: number, overrides: CalendarOverrides = new Map()): TaskDates {
  return n === 0 ? datesOf(t) : moveDates(t, n, overrides);
}

/** 後続（後続の後続も）を重複なしで返す。完了したタスクは含めず、その先もたどらない */
export function downstreamIds(tasks: readonly { id: number; status: string }[], deps: readonly Dependency[], id: number): Set<number> {
  const status = new Map(tasks.map((t) => [t.id, t.status]));
  const next = Map.groupBy(deps, (d) => d.predecessor_id);
  const out = new Set<number>();
  const stack = [id];
  while (stack.length) {
    for (const d of next.get(stack.pop()!) ?? []) {
      const s = d.successor_id;
      if (s === id || out.has(s) || !status.has(s) || status.get(s) === 'done') continue;
      out.add(s);
      stack.push(s);
    }
  }
  return out;
}

/**
 * タスクを1つ動かしたときの変更案。後続も同じ稼働日数だけずらす。
 * move は開始日（なければ期限）を、resize は期限を target に持っていく。
 * target が休日なら、動かした向きの先にある稼働日に合わせる。
 */
export function planCascade(
  tasks: readonly PlanTask[],
  deps: readonly Dependency[],
  drag: { id: number; mode: 'move' | 'resize'; target: string },
  overrides: CalendarOverrides = new Map(),
): SchedulePlan {
  const t = tasks.find((x) => x.id === drag.id);
  const anchor = t && (drag.mode === 'move' ? (t.start_date ?? t.due_date) : t.due_date);
  if (!t || !anchor || drag.target === anchor) return { delta: 0, tasks: [], milestones: [] };
  const snapped = drag.target > anchor ? nextWorkday(drag.target, overrides) : prevWorkday(drag.target, overrides);

  let delta: number;
  let after: TaskDates;
  if (drag.mode === 'move') {
    const base = moveDates(t, 0, overrides);
    delta = workdayDiff((base.start_date ?? base.due_date)!, snapped, overrides);
    after = moveDates(t, delta, overrides);
  } else {
    const due = t.start_date && snapped < t.start_date ? t.start_date : snapped;
    delta = workdayDiff(anchor, due, overrides);
    after = { start_date: t.start_date, due_date: due };
  }

  const ids = delta === 0 ? new Set<number>() : downstreamIds(tasks, deps, t.id);
  const changes = [
    { id: t.id, before: datesOf(t), after },
    ...tasks.filter((x) => ids.has(x.id)).map((x) => ({ id: x.id, before: datesOf(x), after: shiftTask(x, delta, overrides) })),
  ];
  return { delta, tasks: changes.filter((c) => !sameDates(c.before, c.after)), milestones: [] };
}

/** 起点の日以降に始まる（開始日がなければ期限の）未完了タスクを、まとめてずらす変更案 */
export function planRangeShift(
  milestones: readonly PlanMilestone[],
  range: { from: string; milestoneIds: ReadonlySet<number>; delta: number; moveMilestones: boolean },
  overrides: CalendarOverrides = new Map(),
): SchedulePlan {
  const { from, delta } = range;
  if (delta === 0) return { delta, tasks: [], milestones: [] };
  const targets = milestones.filter((m) => range.milestoneIds.has(m.id));
  return {
    delta,
    tasks: targets
      .flatMap((m) => m.tasks)
      .filter((t) => {
        const begin = t.start_date ?? t.due_date;
        return t.status !== 'done' && begin !== null && begin >= from;
      })
      .map((t) => ({ id: t.id, before: datesOf(t), after: shiftTask(t, delta, overrides) })),
    milestones: range.moveMilestones
      ? targets.flatMap((m) =>
          m.due_date && m.due_date >= from ? [{ id: m.id, before: m.due_date, after: shiftWorkdays(m.due_date, delta, overrides) }] : [],
        )
      : [],
  };
}

/** 変更案を当てはめたマイルストーンとタスク（元の値は変えない） */
export function applyPlan<M extends PlanMilestone>(milestones: readonly M[], plan: SchedulePlan): M[] {
  const ts = new Map(plan.tasks.map((c) => [c.id, c.after]));
  const ms = new Map(plan.milestones.map((c) => [c.id, c.after]));
  return milestones.map((m) => ({
    ...m,
    due_date: ms.get(m.id) ?? m.due_date,
    tasks: m.tasks.map((t) => ({ ...t, ...ts.get(t.id) })),
  }));
}

/** 変更案で新しく増える警告の数（もともと出ている警告は数えない） */
export function planImpact(milestones: readonly PlanMilestone[], deps: readonly Dependency[], plan: SchedulePlan) {
  const violations = (ms: readonly PlanMilestone[]) =>
    dependencyViolations(ms.flatMap((m) => m.tasks), deps).map((d) => `${d.predecessor_id}-${d.successor_id}`);
  const overruns = (ms: readonly PlanMilestone[]) => milestoneOverruns(ms).map((x) => (x.task as PlanTask).id);
  const added = <T>(before: T[], after: T[]) => {
    const seen = new Set(before);
    return after.filter((x) => !seen.has(x)).length;
  };
  const next = applyPlan(milestones, plan);
  return {
    violations: added(violations(milestones), violations(next)),
    overruns: added(overruns(milestones), overruns(next)),
  };
}

export interface TaskComparison {
  /** 計画を保存したときの日程。保存後に増えたタスクは null */
  base: TaskDates | null;
  changed: boolean;
  /** 開始・終わりが何稼働日ずれたか（正なら遅れ）。比べる日付がなければ null */
  startDelta: number | null;
  endDelta: number | null;
}
export interface MilestoneComparison {
  baseDue: string | null;
  dueDelta: number | null;
  /** 中のタスクのうち一番遅い終わり */
  end: string | null;
  endDelta: number | null;
}
export interface BaselineComparison {
  tasks: Map<number, TaskComparison>;
  milestones: Map<number, MilestoneComparison>;
}

/** 今の日程を、保存した計画と比べる */
export function compareBaseline(
  milestones: readonly PlanMilestone[],
  baseline: {
    tasks: readonly ({ task_id: number } & TaskDates)[];
    milestones: readonly { milestone_id: number; due_date: string | null }[];
  },
  overrides: CalendarOverrides = new Map(),
): BaselineComparison {
  const baseTasks = new Map(baseline.tasks.map((t) => [t.task_id, datesOf(t)]));
  const baseMs = new Map(baseline.milestones.map((m) => [m.milestone_id, m.due_date]));
  const diff = (a: string | null | undefined, b: string | null | undefined) => (a && b ? workdayDiff(a, b, overrides) : null);
  const endOf = (t: TaskDates | undefined) => t?.due_date ?? t?.start_date ?? null;
  const latest = (ds: (string | null)[]) => ds.reduce((a, b) => (b && (!a || b > a) ? b : a), null);

  const out: BaselineComparison = { tasks: new Map(), milestones: new Map() };
  for (const m of milestones) {
    for (const t of m.tasks) {
      const base = baseTasks.get(t.id);
      out.tasks.set(t.id, {
        base: base ?? null,
        changed: !base || !sameDates(base, t),
        startDelta: diff(base?.start_date, t.start_date),
        endDelta: diff(endOf(base), endOf(t)),
      });
    }
    const baseDue = baseMs.get(m.id) ?? null;
    const end = latest(m.tasks.map(endOf));
    out.milestones.set(m.id, {
      baseDue,
      dueDelta: diff(baseDue, m.due_date),
      end,
      endDelta: diff(latest(m.tasks.map((t) => endOf(baseTasks.get(t.id)))), end),
    });
  }
  return out;
}
