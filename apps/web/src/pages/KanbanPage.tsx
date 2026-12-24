import { useState, type ReactNode } from 'react';
import {
  closestCorners,
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addDays,
  compareLoginId,
  isOverdue,
  NO_GROUP_LABEL,
  NO_PROJECT_LABEL,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  todayString,
  UNASSIGNED_LABEL,
  type TaskRow,
  type TaskStatus,
  type User,
} from '@kanbankun/shared';
import { api, get, useGroups, useMe, useUsers } from '../api.ts';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { TaskFilterBar, useTaskFilters } from '../components/TaskFilters.tsx';
import { CategoryChip, fmtDate, Loading, WaitBadge } from '../components/ui.tsx';
import { useStoredDays } from '../storedDays.ts';

const COLUMN_STYLE: Record<TaskStatus, string> = {
  todo: 'border-t-slate-400',
  doing: 'border-t-blue-500',
  hold: 'border-t-amber-500',
  stalled: 'border-t-violet-500',
  done: 'border-t-emerald-500',
};

/** レーン（横の区切り）。なし / 担当者のグループごと / 担当者ごと */
type LaneMode = 'none' | 'group' | 'person';
const LANE_MODE_LABELS: Record<LaneMode, string> = { none: 'なし', group: 'グループ', person: '担当者' };
const LANE_KEY = 'kanbanLane';

interface Lane {
  key: string;
  label: string;
  /** 担当者のレーンのとき、その人の所属グループ名 */
  sub?: string;
  color?: string;
  /** 担当者のレーンでは、ここへ動かすと担当者がこの人になる（null は未割当） */
  assigneeId?: number | null;
}

/** レーンと状態の組み合わせごとの入れ物。キーは `${レーン}|${状態}` */
type Columns = Record<string, number[]>;
const containerId = (lane: string, status: TaskStatus) => `${lane}|${status}`;
const splitContainer = (id: string) => {
  const i = id.lastIndexOf('|');
  return { lane: id.slice(0, i), status: id.slice(i + 1) as TaskStatus };
};
const isContainer = (id: UniqueIdentifier): id is string => typeof id === 'string';

function laneKeyOf(mode: LaneMode, t: TaskRow) {
  if (mode === 'none') return 'all';
  if (t.assignee_id === null) return 'u';
  if (mode === 'person') return `p${t.assignee_id}`;
  return t.assignee_group_id === null ? 'g0' : `g${t.assignee_group_id}`;
}

/** レーン・状態ごとに kanban_rank の順で並べたタスク ID */
function buildColumns(tasks: TaskRow[], lanes: Lane[], laneOf: (t: TaskRow) => string): Columns {
  const sorted = [...tasks].sort((a, b) => a.kanban_rank - b.kanban_rank || a.id - b.id);
  const cols: Columns = {};
  for (const l of lanes) for (const s of TASK_STATUSES) cols[containerId(l.key, s)] = [];
  for (const t of sorted) cols[containerId(laneOf(t), t.status)]?.push(t.id);
  return cols;
}

