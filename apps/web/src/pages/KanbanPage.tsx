import { useState, type ReactNode } from 'react';
import {
  closestCorners,
  DndContext,
  DragOverlay,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isOverdue, NO_PROJECT_LABEL, TASK_STATUS_LABELS, TASK_STATUSES, todayString, type TaskRow, type TaskStatus } from '@sps/shared';
import { api, get } from '../api.ts';
import { TaskDialog } from '../components/TaskDialog.tsx';
import { TaskFilterBar, useTaskFilters } from '../components/TaskFilters.tsx';
import { CategoryChip, fmtDate, Loading, WaitBadge } from '../components/ui.tsx';

const COLUMN_STYLE: Record<TaskStatus, string> = {
  todo: 'border-t-slate-400',
  doing: 'border-t-blue-500',
  hold: 'border-t-amber-500',
  done: 'border-t-emerald-500',
};

type Columns = Record<TaskStatus, number[]>;

/** 状態ごとに kanban_rank の順で並べたタスク ID */
function buildColumns(tasks: TaskRow[]): Columns {
  const sorted = [...tasks].sort((a, b) => a.kanban_rank - b.kanban_rank || a.id - b.id);
  const cols = Object.fromEntries(TASK_STATUSES.map((s) => [s, [] as number[]])) as Columns;
  for (const t of sorted) cols[t.status].push(t.id);
  return cols;
}

const isStatus = (id: UniqueIdentifier): id is TaskStatus => (TASK_STATUSES as readonly UniqueIdentifier[]).includes(id);

interface MoveVars {
  t: TaskRow;
  status: TaskStatus;
  prev: TaskRow | null;
  next: TaskRow | null;
}

