import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  addDays,
  NO_GROUP_LABEL,
  NO_PROJECT_LABEL,
  UNASSIGNED_LABEL,
  computeWorkload,
  makeBuckets,
  startOfWeek,
  todayString,
  type Bucket,
  type Grain,
  type ProjectSummary,
  type TaskRow,
  type WorkloadCell,
} from '@kanbankun/shared';
import { get, useCalendar, useCategories, useGroups, useUsers } from '../api.ts';
import { VIZ } from '../components/Dashboard.tsx';
import { fmtDate, fmtH, Loading, Modal } from '../components/ui.tsx';

// 稼働率の段階（青の単色・薄→濃）。100% を超えたら状態色（critical）＋「!」
const STEPS = [
  { upTo: 0.25, bg: '#cde2fb', fg: '#0b0b0b', label: '〜25%' },
  { upTo: 0.5, bg: '#9ec5f4', fg: '#0b0b0b', label: '〜50%' },
  { upTo: 0.75, bg: '#6da7ec', fg: '#0b0b0b', label: '〜75%' },
  { upTo: 1.0, bg: '#2a78d6', fg: '#ffffff', label: '〜100%' },
];

function cellStyle(c: WorkloadCell) {
  if (c.hours <= 0) return { background: 'transparent', color: '#94a3b8' };
  if (c.capacity <= 0) return { background: '#f1f5f9', color: '#334155' };
  const r = c.hours / c.capacity;
  if (r > 1.0001) return { background: VIZ.critical, color: '#ffffff' };
  const s = STEPS.find((x) => r <= x.upTo) ?? STEPS[STEPS.length - 1]!;
  return { background: s.bg, color: s.fg };
}

const COUNTS: Record<Grain, number[]> = { week: [8, 12, 26], month: [6, 12] };

/** 表の行。group はグループの小計（メンバーの予定・上限の合計） */
type LoadRow =
  | { type: 'user'; key: string; name: string; capacity: number; cells: Map<string, WorkloadCell>; indent: boolean }
  | { type: 'group'; key: string; name: string; color?: string; members: number; cells: Map<string, WorkloadCell> };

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

const GROUP_ROWS_KEY = 'workloadGroupRows';

