/** タスクの依存関係（終了→開始）。先行タスクが終わってから後続タスクを始める。 */
export interface Dependency {
  predecessor_id: number;
  successor_id: number;
}

/** pred → succ を追加すると循環するか */
export function wouldCreateCycle(deps: readonly Dependency[], pred: number, succ: number): boolean {
  if (pred === succ) return true;
  const next = Map.groupBy(deps, (d) => d.predecessor_id);
  // succ から後続をたどって pred に戻れるなら循環
  const seen = new Set<number>();
  const stack = [succ];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === pred) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of next.get(id) ?? []) stack.push(d.successor_id);
  }
  return false;
}

/**
 * 日程が依存関係に反しているもの（後続の開始日が先行の期限以前）。
 * どちらかの日付が未設定なら判定しない。
 */
export function dependencyViolations<T extends { id: number; start_date: string | null; due_date: string | null }>(
  tasks: readonly T[],
  deps: readonly Dependency[],
): Dependency[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return deps.filter((d) => {
    const p = byId.get(d.predecessor_id);
    const s = byId.get(d.successor_id);
    return !!p?.due_date && !!s?.start_date && s.start_date <= p.due_date;
  });
}

/** タスクの終わり（期限。なければ開始日） */
const taskEnd = (t: { start_date: string | null; due_date: string | null }) => t.due_date ?? t.start_date;

/**
 * マイルストーンの期日を過ぎるタスクか（期限、なければ開始日が、期日より後）。
 * 完了したタスクと、どちらかの日付が未設定のものは判定しない。警告を出すだけで、保存は止めない。
 */
export function exceedsMilestone(
  t: { status: string; start_date: string | null; due_date: string | null },
  milestoneDue: string | null,
): boolean {
  const end = taskEnd(t);
  return t.status !== 'done' && !!milestoneDue && !!end && end > milestoneDue;
}

/** マイルストーンの期日を過ぎるタスクを、マイルストーンと組にして返す */
type DatedTask = { status: string; start_date: string | null; due_date: string | null };
export function milestoneOverruns<M extends { due_date: string | null; tasks: readonly DatedTask[] }>(
  milestones: readonly M[],
): { milestone: M; task: M['tasks'][number] }[] {
  return milestones.flatMap((m) => m.tasks.filter((t) => exceedsMilestone(t, m.due_date)).map((task) => ({ milestone: m, task })));
}
