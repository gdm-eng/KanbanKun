import { countWorkdays, type CalendarOverrides } from './calendar.ts';

export interface ProgressInput {
  kind: 'work' | 'wait';
  status: string;
  progress: number;
  estimate_h: number | null;
}

/** タスクの進捗率。完了にしたタスクは 100%。 */
export function taskProgress(t: Pick<ProgressInput, 'status' | 'progress'>): number {
  return t.status === 'done' ? 100 : Math.max(0, Math.min(100, t.progress));
}

/**
 * マイルストーン/プロジェクトの進捗率。
 * work タスクだけを使い、予定工数で加重平均する。予定工数の合計が 0 なら単純平均。
 * 対象タスクがなければ null。
 */
export function aggregateProgress(tasks: readonly ProgressInput[]): number | null {
  const work = tasks.filter((t) => t.kind === 'work');
  if (work.length === 0) return null;
  const totalEst = work.reduce((s, t) => s + (t.estimate_h ?? 0), 0);
  if (totalEst > 0) {
    return work.reduce((s, t) => s + taskProgress(t) * (t.estimate_h ?? 0), 0) / totalEst;
  }
  return work.reduce((s, t) => s + taskProgress(t), 0) / work.length;
}

/**
 * 予定進捗率（遅れ判定用）: 今日までに経過した稼働日数 ÷ 全稼働日数。
 * 期間が未設定なら null。
 */
export function plannedProgress(
  start: string | null,
  end: string | null,
  today: string,
  overrides?: CalendarOverrides,
): number | null {
  if (!start || !end || end < start) return null;
  if (today < start) return 0;
  if (today >= end) return 100;
  const total = countWorkdays(start, end, overrides);
  if (total === 0) return null;
  return (countWorkdays(start, today, overrides) / total) * 100;
}

/** 期限を過ぎていて未完了か */
export function isOverdue(t: { status: string; due_date: string | null }, today: string): boolean {
  return t.status !== 'done' && !!t.due_date && t.due_date < today;
}

/**
 * 次のマイルストーン（今いるところ）。並び順で最初の、まだ済んでいないもの。
 * 済んでいる = タスクがあってすべて完了、またはタスクがなく期日が今日より前。
 */
export function nextMilestone<M extends { id: number; name: string; due_date: string | null; tasks: readonly ProgressInput[] }>(
  milestones: readonly M[],
  today: string,
): { id: number; name: string; due_date: string | null; index: number; progress: number | null } | null {
  const i = milestones.findIndex((m) =>
    m.tasks.length ? m.tasks.some((t) => t.status !== 'done') : !m.due_date || m.due_date >= today,
  );
  if (i < 0) return null;
  const m = milestones[i];
  return { id: m.id, name: m.name, due_date: m.due_date, index: i + 1, progress: aggregateProgress(m.tasks) };
}
