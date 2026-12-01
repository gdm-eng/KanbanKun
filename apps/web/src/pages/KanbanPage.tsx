import { useState, type ReactNode } from 'react';
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isOverdue, TASK_STATUS_LABELS, TASK_STATUSES, todayString, type TaskRow, type TaskStatus } from '@sps/shared';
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

export function KanbanPage() {
  const { params } = useTaskFilters();
  // カンバンでは状態の絞り込みは使わない（列そのものが状態）
  const q = new URLSearchParams(params);
  q.delete('status');
  const key = ['tasks', 'kanban', q.toString()];
  const tasks = useQuery({ queryKey: key, queryFn: () => get<TaskRow[]>(`/tasks?${q}`) });
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const qc = useQueryClient();

  const move = useMutation({
    mutationFn: ({ t, status }: { t: TaskRow; status: TaskStatus }) => api('PUT', `/tasks/${t.id}`, { status, version: t.version }),
    // 保存を待たずにカードを動かす（失敗したら取り直しで元に戻る）
    onMutate: ({ t, status }) => {
      qc.setQueryData<TaskRow[]>(key, (old) => old?.map((x) => (x.id === t.id ? { ...x, status } : x)));
    },
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const onDragEnd = (e: DragEndEvent) => {
    const t = tasks.data?.find((x) => x.id === e.active.id);
    const status = e.over?.id as TaskStatus | undefined;
    if (t && status && t.status !== status) move.mutate({ t, status });
  };

  const today = todayString();

  return (
    <div>
      <h1 className="mb-3 text-lg font-bold">カンバン</h1>
      <TaskFilterBar showStatus={false} />
      <Loading q={tasks} />
      {tasks.data && (
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            {TASK_STATUSES.map((s) => {
              const items = tasks.data.filter((t) => t.status === s);
              return (
                <Column key={s} status={s} count={items.length}>
                  {items.map((t) => (
                    <Card key={t.id} t={t} overdue={isOverdue(t, today)} onOpen={() => setEditing(t)} />
                  ))}
                </Column>
              );
            })}
          </div>
        </DndContext>
      )}
      {editing && <TaskDialog task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Column({ status, count, children }: { status: TaskStatus; count: number; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <div ref={setNodeRef} className={`min-h-60 rounded-lg border-t-4 bg-slate-100 p-2 ${COLUMN_STYLE[status]} ${isOver ? 'ring-2 ring-blue-400' : ''}`}>
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-sm font-semibold">{TASK_STATUS_LABELS[status]}</span>
        <span className="text-xs text-slate-500">{count}</span>
      </div>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function Card({ t, overdue, onOpen }: { t: TaskRow; overdue: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: t.id });
  const style = transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined;
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      onClick={onOpen}
      className={`cursor-grab rounded-md bg-white p-2 text-sm shadow-sm ${t.kind === 'wait' ? 'border border-dashed border-slate-400' : 'border border-slate-200'} ${isDragging ? 'z-10 opacity-80 shadow-lg' : ''}`}
    >
      <div className="mb-1 truncate text-xs text-slate-500">{t.project_name} / {t.milestone_name}</div>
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