/** 「グループごとにまとめる」の設定。ブラウザに覚えておく */
function useGroupRows() {
  const [v, setV] = useState(() => {
    try {
      return localStorage.getItem(GROUP_ROWS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const change = (x: boolean) => {
    setV(x);
    try {
      localStorage.setItem(GROUP_ROWS_KEY, x ? '1' : '0');
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [v, change] as const;
}

/** 担当者の負荷: 予定工数を開始日〜期限の稼働日に均等に割り振り、週または月ごとに集計する */
export function WorkloadPage() {
  const [grain, setGrain] = useState<Grain>('week');
  const [count, setCount] = useState(12);
  const [start, setStart] = useState(startOfWeek(todayString()));
  const [projectId, setProjectId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [includeDone, setIncludeDone] = useState(false);
  const [groupId, setGroupId] = useState('');
  const [groupRows, setGroupRows] = useGroupRows();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const groups = useGroups();
  const [detail, setDetail] = useState<{ userName: string; bucket: Bucket; cell: WorkloadCell } | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  const users = useUsers();
  const cal = useCalendar();
  const categories = useCategories();
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });
  const params = new URLSearchParams({ kind: 'work' });
  if (projectId) params.set('project_id', projectId);
  if (categoryId) params.set('category_id', categoryId);
  if (!includeDone) params.set('status', 'todo,doing,hold');
  const tasks = useQuery({ queryKey: ['tasks', 'workload', params.toString()], queryFn: () => get<TaskRow[]>(`/tasks?${params}`) });

  const buckets = useMemo(() => makeBuckets(grain, start, count), [grain, start, count]);
  const activeUsers = useMemo(() => users.data?.filter((u) => u.active) ?? [], [users.data]);
  const load = useMemo(
    () => (tasks.data && cal.data ? computeWorkload(tasks.data, activeUsers, buckets, cal.data) : null),
    [tasks.data, cal.data, activeUsers, buckets],
  );
  const taskById = useMemo(() => new Map((tasks.data ?? []).map((t) => [t.id, t])), [tasks.data]);
  const unestimated = tasks.data?.filter((t) => !t.estimate_h || (!t.start_date && !t.due_date)).length ?? 0;

  // ---- 行: グループで絞り込み、まとめるときはグループの小計の下にメンバーを並べる ----
  const shownUsers = activeUsers.filter((u) =>
    !groupId ? true : groupId === 'none' ? u.group_id === null : u.group_id === Number(groupId),
  );
  const userRow = (u: (typeof activeUsers)[number], indent: boolean): LoadRow => ({
    type: 'user', key: `u${u.id}`, name: u.name, capacity: u.daily_capacity_h, cells: load!.get(u.id)!, indent,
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
        rows.push({ type: 'group', key, name: h.name, color: h.color, members: members.length, cells: sumCells(members.map((u) => load.get(u.id)!), buckets) });
        if (!collapsed.has(key)) rows.push(...members.map((u) => userRow(u, true)));
      }
    } else {
      rows.push(...shownUsers.map((u) => userRow(u, false)));
    }
    const unassigned = load.get(0);
    if ((!groupId || groupId === 'none') && unassigned && [...unassigned.values()].some((c) => c.hours > 0)) {
      rows.push({ type: 'user', key: 'u0', name: UNASSIGNED_LABEL, capacity: 0, cells: unassigned, indent: false });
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
    setStart(g === 'week' ? startOfWeek(todayString()) : `${todayString().slice(0, 7)}-01`);
  };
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
          <option value="">全プロジェクト（完了以外）</option>
          {projects.data?.filter((p) => p.status !== 'closed').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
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
          <input type="checkbox" checked={includeDone} onChange={(e) => setIncludeDone(e.target.checked)} /> 完了タスクも含める
        </label>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <span>稼働率（予定工数 ÷ 稼働上限）:</span>
        {STEPS.map((s) => (
          <span key={s.label} className="flex items-center gap-1">
            <span className="inline-block h-3 w-5 rounded-sm" style={{ background: s.bg }} />
            {s.label}
          </span>
        ))}
        <span className="flex items-center gap-1">
          <span className="inline-block h-3 w-5 rounded-sm" style={{ background: VIZ.critical }} />! 上限超過
        </span>
        <span className="text-slate-500">セルの数字は予定工数。クリックで内訳{groupRows && '。グループの行はメンバーの合計（上限もメンバーの合計）'}</span>
      </div>

      <Loading q={tasks} />
      {load && (
        <div className="card overflow-x-auto">
          <table className="w-full border-separate border-spacing-0.5">
            <thead>
              <tr>
                <th className="th sticky left-0 z-10 min-w-32">担当者</th>
                {buckets.map((b) => (
                  <th key={b.key} className="th min-w-14 text-center tabular-nums">{b.label}{grain === 'week' ? '〜' : ''}</th>
                ))}
                <th className="th text-right">合計</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const r = u.cells;
                const total = buckets.reduce((s, b) => s + r.get(b.key)!.hours, 0);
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
                      const pct = c.capacity > 0 ? Math.round((c.hours / c.capacity) * 100) : null;
                      return (
                        <td key={b.key} className="p-0">
                          <button
                            className="h-9 w-full rounded-sm text-center text-xs tabular-nums outline-offset-1 hover:outline hover:outline-2 hover:outline-slate-700"
                            style={cellStyle(c)}
                            disabled={c.hours <= 0}
                            onClick={() => setDetail({ userName: u.name, bucket: b, cell: c })}
                            onMouseMove={(e) =>
                              setHover({
                                x: e.clientX,
                                y: e.clientY,
                                text: `${u.name}・${fmtDate(b.from)}〜${fmtDate(b.to)}\n予定 ${fmtH(c.hours)} / 上限 ${fmtH(c.capacity)}${pct != null ? `（${pct}%）` : ''}\nタスク ${c.tasks.length}件`,
                              })
                            }
                            onMouseLeave={() => setHover(null)}
                            aria-label={`${u.name} ${b.label} 予定${fmtH(c.hours)}${over ? ' 上限超過' : ''}`}
                          >
                            {c.hours > 0 ? `${over ? '! ' : ''}${Math.round(c.hours)}` : ''}
                          </button>
                        </td>
                      );
                    })}
                    <td className={`td text-right tabular-nums ${isGroup ? 'bg-slate-100' : ''}`}>{fmtH(total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {unestimated > 0 && (
        <p className="mt-2 text-xs text-slate-500">
          予定工数か日付が入っていない作業タスクが {unestimated} 件あり、負荷には含まれていません。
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
          <p className="mb-2 text-sm text-slate-600">
            予定 {fmtH(detail.cell.hours)}
            {detail.cell.capacity > 0 && ` ／ 上限 ${fmtH(detail.cell.capacity)}（${Math.round((detail.cell.hours / detail.cell.capacity) * 100)}%）`}
          </p>
          <table className="w-full">
            <thead><tr><th className="th">タスク</th><th className="th">期間</th><th className="th text-right">この期間</th></tr></thead>
            <tbody>
              {[...detail.cell.tasks].sort((a, b) => b.hours - a.hours).map(({ id, hours }) => {
                const t = taskById.get(id)!;
                return (
                  <tr key={id}>
                    <td className="td">
                      {t.project_id === null ? t.name : <Link className="text-blue-700 hover:underline" to={`/projects/${t.project_id}`}>{t.name}</Link>}
                      <div className="text-xs text-slate-500">{t.project_name ?? NO_PROJECT_LABEL}</div>
                    </td>
                    <td className="td whitespace-nowrap text-xs tabular-nums text-slate-600">{fmtDate(t.start_date)}〜{fmtDate(t.due_date)}</td>
                    <td className="td text-right tabular-nums">{fmtH(hours)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Modal>
      )}
    </div>
  );
}

/** 月初の日付を n か月ずらす */
function addMonths(d: string, n: number) {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7)) - 1 + n;
  const t = new Date(Date.UTC(y, m, 1));
  return t.toISOString().slice(0, 10);
}