function useLaneMode() {
  const [mode, setMode] = useState<LaneMode>(() => {
    try {
      const v = localStorage.getItem(LANE_KEY);
      // まだ選んでいなければ、担当者ごとに出す
      return v === 'none' || v === 'group' ? v : 'person';
    } catch {
      return 'person';
    }
  });
  const change = (v: LaneMode) => {
    setMode(v);
    try {
      localStorage.setItem(LANE_KEY, v);
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [mode, change] as const;
}

/** オン・オフの表示設定。ブラウザに覚えておく */
function useStoredFlag(key: string) {
  const [show, setShow] = useState(() => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  const change = (v: boolean) => {
    setShow(v);
    try {
      localStorage.setItem(key, v ? '1' : '0');
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [show, change] as const;
}

/** 日数の選択肢。0 はすべて表示 */
const DAYS_OPTIONS = [7, 14, 30, 0] as const;

interface MoveVars {
  t: TaskRow;
  status: TaskStatus;
  prev: TaskRow | null;
  next: TaskRow | null;
  /** 担当者のレーンをまたいだときだけ */
  assignee?: { id: number | null; name: string | null; group_id: number | null };
}

/**
 * 落とし先の決め方。まずポインターのある列を選び、その列の中で一番近いカードにする（カードがなければ列そのもの）。
 * 全体から一番近いカードを選ぶと、縦に長い列の途中から真横の列へ落としたときに、元の列のカードが選ばれてしまう。
 */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const card = hits.filter((h) => !isContainer(h.id));
  if (card.length) return card;
  const column = hits.find((h) => isContainer(h.id));
  if (!column) return closestCorners(args);
  const cards = args.droppableContainers.filter((d) => !isContainer(d.id) && d.data.current?.sortable?.containerId === column.id);
  return cards.length ? closestCorners({ ...args, droppableContainers: cards }) : [column];
};

export function KanbanPage() {
  const { params } = useTaskFilters();
  // 完了列は、完了してから何日までを出すか（既定 7日）
  const [doneDays, setDoneDays] = useStoredDays('kanbanDoneDays', DAYS_OPTIONS, 7);
  // 未着手列は、開始日が今日から何日先までのものを出すか（既定 すべて）
  const [todoDays, setTodoDays] = useStoredDays('kanbanTodoDays', DAYS_OPTIONS, 0);
  // カンバンでは状態の絞り込みは使わない（列そのものが状態）
  const q = new URLSearchParams(params);
  q.delete('status');
  q.set('with_note', '1');
  // 完了列には、完了から doneDays 日以内のものだけ出す
  if (doneDays > 0) q.set('done_since', addDays(todayString(), -doneDays));
  // 未着手列には、開始日（なければ期限）が todoDays 日先までのものだけ出す（日付のないタスクは出す）
  if (todoDays > 0) q.set('todo_start_to', addDays(todayString(), todoDays));
  const key = ['tasks', 'kanban', q.toString()];
  const tasks = useQuery({ queryKey: key, queryFn: () => get<TaskRow[]>(`/tasks?${q}`) });
  const users = useUsers();
  const groups = useGroups();
  const me = useMe();
  const [laneMode, setLaneMode] = useLaneMode();
  // 担当者のレーンで、タスクのない人のレーンも出すか
  const [showEmpty, setShowEmpty] = useStoredFlag('kanbanShowEmptyLanes');
  // カードにタスクの説明を出すか
  const [showDesc, setShowDesc] = useStoredFlag('kanbanShowDescription');
  // カードに最後の実績メモを出すか
  const [showNote, setShowNote] = useStoredFlag('kanbanShowNote');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<TaskRow | null>(null);
  // 新規作成ダイアログ。担当者のレーンから開いたときは、その人を担当者の初期値にする
  const [creating, setCreating] = useState<{ assigneeId?: number | null; status?: TaskStatus } | null>(null);
  // ドラッグ中だけ使う並び（列・レーンをまたいだ途中経過を表示するため）
  const [dragCols, setDragCols] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const qc = useQueryClient();

  const move = useMutation({
    mutationFn: ({ t, status, prev, next, assignee }: MoveVars) =>
      api('POST', `/tasks/${t.id}/kanban-move`, {
        status,
        prev_id: prev?.id ?? null,
        next_id: next?.id ?? null,
        version: t.version,
        ...(assignee ? { assignee_id: assignee.id } : {}),
      }),
    // 保存を待たずにカードを動かす（並び順は仮の値。保存後の取り直しで正しい値になる）
    onMutate: ({ t, status, prev, next, assignee }) => {
      const rank =
        prev && next ? (prev.kanban_rank + next.kanban_rank) / 2 : prev ? prev.kanban_rank + 0.5 : next ? next.kanban_rank - 0.5 : t.kanban_rank;
      const who = assignee ? { assignee_id: assignee.id, assignee_name: assignee.name, assignee_group_id: assignee.group_id } : {};
      qc.setQueryData<TaskRow[]>(key, (old) => old?.map((x) => (x.id === t.id ? { ...x, ...who, status, kanban_rank: rank } : x)));
    },
    onError: () => qc.invalidateQueries({ queryKey: key }),
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const data = tasks.data ?? [];
  const byId = new Map(data.map((t) => [t.id, t]));
  const laneOf = (t: TaskRow) => laneKeyOf(laneMode, t);

  // ---- レーン（タスクのあるものだけ。グループは並び順、担当者は自分をいちばん上にして、あとはログイン ID の順） ----
  const groupList = groups.data ?? [];
  const used = new Set(data.map(laneOf));
  let lanes: Lane[];
  if (laneMode === 'none') {
    lanes = [{ key: 'all', label: '' }];
  } else if (laneMode === 'group') {
    lanes = [
      ...groupList.map((g) => ({ key: `g${g.id}`, label: g.name, color: g.color })),
      { key: 'g0', label: NO_GROUP_LABEL },
      { key: 'u', label: UNASSIGNED_LABEL },
    ].filter((l) => used.has(l.key));
  } else {
    // タスクのない人も出すときは、絞り込み（担当者・グループ）に合う有効なユーザーを全員出す
    const fAssignee = params.get('assignee_id') ?? '';
    const fGroup = params.get('group_id') ?? '';
    const matchesFilter = (u: User) =>
      u.active &&
      (!fAssignee || fAssignee === String(u.id)) &&
      (!fGroup || (fGroup === 'none' ? u.group_id === null : fGroup === String(u.group_id)));
    const people = (users.data ?? [])
      .filter((u) => used.has(`p${u.id}`) || (showEmpty && matchesFilter(u)))
      .sort((a, b) => Number(b.id === me.data?.id) - Number(a.id === me.data?.id) || compareLoginId(a, b));
    lanes = people.map((u) => {
      const g = groupList.find((x) => x.id === u.group_id);
      return { key: `p${u.id}`, label: u.name, sub: g?.name ?? NO_GROUP_LABEL, color: g?.color, assigneeId: u.id };
    });
    const unassignedMatches = (!fAssignee || fAssignee === 'none') && (!fGroup || fGroup === 'none');
    if (used.has('u') || (showEmpty && unassignedMatches)) lanes.push({ key: 'u', label: UNASSIGNED_LABEL, assigneeId: null });
  }
  const laneByKey = new Map(lanes.map((l) => [l.key, l]));

  const cols = dragCols ?? buildColumns(data, lanes, laneOf);
  const containerOf = (c: Columns, id: UniqueIdentifier) => (isContainer(id) ? id : Object.keys(c).find((k) => c[k]!.includes(id as number)));

  const onDragStart = (e: DragStartEvent) => {
    setActiveId(e.active.id as number);
    setDragCols(buildColumns(data, lanes, laneOf));
  };

  // 別の入れ物の上に来たら、その場所へ仮に移す。レーンをまたげるのは担当者のレーンだけ（担当者が変わる）
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || !dragCols) return;
    const from = containerOf(dragCols, active.id);
    const to = containerOf(dragCols, over.id);
    if (!from || !to || from === to) return;
    if (laneMode !== 'person' && splitContainer(from).lane !== splitContainer(to).lane) return;
    const id = active.id as number;
    const target = dragCols[to]!;
    const overIndex = isContainer(over.id) ? target.length : target.indexOf(over.id as number);
    // カードの下半分より下なら、その後ろに入れる
    const below = over.rect && active.rect.current.translated && active.rect.current.translated.top > over.rect.top + over.rect.height / 2;
    const at = overIndex < 0 ? target.length : overIndex + (below && !isContainer(over.id) ? 1 : 0);
    setDragCols({
      ...dragCols,
      [from]: dragCols[from]!.filter((x) => x !== id),
      [to]: [...target.slice(0, at), id, ...target.slice(at)],
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const c = dragCols;
    setActiveId(null);
    setDragCols(null);
    const t = byId.get(active.id as number);
    if (!c || !t || !over) return;
    const container = containerOf(c, active.id);
    if (!container) return;
    const { lane, status } = splitContainer(container);
    let list = c[container]!;
    if (!isContainer(over.id) && list.includes(over.id as number)) {
      list = arrayMove(list, list.indexOf(t.id), list.indexOf(over.id as number));
    }
    const i = list.indexOf(t.id);
    const prevId = list[i - 1];
    const nextId = list[i + 1];
    const fromLane = laneOf(t);
    const original = buildColumns(data, lanes, laneOf)[containerId(fromLane, t.status)] ?? [];
    const j = original.indexOf(t.id);
    // 元の場所と同じなら何もしない
    if (lane === fromLane && status === t.status && original[j - 1] === prevId && original[j + 1] === nextId) return;
    let assignee: MoveVars['assignee'];
    if (lane !== fromLane) {
      const l = laneByKey.get(lane);
      if (!l || l.assigneeId === undefined) return;
      const u = users.data?.find((x) => x.id === l.assigneeId);
      assignee = { id: l.assigneeId, name: u?.name ?? null, group_id: u?.group_id ?? null };
    }
    move.mutate({
      t,
      status,
      prev: prevId === undefined ? null : byId.get(prevId)!,
      next: nextId === undefined ? null : byId.get(nextId)!,
      assignee,
    });
  };

  const today = todayString();
  const active = activeId === null ? undefined : byId.get(activeId);
  const toggle = (k: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const renderColumns = (lane: Lane, withTitle: boolean) => (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
      {TASK_STATUSES.map((s) => {
        const id = containerId(lane.key, s);
        const ids = cols[id] ?? [];
        return (
          <Column
            key={s}
            id={id}
            status={s}
            count={ids.length}
            ids={ids}
            withTitle={withTitle}
            onAdd={() => setCreating({ status: s, ...(lane.assigneeId !== undefined ? { assigneeId: lane.assigneeId } : {}) })}
          >
            {ids.map((tid) => {
              const t = byId.get(tid)!;
              return <Card key={tid} t={t} overdue={isOverdue(t, today)} showDesc={showDesc} showNote={showNote} onOpen={() => setEditing(t)} />;
            })}
          </Column>
        );
      })}
    </div>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold">カンバン</h1>
        <button className="btn btn-primary btn-sm" onClick={() => setCreating({})}>＋ タスクを追加</button>
        {/* 狭いときは項目ごとに次の段へ回す（項目を縮めると、文字が1字ずつ縦に折り返して読めなくなる） */}
        <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2 text-sm whitespace-nowrap text-slate-600">
          <label className="flex shrink-0 items-center gap-1" title="開始日（なければ期限）がこれより先の未着手タスクは表示しません。日付のないタスクは表示します">
            未着手のタスク
            <select className="input w-auto py-0.5" value={todoDays} onChange={(e) => setTodoDays(Number(e.target.value))}>
              {DAYS_OPTIONS.map((d) => (
                <option key={d} value={d}>{d === 0 ? 'すべて表示' : `開始が${d}日以内`}</option>
              ))}
            </select>
          </label>
          <label className="flex shrink-0 items-center gap-1" title="これより前に完了したタスクは表示しません">
            完了したタスク
            <select className="input w-auto py-0.5" value={doneDays} onChange={(e) => setDoneDays(Number(e.target.value))}>
              {DAYS_OPTIONS.map((d) => (
                <option key={d} value={d}>{d === 0 ? 'すべて表示' : `${d}日以内`}</option>
              ))}
            </select>
          </label>
          <div className="flex shrink-0 items-center gap-2">
            カード
            <label className="flex items-center gap-1" title="タスクの説明をカードに表示します">
              <input type="checkbox" checked={showDesc} onChange={(e) => setShowDesc(e.target.checked)} /> 説明
            </label>
            <label className="flex items-center gap-1" title="最後に書かれた実績のメモをカードに表示します">
              <input type="checkbox" checked={showNote} onChange={(e) => setShowNote(e.target.checked)} /> 実績メモ
            </label>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            レーン
            <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
              {(Object.keys(LANE_MODE_LABELS) as LaneMode[]).map((m) => (
                <button
                  key={m}
                  className={`px-3 py-1 text-sm ${laneMode === m ? 'bg-slate-700 text-white' : 'bg-white hover:bg-slate-100'}`}
                  onClick={() => setLaneMode(m)}
                >
                  {LANE_MODE_LABELS[m]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <TaskFilterBar showStatus={false} />
      {/* 担当者のときだけの設定は、この行に置く（上の欄に足すと、そこだけ幅が足りずに折り返すため） */}
      {laneMode === 'person' && (
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-xs text-slate-500">カードを別の人のレーンへドラッグすると、担当者が変わります</p>
          <label className="ml-auto flex shrink-0 items-center gap-1 text-sm whitespace-nowrap text-slate-600">
            <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> タスクのない人も表示
          </label>
        </div>
      )}
      <Loading q={tasks} />
      {tasks.data && (
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setActiveId(null);
            setDragCols(null);
          }}
        >
          {laneMode === 'none' ? (
            renderColumns(lanes[0]!, true)
          ) : (
            <>
              {/* 状態の見出し（全レーン共通） */}
              <div className="sticky top-0 z-10 mb-2 grid grid-cols-1 gap-3 bg-slate-50 py-1 md:grid-cols-5">
                {TASK_STATUSES.map((s) => (
                  <div key={s} className={`flex items-center justify-between rounded-md border-t-4 bg-slate-100 px-3 py-1 ${COLUMN_STYLE[s]}`}>
                    <span className="text-sm font-semibold">{TASK_STATUS_LABELS[s]}</span>
                    <span className="text-xs text-slate-500">{data.filter((t) => t.status === s).length}</span>
                  </div>
                ))}
              </div>
              <div className="space-y-3">
                {lanes.map((l) => {
                  const count = TASK_STATUSES.reduce((n, s) => n + (cols[containerId(l.key, s)]?.length ?? 0), 0);
                  const isCollapsed = collapsed.has(l.key);
                  return (
                    <section key={l.key} className="rounded-lg border border-slate-200 bg-white p-2">
                      <button className="mb-2 flex w-full items-center gap-2 px-1 text-left" onClick={() => toggle(l.key)}>
                        <span className="w-4 text-slate-500">{isCollapsed ? '▸' : '▾'}</span>
                        <span className="inline-block h-3 w-3 rounded-full" style={{ background: l.color ?? '#cbd5e1' }} />
                        <span className="font-semibold">{l.label}</span>
                        {l.sub && <span className="text-xs text-slate-500">{l.sub}</span>}
                        <span className="text-xs text-slate-500">{count}件</span>
                      </button>
                      {!isCollapsed && renderColumns(l, false)}
                    </section>
                  );
                })}
                {lanes.length === 0 && <p className="p-3 text-sm text-slate-400">表示するタスクがありません</p>}
              </div>
            </>
          )}
          <DragOverlay>{active && <CardBody t={active} overdue={isOverdue(active, today)} showDesc={showDesc} showNote={showNote} className="cursor-grabbing shadow-lg" />}</DragOverlay>
        </DndContext>
      )}
      {editing && <TaskDialog task={editing} onClose={() => setEditing(null)} />}
      {creating && <TaskDialog defaultAssigneeId={creating.assigneeId} defaultStatus={creating.status} onClose={() => setCreating(null)} />}
    </div>
  );
}

function Column({
  id,
  status,
  count,
  ids,
  withTitle,
  onAdd,
  children,
}: {
  id: string;
  status: TaskStatus;
  count: number;
  ids: number[];
  withTitle: boolean;
  /** この列（状態・担当者）でタスクを追加する */
  onAdd: () => void;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`rounded-lg bg-slate-100 p-2 ${withTitle ? `min-h-60 border-t-4 ${COLUMN_STYLE[status]}` : 'min-h-16'} ${isOver ? 'ring-2 ring-blue-400' : ''}`}
    >
      {withTitle && (
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-sm font-semibold">{TASK_STATUS_LABELS[status]}</span>
          <span className="text-xs text-slate-500">{count}</span>
        </div>
      )}
      <SortableContext id={id} items={ids} strategy={verticalListSortingStrategy}>
        <div className="min-h-10 space-y-2">{children}</div>
      </SortableContext>
      <button
        className="mt-2 w-full rounded-md px-2 py-1 text-left text-xs text-slate-500 hover:bg-slate-200 hover:text-slate-700"
        onClick={onAdd}
      >
        ＋ 追加
      </button>
    </div>
  );
}

function Card({ t, overdue, showDesc, showNote, onOpen }: { t: TaskRow; overdue: boolean; showDesc: boolean; showNote: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: t.id });
  const style = { transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined, transition };
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={onOpen}>
      <CardBody t={t} overdue={overdue} showDesc={showDesc} showNote={showNote} className={`cursor-grab ${isDragging ? 'opacity-40' : ''}`} />
    </div>
  );
}

function CardBody({ t, overdue, showDesc, showNote, className = '' }: { t: TaskRow; overdue: boolean; showDesc: boolean; showNote: boolean; className?: string }) {
  // だれのメモかは、担当者と違う人が書いたときだけ出す
  const noteBy = t.last_note_user_id !== t.assignee_id ? t.last_note_user_name : null;
  return (
    <div
      className={`rounded-md bg-white p-2 text-sm shadow-sm ${t.kind === 'wait' ? 'border border-dashed border-slate-400' : 'border border-slate-200'} ${className}`}
    >
      <div className="mb-1 truncate text-xs text-slate-500">{t.project_id === null ? NO_PROJECT_LABEL : `${t.project_name} / ${t.milestone_name}`}</div>
      <div className="mb-1.5 flex items-start gap-1 font-medium">{t.kind === 'wait' && <WaitBadge />}<span>{t.name}</span></div>
      {/* 説明は3行まで（全文はカードを開いて見る） */}
      {showDesc && t.description.trim() && (
        <p className="mb-1.5 line-clamp-3 whitespace-pre-line text-xs text-slate-600" title={t.description}>{t.description}</p>
      )}
      {/* 最後の実績メモも3行まで。ほかのメモはカードを開いて見る */}
      {showNote && t.last_note && (
        <p className="mb-1.5 line-clamp-3 break-words border-l-2 border-blue-400 pl-1.5 text-xs text-slate-700" title={`${t.last_note_date} ${t.last_note_user_name}\n${t.last_note}`}>
          <span className="mr-1 text-slate-500 tabular-nums">{fmtDate(t.last_note_date)}{noteBy && ` ${noteBy}`}</span>
          {t.last_note}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        <span>{t.assignee_name ?? '未割当'}</span>
        {t.due_date && <span className={overdue ? 'font-semibold text-red-600' : ''}>期限 {fmtDate(t.due_date)}</span>}
        {t.kind === 'work' && t.status !== 'done' && <span>{t.progress}%</span>}
        <CategoryChip name={t.category_name} color={t.category_color} />
      </div>
    </div>
  );
}
