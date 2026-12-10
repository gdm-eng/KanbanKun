import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Link } from 'react-router';
import {
  addDays,
  dayOfWeek,
  dependencyViolations,
  milestoneOverruns,
  eachDay,
  isOverdue,
  isWorkday,
  parseDate,
  planCascade,
  startOfWeek,
  todayString,
  NO_GROUP_LABEL,
  UNASSIGNED_LABEL,
  type BaselineComparison,
  type CalendarOverrides,
  type Group,
  type ProjectDetail,
  type SchedulePlan,
  type Task,
  type TaskComparison,
  type User,
  compareLoginId,
} from '@kanbankun/shared';
import { useCategories, useGroups, useUsers } from '../api.ts';
import { fmtDate } from './ui.tsx';

export type Zoom = 'day' | 'week' | 'month';
const DAY_WIDTH: Record<Zoom, number> = { day: 28, week: 10, month: 3 };
export const ZOOM_LABELS: Record<Zoom, string> = { day: '日', week: '週', month: '月' };

const ROW_H = 32;
const HEADER_H = 48;
const LEFT_W = 320;
const DAY_MS = 86_400_000;

/** 実績ヒートマップの色と、時間ごとの濃さ（2h未満 / 4h未満 / 6h未満 / 6h以上） */
export const HEAT_COLOR = '#059669';
export const HEAT_LEVELS = [
  { label: '〜2h', opacity: 0.25 },
  { label: '〜4h', opacity: 0.45 },
  { label: '〜6h', opacity: 0.65 },
  { label: '6h〜', opacity: 0.9 },
] as const;
function heatOpacity(hours: number) {
  return HEAT_LEVELS[hours < 2 ? 0 : hours < 4 ? 1 : hours < 6 ? 2 : 3].opacity;
}

type Row =
  | { type: 'project'; p: ProjectDetail }
  | { type: 'milestone'; p: ProjectDetail; m: ProjectDetail['milestones'][number] }
  /** グループ別の表示で使う見出し（グループ・担当者） */
  | { type: 'group'; key: string; label: string; color?: string; count: number }
  | { type: 'person'; key: string; label: string; count: number }
  /** note: 行の右端に出す補足（プロジェクト別では担当者、グループ別ではプロジェクト名） */
  | { type: 'task'; t: Task; note: string };

/** 行の並べ方。プロジェクト → マイルストーン → タスク / グループ → 担当者 → タスク / タスクだけを日付順（マイガント） */
export type GanttGroupBy = 'project' | 'group' | 'date';
export const GANTT_GROUP_BY_LABELS: Record<GanttGroupBy, string> = { project: 'プロジェクト別', group: 'グループ別', date: '日付順' };

/** プロジェクトなしのタスクをまとめた、仮のプロジェクトの ID（マイガントで使う。DB にはない） */
export const NO_PROJECT_ID = 0;

export interface GanttChartProps {
  projects: ProjectDetail[];
  /** 絞り込む前のプロジェクト。画面に出ていない後続も連動させるために使う */
  allProjects: ProjectDetail[];
  zoom: Zoom;
  overrides: CalendarOverrides;
  /** 非稼働日（休日）の列を詰めて表示する */
  hideNonWorkdays?: boolean;
  /** 全体ガントではプロジェクトの行を出す */
  showProjectRows?: boolean;
  /** 行の並べ方（既定はプロジェクト別） */
  groupBy?: GanttGroupBy;
  /** 予定がすべて過去でも、最初に今日を見せる（マイガント） */
  pastFocusToday?: boolean;
  onOpenTask: (t: Task) => void;
  /** 確定前の変更案。元の位置を点線で残し、変わらないタスクは薄くする。この間はドラッグできない */
  draft: SchedulePlan | null;
  /** 保存した計画との比較（比べないときは null） */
  comparison: BaselineComparison | null;
  /** バーを動かし終えたとき。plan には後続の分も入っている */
  onDragPlan: (project: ProjectDetail, plan: SchedulePlan, taskId: number) => void;
  /** タスクを右クリックしたとき */
  onTaskMenu: (t: Task, x: number, y: number) => void;
}

/** 稼働日数のずれの表示（+5日 / -2日） */
export const fmtDelta = (n: number) => `${n > 0 ? '+' : ''}${n}日`;
const deltaClass = (n: number) => (n > 0 ? 'fill-red-600' : n < 0 ? 'fill-emerald-700' : 'fill-slate-600');

/** 計画と比べたときに、バーの右に出す文字 */
function comparisonLabel(c: TaskComparison): { text: string; className: string } | null {
  if (!c.base) return { text: '追加', className: 'fill-blue-700' };
  if (c.endDelta) return { text: fmtDelta(c.endDelta), className: deltaClass(c.endDelta) };
  if (c.startDelta) return { text: `開始 ${fmtDelta(c.startDelta)}`, className: deltaClass(c.startDelta) };
  return null;
}

