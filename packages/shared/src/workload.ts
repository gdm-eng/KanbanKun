import { addDays, eachDay, isWorkday, startOfWeek, type CalendarOverrides } from './calendar.ts';

export type Grain = 'week' | 'month';

export interface Bucket {
  /** 週なら月曜の日付、月なら 'YYYY-MM' */
  key: string;
  from: string;
  to: string;
  label: string;
}

/** start を含む期間から count 個のバケツ（週または月）を作る */
export function makeBuckets(grain: Grain, start: string, count: number): Bucket[] {
  const out: Bucket[] = [];
  if (grain === 'week') {
    let from = startOfWeek(start);
    for (let i = 0; i < count; i++) {
      const to = addDays(from, 6);
      out.push({ key: from, from, to, label: `${Number(from.slice(5, 7))}/${Number(from.slice(8))}` });
      from = addDays(from, 7);
    }
  } else {
    let y = Number(start.slice(0, 4));
    let m = Number(start.slice(5, 7));
    for (let i = 0; i < count; i++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      out.push({ key, from: `${key}-01`, to: `${key}-${String(last).padStart(2, '0')}`, label: `${y}/${m}` });
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  }
  return out;
}

export interface LoadTask {
  id: number;
  kind: 'work' | 'wait';
  assignee_id: number | null;
  start_date: string | null;
  due_date: string | null;
  estimate_h: number | null;
}

/**
 * 作業タスクの予定工数を、開始日〜期限の稼働日に均等に割り振る。
 * 期限だけならその日に全部。期間内に稼働日がなければ期限日に全部。日付も工数もなければ対象外。
 */
export function spreadEstimate(t: LoadTask, overrides: CalendarOverrides = new Map()): Map<string, number> {
  const out = new Map<string, number>();
  if (t.kind !== 'work' || !t.estimate_h) return out;
  const start = t.start_date ?? t.due_date;
  const due = t.due_date ?? t.start_date;
  if (!start || !due) return out;
  const days = eachDay(start, due).filter((d) => isWorkday(d, overrides));
  if (days.length === 0) {
    out.set(due, t.estimate_h);
    return out;
  }
  const per = t.estimate_h / days.length;
  for (const d of days) out.set(d, per);
  return out;
}

export interface WorkloadCell {
  hours: number;
  capacity: number;
  /** このバケツに工数が入っているタスクと、その時間 */
  tasks: { id: number; hours: number }[];
}

/**
 * 担当者 × バケツの予定工数。担当者なしは key 0 にまとめる。
 * capacity = 1日の稼働上限 × バケツ内の稼働日数（未割当は 0）
 */
export function computeWorkload(
  tasks: readonly LoadTask[],
  users: readonly { id: number; daily_capacity_h: number }[],
  buckets: readonly Bucket[],
  overrides: CalendarOverrides = new Map(),
): Map<number, Map<string, WorkloadCell>> {
  const bucketOf = new Map<string, string>();
  const workdays = new Map<string, number>();
  for (const b of buckets) {
    let n = 0;
    for (const d of eachDay(b.from, b.to)) {
      bucketOf.set(d, b.key);
      if (isWorkday(d, overrides)) n++;
    }
    workdays.set(b.key, n);
  }

  const result = new Map<number, Map<string, WorkloadCell>>();
  const row = (uid: number) => {
    let r = result.get(uid);
    if (!r) {
      const cap = users.find((u) => u.id === uid)?.daily_capacity_h ?? 0;
      r = new Map(buckets.map((b) => [b.key, { hours: 0, capacity: cap * workdays.get(b.key)!, tasks: [] }]));
      result.set(uid, r);
    }
    return r;
  };
  for (const u of users) row(u.id);

  for (const t of tasks) {
    const perBucket = new Map<string, number>();
    for (const [d, h] of spreadEstimate(t, overrides)) {
      const key = bucketOf.get(d);
      if (key) perBucket.set(key, (perBucket.get(key) ?? 0) + h);
    }
    if (perBucket.size === 0) continue;
    const r = row(t.assignee_id ?? 0);
    for (const [key, h] of perBucket) {
      const cell = r.get(key)!;
      cell.hours += h;
      cell.tasks.push({ id: t.id, hours: h });
    }
  }
  return result;
}

export interface ActualCell {
  hours: number;
  /** 時間を記録したタスクと、その時間。id が null はその他雑務 */
  tasks: { id: number | null; hours: number }[];
}

/** 複数のセルを足し合わせる。同じタスクは1つにまとめる */
export function sumActuals(cells: readonly (ActualCell | undefined)[]): ActualCell {
  const byTask = new Map<number | null, number>();
  for (const c of cells) for (const t of c?.tasks ?? []) byTask.set(t.id, (byTask.get(t.id) ?? 0) + t.hours);
  return { hours: [...byTask.values()].reduce((s, h) => s + h, 0), tasks: [...byTask].map(([id, hours]) => ({ id, hours })) };
}

/** 記録した人 × バケツの実績工数。task_id が null の記録はその他雑務。記録のないところは入れない */
export function computeActuals(
  logs: readonly { user_id: number; task_id: number | null; work_date: string; hours: number }[],
  buckets: readonly Bucket[],
): Map<number, Map<string, ActualCell>> {
  const result = new Map<number, Map<string, ActualCell>>();
  for (const l of logs) {
    const key = buckets.find((b) => l.work_date >= b.from && l.work_date <= b.to)?.key;
    if (!key) continue;
    let row = result.get(l.user_id);
    if (!row) result.set(l.user_id, (row = new Map()));
    row.set(key, sumActuals([row.get(key), { hours: l.hours, tasks: [{ id: l.task_id, hours: l.hours }] }]));
  }
  return result;
}
