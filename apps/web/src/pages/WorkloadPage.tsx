import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  addDays,
  MISC_LABEL,
  NO_GROUP_LABEL,
  NO_PROJECT_LABEL,
  UNASSIGNED_LABEL,
  addMonths,
  computeActuals,
  computeWorkload,
  makeBuckets,
  startOfWeek,
  sumActuals,
  todayString,
  type ActualCell,
  type Bucket,
  type Grain,
  type ProjectSummary,
  type TaskRow,
  type WorkloadActuals,
  type WorkloadCell,
} from '@kanbankun/shared';
import { get, useCalendar, useCategories, useGroups, useUsers } from '../api.ts';
import { VIZ } from '../components/Dashboard.tsx';
import { HEAT_COLOR, HEAT_LEVELS } from '../components/GanttChart.tsx';
import { fmtDate, fmtH, Loading, Modal } from '../components/ui.tsx';

// 稼働率の段階（薄→濃）。予定は青、実績は緑。100% を超えたらどちらも状態色（critical）＋「!」
const PLAN_STEPS = [
  { upTo: 0.25, bg: '#cde2fb', fg: '#0b0b0b', label: '〜25%' },
  { upTo: 0.5, bg: '#9ec5f4', fg: '#0b0b0b', label: '〜50%' },
  { upTo: 0.75, bg: '#6da7ec', fg: '#0b0b0b', label: '〜75%' },
  { upTo: 1.0, bg: '#2a78d6', fg: '#ffffff', label: '〜100%' },
];

// 実績の緑は、ガントの実績と同じ色・同じ濃さにする
const ACTUAL_STEPS = PLAN_STEPS.map((s, i) => ({
  ...s,
  bg: `color-mix(in srgb, ${HEAT_COLOR} ${HEAT_LEVELS[i]!.opacity * 100}%, white)`,
  fg: '#0b0b0b',
}));

function cellStyle(hours: number, capacity: number, steps: typeof PLAN_STEPS) {
  if (hours <= 0) return { background: 'transparent', color: '#94a3b8' };
  if (capacity <= 0) return { background: '#f1f5f9', color: '#334155' };
  const r = hours / capacity;
  if (r > 1.0001) return { background: VIZ.critical, color: '#ffffff' };
  const s = steps.find((x) => r <= x.upTo) ?? steps[steps.length - 1]!;
  return { background: s.bg, color: s.fg };
}

/** 稼働率の色の見本 */
function StepLegend({ label, steps }: { label: string; steps: typeof PLAN_STEPS }) {
  return (
    <span className="flex flex-wrap items-center gap-3">
      <span>{label}:</span>
      {steps.map((s) => (
        <span key={s.label} className="flex items-center gap-1">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: s.bg }} />
          {s.label}
        </span>
      ))}
    </span>
  );
}

const COUNTS: Record<Grain, number[]> = { week: [8, 12, 26], month: [6, 12] };

/** 表の行。group はグループの小計（メンバーの予定・実績・上限の合計）。actuals は記録のあるところだけ */
type LoadRow =
  | { type: 'user'; key: string; name: string; capacity: number; cells: Map<string, WorkloadCell>; actuals: Map<string, ActualCell>; indent: boolean }
  | { type: 'group'; key: string; name: string; color?: string; members: number; cells: Map<string, WorkloadCell>; actuals: Map<string, ActualCell> };

/** 複数の人のセルを足し合わせる（グループの小計用） */
function sumCells(rows: Map<string, WorkloadCell>[], buckets: Bucket[]): Map<string, WorkloadCell> {
  const out = new Map<string, WorkloadCell>();
  for (const b of buckets) {
    const cs = rows.map((r) => r.get(b.key)!);
    out.set(b.key, {
      hours: cs.reduce((s, c) => s + c.hours, 0),
      capacity: cs.reduce((s, c) => s + c.capacity, 0),
      tasks: cs.flatMap((c) => c.tasks),
    });
  }
  return out;
}

const NO_ACTUAL: ActualCell = { hours: 0, tasks: [] };