/**
 * 日付と横位置（列）の対応。非稼働日を隠すときは、その日の列をなくして詰める。
 * 隠さないときは 1日 = 1列。
 */
interface Axis {
  /** 表示する日（列の並び） */
  cols: string[];
  /** d より前にある列の数 = d の左端の列位置 */
  before: (d: string) => number;
  /** d 以前にある列の数 = d の右端の列位置 */
  upto: (d: string) => number;
  /** d を n 列ずらした日。edge は d が隠れた日のとき、どちら側の列を基準にするか */
  shift: (d: string, n: number, edge: 'start' | 'end') => string;
  isVisible: (d: string) => boolean;
}

function buildAxis(days: string[], isVisible: (d: string) => boolean): Axis {
  const cols = days.filter(isVisible);
  const beforeMap = new Map<string, number>();
  let c = 0;
  for (const d of days) {
    beforeMap.set(d, c);
    if (isVisible(d)) c++;
  }
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const diff = (a: string, b: string) => Math.round((parseDate(b) - parseDate(a)) / DAY_MS);
  // 表示期間の外（ドラッグで外へ出したとき）は 1日 = 1列 とみなす
  const before = (d: string) => beforeMap.get(d) ?? (d < first ? -diff(d, first) : cols.length + diff(last, d) - 1);
  const upto = (d: string) => before(addDays(d, 1));
  const colDate = (i: number) => {
    if (cols.length === 0) return addDays(first, i);
    if (i < 0) return addDays(cols[0]!, i);
    if (i >= cols.length) return addDays(cols[cols.length - 1]!, i - cols.length + 1);
    return cols[i]!;
  };
  const shift = (d: string, n: number, edge: 'start' | 'end') => {
    if (n === 0) return d;
    return colDate((edge === 'start' ? before(d) : upto(d) - 1) + n);
  };
  return { cols, before, upto, shift, isVisible };
}

interface Drag {
  taskId: number;
  mode: 'move' | 'resize';
  startX: number;
  dx: number;
}

/**
 * ガントチャート。左に名前の列、右に SVG のタイムライン。
 * バーをドラッグすると日付を移動、右端をドラッグすると期限を変更する。後続も同じ稼働日数だけ一緒に動く。
 * 保存と確定前の状態は GanttSection が持つ。
 */