export function KanbanPage() {
  const { params } = useTaskFilters();
  // カンバンでは状態の絞り込みは使わない（列そのものが状態）
  const q = new URLSearchParams(params);
  q.delete('status');
  const key = ['tasks', 'kanban', q.toString()];
  const tasks = useQuery({ queryKey: key, queryFn: () => get<TaskRow[]>(`/tasks?${q}`) });
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [creating, setCreating] = useState(false);
  // ドラッグ中だけ使う並び（列をまたいだ途中経過を表示するため）
  const [dragCols, setDragCols] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const qc = useQueryClient();

  const move = useMutation({
    mutationFn: ({ t, status, prev, next }: MoveVars) =>
      api('POST', `/tasks/${t.id}/kanban-move`, { status, prev_id: prev?.id ?? null, next_id: next?.id ?? null, version: t.version }),
    // 保存を待たずにカードを動かす（並び順は仮の値。保存後の取り直しで正しい値になる）
    onMutate: ({ t, status, prev, next }) => {
      const rank =
        prev && next ? (prev.kanban_rank + next.kanban_rank) / 2 : prev ? prev.kanban_rank + 0.5 : next ? next.kanban_rank - 0.5 : t.kanban_rank;
      qc.setQueryData<TaskRow[]>(key, (old) => old?.map((x) => (x.id === t.id ? { ...x, status, kanban_rank: rank } : x)));
    },
    onError: () => qc.invalidateQueries({ queryKey: key }),
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const byId = new Map(tasks.data?.map((t) => [t.id, t]));
  const cols = dragCols ?? buildColumns(tasks.data ?? []);
  const columnOf = (c: Columns, id: UniqueIdentifier) => (isStatus(id) ? id : TASK_STATUSES.find((s) => c[s].includes(id as number)));

  const onDragStart = (e: DragStartEvent) => {
    setActiveId(e.active.id as number);
    setDragCols(buildColumns(tasks.data ?? []));
  };

  // 別の列の上に来たら、その場所へ仮に移す
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || !dragCols) return;
    const from = columnOf(dragCols, active.id);
    const to = columnOf(dragCols, over.id);
    if (!from || !to || from === to) return;
    const id = active.id as number;
    const target = dragCols[to];
    const overIndex = isStatus(over.id) ? target.length : target.indexOf(over.id as number);
    // カードの下半分より下なら、その後ろに入れる
    const below = over.rect && active.rect.current.translated && active.rect.current.translated.top > over.rect.top + over.rect.height / 2;
    const at = overIndex < 0 ? target.length : overIndex + (below && !isStatus(over.id) ? 1 : 0);
    setDragCols({
      ...dragCols,
      [from]: dragCols[from].filter((x) => x !== id),
      [to]: [...target.slice(0, at), id, ...target.slice(at)],
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const c = dragCols;
    setActiveId(null);
    setDragCols(null);
    const t = byId.get(active.id as number);
    if (!c || !t || !over) return;
    const status = columnOf(c, active.id);
    if (!status) return;
    let list = c[status];
    if (!isStatus(over.id) && list.includes(over.id as number)) {
      list = arrayMove(list, list.indexOf(t.id), list.indexOf(over.id as number));
    }
    const i = list.indexOf(t.id);
    const prevId = list[i - 1];
    const nextId = list[i + 1];
    const original = buildColumns(tasks.data ?? [])[t.status];
    const j = original.indexOf(t.id);
    // 元の場所と同じなら何もしない
    if (status === t.status && original[j - 1] === prevId && original[j + 1] === nextId) return;
    move.mutate({
      t,
      status,
      prev: prevId === undefined ? null : byId.get(prevId)!,
      next: nextId === undefined ? null : byId.get(nextId)!,
    });
  };

  const today = todayString();
  const active = activeId === null ? undefined : byId.get(activeId);

  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <h1 className="text-lg font-bold">カンバン</h1>
        <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>＋ タスクを追加</button>
      </div>
      <TaskFilterBar showStatus={false} />
      <Loading q={tasks} />
      {tasks.data && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setActiveId(null);
            setDragCols(null);
          }}
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            {TASK_STATUSES.map((s) => (
              <Column key={s} status={s} ids={cols[s]}>
                {cols[s].map((id) => {
                  const t = byId.get(id)!;
                  return <Card key={id} t={t} overdue={isOverdue(t, today)} onOpen={() => setEditing(t)} />;
                })}
              </Column>
            ))}
          </div>
          <DragOverlay>{active && <CardBody t={active} overdue={isOverdue(active, today)} className="cursor-grabbing shadow-lg" />}</DragOverlay>
        </DndContext>
      )}
      {editing && <TaskDialog task={editing} onClose={() => setEditing(null)} />}
      {creating && <TaskDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function Column({ status, ids, children }: { status: TaskStatus; ids: number[]; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <div ref={setNodeRef} className={`min-h-60 rounded-lg border-t-4 bg-slate-100 p-2 ${COLUMN_STYLE[status]} ${isOver ? 'ring-2 ring-blue-400' : ''}`}>
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-sm font-semibold">{TASK_STATUS_LABELS[status]}</span>
        <span className="text-xs text-slate-500">{ids.length}</span>
      </div>
      <SortableContext id={status} items={ids} strategy={verticalListSortingStrategy}>
        <div className="min-h-10 space-y-2">{children}</div>
      </SortableContext>
    </div>
  );
}

function Card({ t, overdue, onOpen }: { t: TaskRow; overdue: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: t.id });
  const style = { transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined, transition };
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={onOpen}>
      <CardBody t={t} overdue={overdue} className={`cursor-grab ${isDragging ? 'opacity-40' : ''}`} />
    </div>
  );
}

function CardBody({ t, overdue, className = '' }: { t: TaskRow; overdue: boolean; className?: string }) {
  return (
    <div
      className={`rounded-md bg-white p-2 text-sm shadow-sm ${t.kind === 'wait' ? 'border border-dashed border-slate-400' : 'border border-slate-200'} ${className}`}
    >
      <div className="mb-1 truncate text-xs text-slate-500">{t.project_id === null ? NO_PROJECT_LABEL : `${t.project_name} / ${t.milestone_name}`}</div>
      <div className="mb-1.5 flex items-start gap-1 font-medium">{t.kind === 'wait' && <WaitBadge />}<span>{t.name}</span></div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        <span>{t.assignee_name ?? '未割当'}</span>
        {t.due_date && <span className={overdue ? 'font-semibold text-red-600' : ''}>期限 {fmtDate(t.due_date)}</span>}
        {t.kind === 'work' && t.status !== 'done' && <span>{t.progress}%</span>}
        <CategoryChip name={t.category_name} color={t.category_color} />
      </div>
    </div>
  );
}