/** 最初に出す期間の始まり。実績も出すときは、実績のある過去（4週・3か月）から */
function defaultStart(grain: Grain, withActuals: boolean) {
  const today = todayString();
  return grain === 'week' ? addDays(startOfWeek(today), withActuals ? -28 : 0) : addMonths(today, withActuals ? -3 : 0);
}

/** オン・オフの設定。ブラウザに覚えておく */
function useStoredFlag(storageKey: string, initial: boolean) {
  const [v, setV] = useState(() => {
    try {
      const s = localStorage.getItem(storageKey);
      return s === null ? initial : s === '1';
    } catch {
      return initial;
    }
  });
  const change = (x: boolean) => {
    setV(x);
    try {
      localStorage.setItem(storageKey, x ? '1' : '0');
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [v, change] as const;
}

/** 担当者の負荷: 予定工数を開始日〜期限の稼働日に均等に割り振り、週または月ごとに集計する。実績（記録した人の分）と並べて見られる */
export function WorkloadPage() {
  const [grain, setGrain] = useState<Grain>('week');
  const [count, setCount] = useState(12);
  const [showActuals, setShowActuals] = useStoredFlag('workloadShowActuals', true);
  const [start, setStart] = useState(() => defaultStart('week', showActuals));
  const [projectId, setProjectId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [groupRows, setGroupRows] = useStoredFlag('workloadGroupRows', false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const groups = useGroups();
  const [detail, setDetail] = useState<{ userName: string; bucket: Bucket; cell: WorkloadCell; actual: ActualCell } | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  const users = useUsers();
  const cal = useCalendar();
  const categories = useCategories();
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });
  // 終わった仕事も、その期間の負荷だったことに変わりはないので、完了したタスク・プロジェクトも含める
  const params = new URLSearchParams({ kind: 'work', include_closed: '1' });
  if (projectId) params.set('project_id', projectId);
  if (categoryId) params.set('category_id', categoryId);
  const tasks = useQuery({ queryKey: ['tasks', 'workload', params.toString()], queryFn: () => get<TaskRow[]>(`/tasks?${params}`) });

  const buckets = useMemo(() => makeBuckets(grain, start, count), [grain, start, count]);
  const activeUsers = useMemo(() => users.data?.filter((u) => u.active) ?? [], [users.data]);
  const load = useMemo(
    () => (tasks.data && cal.data ? computeWorkload(tasks.data, activeUsers, buckets, cal.data) : null),
    [tasks.data, cal.data, activeUsers, buckets],
  );
  const actualParams = new URLSearchParams({ from: buckets[0]!.from, to: buckets[buckets.length - 1]!.to });
  if (projectId) actualParams.set('project_id', projectId);
  if (categoryId) actualParams.set('category_id', categoryId);
  const actualLogs = useQuery({
    queryKey: ['worklogs', 'workload', actualParams.toString()],
    queryFn: () => get<WorkloadActuals>(`/workload/actuals?${actualParams}`),
    enabled: showActuals,
  });
  const actuals = useMemo(() => computeActuals((showActuals && actualLogs.data?.logs) || [], buckets), [showActuals, actualLogs.data, buckets]);
  const actualsOf = (userId: number) => actuals.get(userId) ?? new Map<string, ActualCell>();
  const taskById = useMemo(
    () => new Map<number, WorkloadActuals['tasks'][number]>([...(actualLogs.data?.tasks ?? []), ...(tasks.data ?? [])].map((t) => [t.id, t])),
    [tasks.data, actualLogs.data],
  );
  // 入力を促すためのものなので、未完了のタスクだけ数える
  const unestimated = tasks.data?.filter((t) => t.status !== 'done' && (!t.estimate_h || (!t.start_date && !t.due_date))).length ?? 0;

  // ---- 行: グループで絞り込み、まとめるときはグループの小計の下にメンバーを並べる ----
  const shownUsers = activeUsers.filter((u) =>
    !groupId ? true : groupId === 'none' ? u.group_id === null : u.group_id === Number(groupId),
  );
  const userRow = (u: (typeof activeUsers)[number], indent: boolean): LoadRow => ({
    type: 'user', key: `u${u.id}`, name: u.name, capacity: u.daily_capacity_h, cells: load!.get(u.id)!, actuals: actualsOf(u.id), indent,
  });
  const rows: LoadRow[] = [];
  if (load) {
    if (groupRows) {
      const heads = [
        ...(groups.data ?? []).map((g) => ({ id: g.id as number | null, name: g.name, color: g.color as string | undefined })),
        { id: null, name: NO_GROUP_LABEL, color: undefined },
      ];
      for (const h of heads) {
        const members = shownUsers.filter((u) => u.group_id === h.id);
        if (members.length === 0) continue;
        const key = `g${h.id ?? 0}`;
        rows.push({
          type: 'group', key, name: h.name, color: h.color, members: members.length,
          cells: sumCells(members.map((u) => load.get(u.id)!), buckets),
          actuals: new Map(buckets.map((b) => [b.key, sumActuals(members.map((u) => actualsOf(u.id).get(b.key)))])),
        });
        if (!collapsed.has(key)) rows.push(...members.map((u) => userRow(u, true)));
      }
    } else {
      rows.push(...shownUsers.map((u) => userRow(u, false)));
    }
    const unassigned = load.get(0);
    if ((!groupId || groupId === 'none') && unassigned && [...unassigned.values()].some((c) => c.hours > 0)) {
      rows.push({ type: 'user', key: 'u0', name: UNASSIGNED_LABEL, capacity: 0, cells: unassigned, actuals: new Map(), indent: false });
    }
  }
  const toggle = (k: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const changeGrain = (g: Grain) => {
    setGrain(g);
    setCount(12);
    setStart(defaultStart(g, showActuals));
  };
  const toggleActuals = (v: boolean) => {
    // 期間を動かしていなければ、その表示に合った最初の期間にする
    if (start === defaultStart(grain, showActuals)) setStart(defaultStart(grain, v));
    setShowActuals(v);
  };
  const today = todayString();
  const shift = (n: number) => setStart(grain === 'week' ? addDays(start, n * 7) : addMonths(start, n));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-lg font-bold">担当者の負荷</h1>
        <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
          {(['week', 'month'] as Grain[]).map((g) => (
            <button key={g} className={`px-3 py-1 text-sm ${grain === g ? 'bg-slate-700 text-white' : 'bg-white hover:bg-slate-100'}`} onClick={() => changeGrain(g)}>
              {g === 'week' ? '週' : '月'}
            </button>
          ))}
        </div>
        <select className="input w-auto" value={count} onChange={(e) => setCount(Number(e.target.value))}>
          {COUNTS[grain].map((n) => <option key={n} value={n}>{n}{grain === 'week' ? '週' : 'か月'}</option>)}
        </select>
        <button className="btn btn-sm" onClick={() => shift(grain === 'week' ? -4 : -3)}>◀</button>
        <button className="btn btn-sm" onClick={() => changeGrain(grain)}>今日</button>
        <button className="btn btn-sm" onClick={() => shift(grain === 'week' ? 4 : 3)}>▶</button>
        <select className="input w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">全プロジェクト</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="input w-auto" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">全業務区分</option>
          <option value="none">区分なし</option>
          {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input w-auto" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">全グループ</option>
          <option value="none">{NO_GROUP_LABEL}</option>
          {groups.data?.filter((g) => g.active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <label className="flex items-center gap-1 text-sm text-slate-600">
          <input type="checkbox" checked={groupRows} onChange={(e) => setGroupRows(e.target.checked)} /> グループごとにまとめる
        </label>
        <label className="flex items-center gap-1 text-sm text-slate-600">
          <input type="checkbox" checked={showActuals} onChange={(e) => toggleActuals(e.target.checked)} /> 実績も表示
        </label>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <StepLegend label="予定工数 ÷ 稼働上限" steps={PLAN_STEPS} />
        {showActuals && <StepLegend label="実績工数 ÷ 稼働上限" steps={ACTUAL_STEPS} />}
        <span className="flex items-center gap-1">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: VIZ.critical }} />! 上限超過
        </span>
        <span className="text-slate-500">{showActuals ? `上の段が予定、下の段が記録した実績${projectId || categoryId ? '' : `（${MISC_LABEL}を含む）`}` : 'セルの数字は予定工数'}。クリックで内訳{groupRows && '。グループの行はメンバーの合計（上限もメンバーの合計）'}</span>
      </div>

      <Loading q={tasks} />
      {showActuals && <Loading q={actualLogs} />}
      {load && (
        <div className="card overflow-x-auto">
          <table className="w-full border-separate border-spacing-0.5">
            <thead>
              <tr>
                <th className="th sticky left-0 z-10 min-w-32">担当者</th>
                {buckets.map((b) => (
                  <th
                    key={b.key}
                    className={`th min-w-14 text-center tabular-nums ${today >= b.from && today <= b.to ? 'border-b-2 border-b-slate-600 text-slate-900' : ''}`}
                    title={today >= b.from && today <= b.to ? (grain === 'week' ? '今週' : '今月') : undefined}
                  >
                    {b.label}{grain === 'week' ? '〜' : ''}
                  </th>
                ))}
                <th className="th text-right">合計</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const r = u.cells;
                const total = buckets.reduce((s, b) => s + r.get(b.key)!.hours, 0);
                const actualTotal = buckets.reduce((s, b) => s + (u.actuals.get(b.key)?.hours ?? 0), 0);
                const isGroup = u.type === 'group';
                return (
                  <tr key={u.key} className={isGroup ? 'font-semibold' : ''}>
                    <td className={`td sticky left-0 z-10 whitespace-nowrap ${isGroup ? 'bg-slate-100' : 'bg-white'}`}>
                      {u.type === 'group' ? (
                        <button className="flex items-center gap-1.5 text-left" onClick={() => toggle(u.key)}>
                          <span className="w-3 text-slate-500">{collapsed.has(u.key) ? '▸' : '▾'}</span>
                          <span className="inline-block h-3 w-3 rounded-full" style={{ background: u.color ?? '#cbd5e1' }} />
                          {u.name}
                          <span className="text-xs font-normal text-slate-500">{u.members}人</span>
                        </button>
                      ) : (
                        <span className={u.indent ? 'pl-5' : ''}>
                          {u.name}
                          {u.capacity > 0 && <span className="ml-1 text-xs text-slate-400">{u.capacity}h/日</span>}
                        </span>
                      )}
                    </td>
                    {buckets.map((b) => {
                      const c = r.get(b.key)!;
                      const over = c.capacity > 0 && c.hours > c.capacity + 1e-6;
                      const a = u.actuals.get(b.key) ?? NO_ACTUAL;
                      const actualOver = c.capacity > 0 && a.hours > c.capacity + 1e-6;
                      const pct = (h: number) => (c.capacity > 0 ? `（${Math.round((h / c.capacity) * 100)}%）` : '');
                      return (
                        <td key={b.key} className="p-0">
                          <button
                            className="block w-full rounded-sm text-center text-xs tabular-nums outline-offset-1 hover:outline hover:outline-2 hover:outline-slate-700"
                            disabled={c.hours <= 0 && a.hours <= 0}
                            onClick={() => setDetail({ userName: u.name, bucket: b, cell: c, actual: a })}
                            onMouseMove={(e) =>
                              setHover({
                                x: e.clientX,
                                y: e.clientY,
                                text: `${u.name}・${fmtDate(b.from)}〜${fmtDate(b.to)}\n上限 ${fmtH(c.capacity)}\n予定 ${fmtH(c.hours)}${pct(c.hours)} タスク${c.tasks.length}件${showActuals ? `\n実績 ${fmtH(a.hours)}${pct(a.hours)}` : ''}`,
                              })
                            }
                            onMouseLeave={() => setHover(null)}
                            aria-label={`${u.name} ${b.label} 予定${fmtH(c.hours)}${over ? ' 上限超過' : ''}${showActuals ? ` 実績${fmtH(a.hours)}${actualOver ? ' 上限超過' : ''}` : ''}`}
                          >
                            <span className={`flex items-center justify-center rounded-sm ${showActuals ? 'h-6' : 'h-9'}`} style={cellStyle(c.hours, c.capacity, PLAN_STEPS)}>
                              {c.hours > 0 ? `${over ? '! ' : ''}${Math.round(c.hours)}` : ''}
                            </span>
                            {showActuals && (
                              <span className="mt-0.5 flex h-6 items-center justify-center rounded-sm" style={cellStyle(a.hours, c.capacity, ACTUAL_STEPS)}>
                                {a.hours > 0 ? `${actualOver ? '! ' : ''}${Math.round(a.hours * 10) / 10}` : ''}
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                    <td className={`td text-right tabular-nums ${isGroup ? 'bg-slate-100' : ''}`}>
                      {showActuals ? (
                        <>
                          <div className="whitespace-nowrap"><span className="mr-1 text-xs font-normal text-slate-500">予定</span>{fmtH(total)}</div>
                          <div className="whitespace-nowrap"><span className="mr-1 text-xs font-normal text-slate-500">実績</span>{fmtH(actualTotal)}</div>
                        </>
                      ) : fmtH(total)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {unestimated > 0 && (
        <p className="mt-2 text-xs text-slate-500">
          予定工数か日付が入っていない未完了の作業タスクが {unestimated} 件あり、負荷には含まれていません。
        </p>
      )}

      {hover && (
        <div
          className="pointer-events-none fixed z-50 whitespace-pre rounded-md bg-slate-900 px-2.5 py-1.5 text-xs text-white shadow-lg"
          style={{ left: hover.x + 12, top: hover.y + 12 }}
        >
          {hover.text}
        </div>
      )}

      {detail && (
        <Modal title={`${detail.userName}：${detail.bucket.from} 〜 ${detail.bucket.to}`} onClose={() => setDetail(null)}>
          <DetailTable cell={detail.cell} actual={showActuals ? detail.actual : null} taskById={taskById} />
        </Modal>
      )}
    </div>
  );
}

/** セルの内訳。実績も出すときは、予定のあるタスクに、予定になかったタスクとその他雑務を足して並べる */
function DetailTable({ cell, actual, taskById }: { cell: WorkloadCell; actual: ActualCell | null; taskById: Map<number, WorkloadActuals['tasks'][number]> }) {
  const ratio = (h: number) => (cell.capacity > 0 ? `（${Math.round((h / cell.capacity) * 100)}%）` : '');
  const rows = new Map<number | null, { plan?: number; actual?: number }>(cell.tasks.map((t) => [t.id, { plan: t.hours }]));
  for (const t of actual?.tasks ?? []) rows.set(t.id, { ...rows.get(t.id), actual: t.hours });
  // 予定の多い順 → 予定のないものは実績の多い順 → その他雑務
  const sorted = [...rows].sort(([x, a], [y, b]) => Number(x === null) - Number(y === null) || (b.plan ?? 0) - (a.plan ?? 0) || (b.actual ?? 0) - (a.actual ?? 0));
  return (
    <>
      <p className="mb-2 text-sm text-slate-600">
        予定 {fmtH(cell.hours)}{ratio(cell.hours)}
        {actual && <> ／ 実績 {fmtH(actual.hours)}{ratio(actual.hours)}</>}
        {cell.capacity > 0 && <> ／ 上限 {fmtH(cell.capacity)}</>}
      </p>
      <table className="w-full">
        <thead>
          <tr>
            <th className="th">タスク</th>
            <th className="th">期間</th>
            <th className="th text-right whitespace-nowrap">予定</th>
            {actual && <th className="th text-right whitespace-nowrap">実績</th>}
          </tr>
        </thead>
        <tbody>
          {sorted.map(([id, h]) => {
            const t = id === null ? null : taskById.get(id);
            return (
              <tr key={id ?? 'misc'}>
                <td className="td">
                  {!t ? MISC_LABEL : t.project_id === null ? t.name : <Link className="text-blue-700 hover:underline" to={`/projects/${t.project_id}`}>{t.name}</Link>}
                  {t && <div className="text-xs text-slate-500">{t.project_name ?? NO_PROJECT_LABEL}</div>}
                </td>
                <td className="td whitespace-nowrap text-xs tabular-nums text-slate-600">{t && (t.start_date || t.due_date) ? `${fmtDate(t.start_date)}〜${fmtDate(t.due_date)}` : '—'}</td>
                <td className="td text-right tabular-nums">{fmtH(h.plan)}</td>
                {actual && <td className="td text-right tabular-nums">{fmtH(h.actual)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">どちらも、この期間の分です。予定は、今の日程で予定工数を稼働日に均等に割り振っています。</p>
    </>
  );
}