export function GanttChart({
  projects,
  allProjects,
  zoom,
  overrides,
  hideNonWorkdays = false,
  showProjectRows,
  groupBy = 'project',
  pastFocusToday = false,
  onOpenTask,
  draft,
  comparison,
  onDragPlan,
  onTaskMenu,
}: GanttChartProps) {
  const users = useUsers();
  const groups = useGroups();
  const categories = useCategories();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  const moved = useRef(false);
  const dw = DAY_WIDTH[zoom];
  const today = todayString();

  const toggle = (key: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  // ---- 行と表示期間 ----
  const rows = useMemo(() => {
    const userList = users.data ?? [];
    const userName = (id: number | null) => userList.find((u) => u.id === id)?.name ?? '';
    if (groupBy === 'group') return buildGroupRows(projects, userList, groups.data ?? [], collapsed);
    const out: Row[] = [];
    if (groupBy === 'date') {
      for (const it of taskItems(projects).sort(byDate)) out.push({ type: 'task', t: it.t, note: it.project });
      return out;
    }
    for (const p of projects) {
      if (showProjectRows) {
        out.push({ type: 'project', p });
        if (collapsed.has(`p${p.id}`)) continue;
      }
      for (const m of p.milestones) {
        if (p.id !== NO_PROJECT_ID) out.push({ type: 'milestone', p, m });
        if (collapsed.has(`m${m.id}`)) continue;
        for (const t of m.tasks) out.push({ type: 'task', t, note: userName(t.assignee_id) });
      }
    }
    return out;
  }, [projects, collapsed, showProjectRows, groupBy, users.data, groups.data]);

  const { from, days, focus } = useMemo(() => {
    const dates: string[] = [];
    // 日付順ではプロジェクトとマイルストーンの行を出さないので、タスクの日付だけで期間を決める
    const tasksOnly = groupBy === 'date';
    for (const p of projects) {
      if (p.start_date && !tasksOnly) dates.push(p.start_date);
      if (p.end_date && !tasksOnly) dates.push(p.end_date);
      for (const m of p.milestones) {
        if (m.due_date && !tasksOnly) dates.push(m.due_date);
        for (const t of m.tasks) {
          if (t.start_date) dates.push(t.start_date);
          if (t.due_date) dates.push(t.due_date);
        }
      }
    }
    // 確定前の変更案と、比べている計画の日程も入るようにする
    for (const c of draft?.tasks ?? []) dates.push(...[c.after.start_date, c.after.due_date].filter((d) => d !== null));
    for (const c of draft?.milestones ?? []) dates.push(c.after);
    for (const c of comparison?.tasks.values() ?? []) dates.push(...[c.base?.start_date, c.base?.due_date].filter((d) => d != null));
    for (const c of comparison?.milestones.values() ?? []) if (c.baseDue) dates.push(c.baseDue);
    dates.sort();
    // 最初に見せる位置: 予定の期間に今日が入っていれば今日、そうでなければ予定の最初
    const first = dates[0] ?? today;
    const last = dates[dates.length - 1] ?? today;
    const focus = today >= first && (today <= last || pastFocusToday) ? today : first;
    let from = addDays(startOfWeek(first < today ? first : today), -7);
    if (zoom === 'month') from = `${from.slice(0, 7)}-01`;
    const to = addDays(last > today ? last : today, zoom === 'day' ? 14 : 45);
    return { from, days: eachDay(from, to), focus };
  }, [projects, groupBy, pastFocusToday, today, zoom, draft, comparison]);

  const axis = useMemo(
    () => buildAxis(days, hideNonWorkdays ? (d) => isWorkday(d, overrides) : () => true),
    [days, hideNonWorkdays, overrides],
  );
  const { cols, before, upto } = axis;

  const scroller = useRef<HTMLDivElement>(null);
  // 今日（または予定の最初）へ移すのは、最初に表示したときと、目盛り（日・週・月、休日を詰めるか）を変えたときだけ。
  // バーを伸ばすなどしてデータが変わったときは、今見ている位置をそのまま保つ
  const shown = useRef<{ scale: string; from: string; axis: Axis } | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const scale = `${zoom}|${hideNonWorkdays}`;
    const prev = shown.current;
    shown.current = { scale, from, axis };
    if (!prev || prev.scale !== scale) {
      el.scrollLeft = Math.max(0, (axis.before(focus) - 7) * DAY_WIDTH[zoom]);
    } else if (prev.from !== from) {
      // 表示期間の始まりが前後にずれたら、その分だけずらして同じ日付を見せ続ける
      const shift = from < prev.from ? axis.before(prev.from) : -prev.axis.before(from);
      el.scrollLeft = Math.max(0, el.scrollLeft + shift * DAY_WIDTH[zoom]);
    }
  }, [focus, from, zoom, hideNonWorkdays, axis]);

  /** 1点を指す位置（マイルストーン・今日）。隠れた日なら列の境目 */
  const pointX = (d: string) => before(d) * dw + (axis.isVisible(d) ? dw / 2 : 0);
  const W = cols.length * dw;
  const H = rows.length * ROW_H;

  // ---- バー位置。ドラッグ中と確定前は、変更案（後続の分も含む）の日付で表示する ----
  const shiftCols = drag ? Math.round(drag.dx / dw) : 0;
  const dragId = drag?.taskId;
  const dragMode = drag?.mode;
  const dragged = useMemo(() => {
    if (dragId === undefined || !dragMode || !shiftCols) return null;
    const project = allProjects.find((p) => p.milestones.some((m) => m.tasks.some((t) => t.id === dragId)));
    if (!project) return null;
    const tasks = project.milestones.flatMap((m) => m.tasks);
    const t = tasks.find((x) => x.id === dragId)!;
    const byStart = dragMode === 'move' && t.start_date !== null;
    const anchor = byStart ? t.start_date : t.due_date;
    if (!anchor) return null;
    const target = axis.shift(anchor, shiftCols, byStart ? 'start' : 'end');
    return { project, plan: planCascade(tasks, project.dependencies, { id: dragId, mode: dragMode, target }, overrides) };
  }, [allProjects, axis, dragId, dragMode, shiftCols, overrides]);
  const plan = dragged?.plan ?? draft;
  const planned = useMemo(
    () => ({
      tasks: new Map(plan?.tasks.map((c) => [c.id, c.after])),
      milestones: new Map(plan?.milestones.map((c) => [c.id, c.after])),
    }),
    [plan],
  );
  const spanOf = (d: { start_date: string | null; due_date: string | null } | null | undefined) => {
    const start = d?.start_date ?? d?.due_date;
    const due = d?.due_date ?? d?.start_date;
    return start && due ? { start, due } : null;
  };
  const taskSpan = (t: Task) => spanOf(planned.tasks.get(t.id) ?? t);
  const barX = (s: { start: string; due: string }) => {
    const x = before(s.start) * dw;
    return { x, w: Math.max(4, (upto(s.due) - before(s.start)) * dw) };
  };

  const rowIndex = new Map<number, number>();
  rows.forEach((r, i) => r.type === 'task' && rowIndex.set(r.t.id, i));
  const allTasks = projects.flatMap((p) => p.milestones.flatMap((m) => m.tasks));
  const taskById = new Map(allTasks.map((t) => [t.id, t]));
  const workDays = projects.flatMap((p) => p.work_days ?? []);
  const deps = projects.flatMap((p) => p.dependencies);
  const violated = new Set(dependencyViolations(allTasks.map((t) => ({ ...t, ...planned.tasks.get(t.id) })), deps).map((d) => `${d.predecessor_id}-${d.successor_id}`));

  const onPointerDown = (e: ReactPointerEvent<SVGElement>, t: Task, mode: Drag['mode']) => {
    e.stopPropagation();
    if (e.button !== 0 || draft) return;
    (e.currentTarget.ownerSVGElement ?? (e.currentTarget as unknown as SVGSVGElement)).setPointerCapture(e.pointerId);
    moved.current = false;
    setDrag({ taskId: t.id, mode, startX: e.clientX, dx: 0 });
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 3) moved.current = true;
    setDrag({ ...drag, dx });
  };
  const onPointerUp = () => {
    if (!drag) return;
    const t = taskById.get(drag.taskId);
    setDrag(null);
    if (!t) return;
    if (!moved.current) {
      onOpenTask(t);
      return;
    }
    if (dragged?.plan.tasks.length) onDragPlan(dragged.project, dragged.plan, t.id);
  };
  const onContextMenu = (e: ReactMouseEvent, t: Task) => {
    e.preventDefault();
    if (!draft) onTaskMenu(t, e.clientX, e.clientY);
  };

  const catColor = (id: number | null) => categories.data?.find((c) => c.id === id)?.color;

  // ---- 描画 ----
  // 週の見出しは、休日を詰めて週の幅が狭くなったとき（年末年始など）に重ならないよう間引く
  let lastWeekLabelX = -Infinity;
  // 最初の月が数日しか出ないときは、次の月の見出しと重なるので、月の名前を出さない
  const secondMonth = cols.findIndex((d) => d.slice(0, 7) !== cols[0]!.slice(0, 7));
  const hideFirstMonth = secondMonth > 0 && secondMonth * dw < 100;
  const header = (
    <svg width={W} height={HEADER_H} className="block">
      {cols.map((d, i) => {
        const prev = cols[i - 1];
        const first = !prev || prev.slice(0, 7) !== d.slice(0, 7);
        let weekStart = prev ? startOfWeek(prev) !== startOfWeek(d) : dayOfWeek(d) === 1;
        if (weekStart && zoom === 'week') {
          if (i * dw - lastWeekLabelX < 40) weekStart = false;
          else lastWeekLabelX = i * dw;
        }
        return (
          <g key={d}>
            {first && (
              <>
                <line x1={i * dw} x2={i * dw} y1={0} y2={HEADER_H} className="stroke-slate-300" />
                {zoom === 'month' ? (
                  // 月の表示は幅が狭いので、年は最初と1月だけ上段に、月は下段に出す
                  <>
                    {(!prev || d.slice(5, 7) === '01') && (
                      <text x={i * dw + 4} y={17} className="fill-slate-700 text-[14px] font-semibold">
                        {d.slice(0, 4)}年
                      </text>
                    )}
                    <text x={i * dw + 4} y={40} className="fill-slate-500 text-[13px]">
                      {Number(d.slice(5, 7))}月
                    </text>
                  </>
                ) : (
                  !(i === 0 && hideFirstMonth) && (
                    <text x={i * dw + 4} y={17} className="fill-slate-700 text-[14px] font-semibold">
                      {d.slice(0, 4)}年{Number(d.slice(5, 7))}月
                    </text>
                  )
                )}
              </>
            )}
            {zoom === 'day' && (
              <text
                x={i * dw + dw / 2}
                y={40}
                textAnchor="middle"
                className={`text-[13px] ${!isWorkday(d, overrides) ? 'fill-red-400' : 'fill-slate-500'}`}
              >
                {Number(d.slice(8))}
              </text>
            )}
            {zoom === 'week' && weekStart && (
              <text x={i * dw + 2} y={40} className="fill-slate-500 text-[13px]">
                {fmtDate(d)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );


  return (
    <div ref={scroller} className="card relative max-h-[75vh] overflow-auto">
      <div style={{ width: LEFT_W + W }}>
        {/* 見出し */}
        <div className="sticky top-0 z-20 flex border-b border-slate-200 bg-white">
          <div className="sticky left-0 z-30 flex shrink-0 items-end border-r border-slate-200 bg-white px-3 pb-1 text-xs font-semibold text-slate-600" style={{ width: LEFT_W, height: HEADER_H }}>
            タスク
          </div>
          {header}
        </div>

        <div className="flex">
          {/* 名前の列 */}
          <div className="sticky left-0 z-10 shrink-0 border-r border-slate-200 bg-white" style={{ width: LEFT_W }}>
            {rows.map((r) => {
              if (r.type === 'project') {
                const key = `p${r.p.id}`;
                return (
                  <div key={key} className="flex w-full items-center bg-slate-100 px-2 text-sm font-bold" style={{ height: ROW_H }}>
                    <button
                      className="mr-1 w-4 shrink-0 self-stretch text-left text-slate-500 hover:text-slate-900"
                      aria-label={`${r.p.name} を${collapsed.has(key) ? '開く' : '畳む'}`}
                      aria-expanded={!collapsed.has(key)}
                      onClick={() => toggle(key)}
                    >
                      {collapsed.has(key) ? '▸' : '▾'}
                    </button>
                    {r.p.id === NO_PROJECT_ID ? (
                      <span className="truncate">{r.p.name}</span>
                    ) : (
                      <Link
                        className="truncate text-blue-700 hover:underline"
                        to={`/projects/${r.p.id}?view=gantt`}
                        title={`${r.p.name}（このプロジェクトのガントを開く）`}
                        // 変更案を確定していない間は、画面を移って失わないようにする
                        onClick={(e) => draft && e.preventDefault()}
                      >
                        {r.p.name}
                      </Link>
                    )}
                    {/* 名前の右の空いたところでも畳める */}
                    <button className="flex-1 self-stretch" tabIndex={-1} aria-hidden onClick={() => toggle(key)} />
                  </div>
                );
              }
              if (r.type === 'group' || r.type === 'person') {
                const isGroup = r.type === 'group';
                return (
                  <button
                    key={r.key}
                    className={`flex w-full items-center gap-1 px-2 text-left text-sm ${isGroup ? 'bg-slate-100 font-bold' : 'font-semibold'}`}
                    style={{ height: ROW_H, paddingLeft: isGroup ? 8 : 20 }}
                    onClick={() => toggle(r.key)}
                  >
                    <span className="w-4 text-slate-500">{collapsed.has(r.key) ? '▸' : '▾'}</span>
                    {r.type === 'group' && <span className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ background: r.color ?? '#cbd5e1' }} />}
                    <span className="truncate">{r.label}</span>
                    <span className="ml-auto shrink-0 text-xs font-normal text-slate-500">{r.count}件</span>
                  </button>
                );
              }
              if (r.type === 'milestone') {
                const key = `m${r.m.id}`;
                return (
                  <button key={key} className="flex w-full items-center gap-1 px-2 text-left text-sm font-semibold" style={{ height: ROW_H, paddingLeft: showProjectRows ? 20 : 8 }} onClick={() => toggle(key)}>
                    <span className="w-4 text-slate-500">{collapsed.has(key) ? '▸' : '▾'}</span>
                    <span className="text-amber-500">◆</span>
                    <span className="truncate">{r.m.name}</span>
                  </button>
                );
              }
              const t = r.t;
              return (
                <button
                  key={`t${t.id}`}
                  className="flex w-full items-center gap-1.5 px-2 text-left text-sm hover:bg-slate-50"
                  style={{ height: ROW_H, paddingLeft: groupBy === 'date' ? 12 : showProjectRows || groupBy === 'group' ? 44 : 32 }}
                  onClick={() => !draft && onOpenTask(t)}
                  onContextMenu={(e) => onContextMenu(e, t)}
                  title={t.name}
                >
                  {t.kind === 'wait' && <span className="shrink-0 rounded border border-dashed border-slate-400 px-0.5 text-[13px] text-slate-500">待ち</span>}
                  <span className={`truncate ${t.status === 'done' ? 'text-slate-400 line-through' : ''}`}>{t.name}</span>
                  <span className="ml-auto max-w-28 shrink-0 truncate text-xs text-slate-500">{r.note}</span>
                </button>
              );
            })}
            {rows.length === 0 && <div className="p-3 text-sm text-slate-400">表示するタスクがありません</div>}
          </div>

          {/* タイムライン */}
          <svg
            width={W}
            height={Math.max(H, ROW_H)}
            className={`block select-none ${drag ? (drag.mode === 'move' ? 'cursor-grabbing' : 'cursor-ew-resize') : ''}`}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDrag(null)}
          >
            <defs>
              <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M0,0 L8,4 L0,8 z" className="fill-slate-500" />
              </marker>
              <marker id="arrow-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M0,0 L8,4 L0,8 z" className="fill-red-500" />
              </marker>
            </defs>

            {/* 休日の網掛けと月の区切り。休日を詰めているときは、詰めた所（日の表示のみ）にも区切り線を引く */}
            {cols.map((d, i) => {
              const prev = cols[i - 1];
              if (!isWorkday(d, overrides)) return <rect key={d} x={i * dw} y={0} width={dw} height={H} className="fill-slate-100" />;
              if (prev && prev.slice(0, 7) !== d.slice(0, 7)) return <line key={d} x1={i * dw} x2={i * dw} y1={0} y2={H} className="stroke-slate-200" />;
              if (zoom === 'day' && prev && addDays(prev, 1) !== d) return <line key={d} x1={i * dw} x2={i * dw} y1={0} y2={H} className="stroke-slate-200" />;
              return null;
            })}
            {/* 行の区切り */}
            {rows.map((r, i) => (
              <line key={i} x1={0} x2={W} y1={(i + 1) * ROW_H} y2={(i + 1) * ROW_H} className={r.type === 'task' ? 'stroke-slate-100' : 'stroke-slate-200'} />
            ))}
            {/* 実績のヒートマップ（実績を入力した日の列を、時間に応じた濃さで塗る。バーの上下にはみ出して見える） */}
            {workDays.map((w) => {
              const i = rowIndex.get(w.task_id);
              if (i === undefined || !axis.isVisible(w.work_date)) return null;
              return (
                <rect
                  key={`w${w.task_id}-${w.work_date}`}
                  x={before(w.work_date) * dw}
                  y={i * ROW_H + 1}
                  width={dw}
                  height={ROW_H - 2}
                  fill={HEAT_COLOR}
                  fillOpacity={heatOpacity(w.hours)}
                >
                  <title>{`実績 ${fmtDate(w.work_date)} ${w.hours}h`}</title>
                </rect>
              );
            })}
            {/* 今日 */}
            <line x1={pointX(today)} x2={pointX(today)} y1={0} y2={H} className="stroke-red-400" strokeDasharray="4 3" />

            {rows.map((r, i) => {
              const y = i * ROW_H;
              if (r.type === 'project') {
                const { start_date: s, end_date: e } = r.p;
                if (!s || !e) return null;
                const x = before(s) * dw;
                const w = Math.max(0, upto(e) - before(s)) * dw;
                const prog = r.p.progress ?? 0;
                return (
                  <g key={`p${r.p.id}`}>
                    <rect x={x} y={y + 10} width={w} height={8} rx={2} className="fill-slate-400" />
                    <rect x={x} y={y + 10} width={(w * prog) / 100} height={8} rx={2} className="fill-slate-700" />
                  </g>
                );
              }
              if (r.type === 'group' || r.type === 'person') return null;
              if (r.type === 'milestone') {
                const due = planned.milestones.get(r.m.id) ?? r.m.due_date;
                const cmp = plan ? undefined : comparison?.milestones.get(r.m.id);
                // ◇ 前の期日（確定前なら今の期日、比較中なら計画の期日）
                const old = planned.milestones.has(r.m.id) ? r.m.due_date : (cmp?.baseDue ?? null);
                const at = due ?? old ?? (cmp ? cmp.end : null);
                if (!at) return null;
                const cx = pointX(at);
                const ox = old && old !== due ? pointX(old) : null;
                const cy = y + ROW_H / 2;
                const diamond = (x: number) => `M${x},${cy - 7} L${x + 7},${cy} L${x},${cy + 7} L${x - 7},${cy} Z`;
                return (
                  <g key={`m${r.m.id}`}>
                    {ox !== null && (
                      <>
                        <line x1={ox} x2={cx} y1={cy} y2={cy} className="stroke-slate-400" strokeDasharray="3 2" />
                        <path d={diamond(ox)} className="fill-white stroke-slate-500" />
                      </>
                    )}
                    {due && <path d={diamond(cx)} className="fill-amber-500" />}
                    <text x={Math.max(cx, ox ?? cx) + 10} y={cy + 5} className="fill-slate-600 text-[14px]">
                      {due && fmtDate(due)}
                      {cmp?.dueDelta ? <tspan className={`font-semibold ${deltaClass(cmp.dueDelta)}`}> {fmtDelta(cmp.dueDelta)}</tspan> : null}
                      {cmp?.end && (
                        <tspan dx={8}>
                          最終タスク {fmtDate(cmp.end)}
                          {cmp.endDelta ? <tspan className={`font-semibold ${deltaClass(cmp.endDelta)}`}> {fmtDelta(cmp.endDelta)}</tspan> : null}
                        </tspan>
                      )}
                    </text>
                  </g>
                );
              }
              const t = r.t;
              const cmp = plan ? undefined : comparison?.tasks.get(t.id);
              const baseSpan = cmp?.changed ? spanOf(cmp.base) : null;
              const base = baseSpan && barX(baseSpan);
              // 計画の日程は、バーの下の細い線で出す（見やすいように、ずれたタスクだけ）
              const baseLine = base && baseSpan && (
                <rect x={base.x} y={y + ROW_H - 7} width={base.w} height={4} rx={1} className="fill-slate-400">
                  <title>{`計画 ${baseSpan.start} 〜 ${baseSpan.due}`}</title>
                </rect>
              );
              const span = taskSpan(t);
              if (!span) return baseLine ? <g key={`t${t.id}`}>{baseLine}</g> : null;
              const { x, w } = barX(span);
              const barY = y + (comparison ? 4 : 6);
              const barH = ROW_H - (comparison ? 13 : 12);
              const label = cmp && comparisonLabel(cmp);
              const ghostSpan = planned.tasks.has(t.id) ? spanOf(t) : null;
              const ghost = ghostSpan && barX(ghostSpan);
              const isWait = t.kind === 'wait';
              const done = t.status === 'done';
              const overdue = isOverdue(t, today);
              const color = done ? '#94a3b8' : (catColor(t.category_id) ?? '#3b82f6');
              const prog = done ? 100 : t.progress;
              const dragging = drag?.taskId === t.id;
              return (
                <g key={`t${t.id}`} className={dragging ? 'opacity-80' : draft && !ghost ? 'opacity-30' : ''}>
                  {ghost && (
                    <rect x={ghost.x} y={barY} width={ghost.w} height={barH} rx={3} className="pointer-events-none fill-slate-100 stroke-slate-400" fillOpacity={0.6} strokeDasharray="3 2" />
                  )}
                  {baseLine}
                  <title>
                    {`${t.name}\n${span.start} 〜 ${span.due}${isWait ? '' : `\n進捗 ${prog}%`}${overdue ? '\n期限超過' : ''}`}
                  </title>
                  <rect
                    x={x}
                    y={barY}
                    width={w}
                    height={barH}
                    rx={3}
                    fill={isWait ? 'white' : color}
                    fillOpacity={isWait ? 1 : 0.35}
                    stroke={overdue ? '#dc2626' : isWait ? '#64748b' : color}
                    strokeWidth={overdue ? 2 : 1}
                    strokeDasharray={isWait ? '4 3' : undefined}
                    className={draft ? '' : 'cursor-grab'}
                    onPointerDown={(e) => onPointerDown(e, t, 'move')}
                    onContextMenu={(e) => onContextMenu(e, t)}
                  />
                  {!isWait && prog > 0 && (
                    <rect x={x} y={barY} width={(w * prog) / 100} height={barH} rx={3} fill={color} className="pointer-events-none" />
                  )}
                  {/* 右端: 期限の変更 */}
                  {t.start_date && t.due_date && !draft && (
                    <rect x={x + w - 6} y={barY} width={8} height={barH} fill="transparent" className="cursor-ew-resize" onPointerDown={(e) => onPointerDown(e, t, 'resize')} />
                  )}
                  {dragging && shiftCols !== 0 && (
                    <text x={x + w + 6} y={y + 20} className="fill-blue-700 text-[14px] font-semibold">
                      {fmtDate(span.start)}〜{fmtDate(span.due)}
                    </text>
                  )}
                  {label && (
                    // 依存関係の矢印の根元（8px）を避けて置く
                    <text x={Math.max(x + w, base ? base.x + base.w : 0) + 12} y={y + 20} className={`pointer-events-none text-[13px] font-semibold ${label.className}`}>
                      {label.text}
                    </text>
                  )}
                </g>
              );
            })}

            {/* 依存関係の矢印（先行の終わり → 後続の始まり）。動かしている間は、関係するものだけを出す */}
            {deps.map((d) => {
              if (plan && !planned.tasks.has(d.predecessor_id) && !planned.tasks.has(d.successor_id)) return null;
              const pi = rowIndex.get(d.predecessor_id);
              const si = rowIndex.get(d.successor_id);
              const p = taskById.get(d.predecessor_id);
              const s = taskById.get(d.successor_id);
              if (pi === undefined || si === undefined || !p || !s) return null;
              const ps = taskSpan(p);
              const ss = taskSpan(s);
              if (!ps || !ss) return null;
              const x1 = upto(ps.due) * dw;
              const y1 = pi * ROW_H + ROW_H / 2;
              const x2 = before(ss.start) * dw;
              const y2 = si * ROW_H + ROW_H / 2;
              const bad = violated.has(`${d.predecessor_id}-${d.successor_id}`);
              // 後続が右にあれば「横→縦→横」、重なっていれば行の間を回り込む
              const path =
                x2 - x1 >= 16
                  ? `M${x1},${y1} H${x1 + 8} V${y2} H${x2}`
                  : `M${x1},${y1} h8 V${(y1 + y2) / 2} H${x2 - 8} V${y2} H${x2}`;
              return (
                <path
                  key={`${d.predecessor_id}-${d.successor_id}`}
                  d={path}
                  fill="none"
                  className={`pointer-events-none ${bad ? 'stroke-red-500' : 'stroke-slate-500'}`}
                  strokeWidth={1.2}
                  markerEnd={`url(#${bad ? 'arrow-bad' : 'arrow'})`}
                />
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}

interface TaskItem {
  t: Task;
  project: string;
}
const taskItems = (projects: ProjectDetail[]): TaskItem[] => projects.flatMap((p) => p.milestones.flatMap((m) => m.tasks.map((t) => ({ t, project: p.name }))));
/** 開始日（なければ期限）の早い順。日付のないタスクは最後 */
const byDate = (a: TaskItem, b: TaskItem) =>
  (a.t.start_date ?? a.t.due_date ?? '9999').localeCompare(b.t.start_date ?? b.t.due_date ?? '9999') ||
  (a.t.due_date ?? '9999').localeCompare(b.t.due_date ?? '9999') ||
  a.t.id - b.t.id;

/**
 * グループ別の行。グループ（並び順どおり → グループなし → 未割当）→ 担当者（ログイン ID 順）→ タスク（開始日順）。
 * グループは担当者の今の所属で決める。
 */
function buildGroupRows(projects: ProjectDetail[], users: User[], groups: Group[], collapsed: Set<string>): Row[] {
  const userById = new Map(users.map((u) => [u.id, u]));
  const items = taskItems(projects);
  const byGroup = new Map<string, Map<number, typeof items>>();
  const unassigned: typeof items = [];
  for (const it of items) {
    const u = it.t.assignee_id === null ? undefined : userById.get(it.t.assignee_id);
    if (!u) {
      unassigned.push(it);
      continue;
    }
    const gk = u.group_id === null ? 'g0' : `g${u.group_id}`;
    const people = byGroup.get(gk) ?? new Map();
    byGroup.set(gk, people);
    people.set(u.id, [...(people.get(u.id) ?? []), it]);
  }

  const out: Row[] = [];
  const pushTasks = (list: typeof items) => {
    for (const it of [...list].sort(byDate)) out.push({ type: 'task', t: it.t, note: it.project });
  };
  const heads = [
    ...groups.map((g) => ({ key: `g${g.id}`, label: g.name, color: g.color })),
    { key: 'g0', label: NO_GROUP_LABEL, color: undefined },
  ];
  for (const h of heads) {
    const people = byGroup.get(h.key);
    if (!people) continue;
    const key = `G${h.key}`;
    out.push({ type: 'group', key, label: h.label, color: h.color, count: [...people.values()].reduce((n, l) => n + l.length, 0) });
    if (collapsed.has(key)) continue;
    const sorted = [...people.entries()].sort(([a], [b]) => compareLoginId(userById.get(a)!, userById.get(b)!));
    for (const [uid, list] of sorted) {
      const pk = `U${uid}`;
      out.push({ type: 'person', key: pk, label: userById.get(uid)!.name, count: list.length });
      if (!collapsed.has(pk)) pushTasks(list);
    }
  }
  if (unassigned.length) {
    out.push({ type: 'group', key: 'Gu', label: UNASSIGNED_LABEL, count: unassigned.length });
    if (!collapsed.has('Gu')) pushTasks(unassigned);
  }
  return out;
}

/** 日程の警告を文章で出す（依存関係の日程違反と、マイルストーンの期日を過ぎるタスク）。保存は止めない */
export function ScheduleWarnings({ projects }: { projects: ProjectDetail[] }) {
  const tasks = projects.flatMap((p) => p.milestones.flatMap((m) => m.tasks));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const bad = dependencyViolations(tasks, projects.flatMap((p) => p.dependencies));
  const overruns = milestoneOverruns(projects.flatMap((p) => p.milestones));
  if (bad.length === 0 && overruns.length === 0) return null;
  return (
    <>
      {bad.length > 0 && (
        <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p className="mb-1 font-semibold">依存関係と日程が合っていないタスクがあります（赤い矢印）</p>
          <ul className="list-disc pl-5">
            {bad.map((d) => {
              const p = byId.get(d.predecessor_id)!;
              const s = byId.get(d.successor_id)!;
              return (
                <li key={`${d.predecessor_id}-${d.successor_id}`}>
                  「{s.name}」の開始日 {fmtDate(s.start_date)} が、先行タスク「{p.name}」の期限 {fmtDate(p.due_date)} より前か同じ日です
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {overruns.length > 0 && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="mb-1 font-semibold">マイルストーンの期日を過ぎるタスクがあります</p>
          <ul className="list-disc pl-5">
            {overruns.map(({ milestone: m, task: t }) => (
              <li key={t.id}>
                「{t.name}」の{t.due_date ? '期限' : '開始日'} {fmtDate(t.due_date ?? t.start_date)} が、マイルストーン「{m.name}」の期日 {fmtDate(m.due_date)} より後です
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-amber-800">日程を見直すか、タスクを後のマイルストーンに移してください。</p>
        </div>
      )}
    </>
  );
}

const HIDE_KEY = 'ganttHideNonWorkdays';

/** 「休日を詰めて表示」の設定。ブラウザに覚えておく */
export function useHideNonWorkdays() {
  const [hide, setHide] = useState(() => {
    try {
      return localStorage.getItem(HIDE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const change = (v: boolean) => {
    setHide(v);
    try {
      localStorage.setItem(HIDE_KEY, v ? '1' : '0');
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [hide, change] as const;
}

export function HideNonWorkdaysToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-1 text-sm text-slate-600">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> 休日を詰めて表示
    </label>
  );
}

export function ZoomSwitch({ zoom, onChange }: { zoom: Zoom; onChange: (z: Zoom) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
      {(Object.keys(ZOOM_LABELS) as Zoom[]).map((z) => (
        <button
          key={z}
          className={`px-3 py-1 text-sm ${zoom === z ? 'bg-slate-700 text-white' : 'bg-white hover:bg-slate-100'}`}
          onClick={() => onChange(z)}
        >
          {ZOOM_LABELS[z]}
        </button>
      ))}
    </div>
  );
}
