import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  closestCenter,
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
} from '@dnd-kit/core';
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { exceedsMilestone, isOverdue, todayString, type Milestone, type MilestoneWithTasks, type ProjectDetail, type Task } from '@kanbankun/shared';
import { api, useCategories, useUsers } from '../api.ts';
import { CategoryChip, fmtDate, fmtH, ProgressBar, StatusBadge, WaitBadge } from './ui.tsx';

/** マイルストーンごとのタスクの並び（マイルストーンの ID → タスクの ID） */
type Order = Record<number, number[]>;

// ドラッグの識別子: タスクは ID そのまま（数値）、マイルストーンの枠は 'm<ID>'
const frameId = (milestoneId: number) => `m${milestoneId}`;
const milestoneOf = (order: Order, id: number | string) =>
  typeof id === 'string' ? Number(id.slice(1)) : Number(Object.keys(order).find((m) => order[Number(m)]!.includes(id)));

/** ポインターの下にある行を優先し、行がなければ枠（見出しや、空のマイルストーン）、どちらもなければ一番近い行 */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const rows = hits.filter((h) => typeof h.id === 'number');
  if (hits.length) return rows.length ? rows : hits;
  return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((d) => typeof d.id === 'number') });
};

interface Callbacks {
  onEditMilestone: (m: Milestone) => void;
  onAddTask: (m: Milestone) => void;
  onAddTaskSet: (m: Milestone) => void;
  onEditTask: (t: Task) => void;
}

/**
 * プロジェクト詳細の一覧。タスクは左のつまみをドラッグして並べ替える（別のマイルストーンへも移せる）。
 * マイルストーンは縦に長いので、ドラッグではなく ↑↓ のボタンで入れ替える。
 */
export function MilestoneList({ project, ...callbacks }: { project: ProjectDetail } & Callbacks) {
  const qc = useQueryClient();
  const key = ['project', project.id];
  const milestones = project.milestones;
  const taskById = new Map(milestones.flatMap((m) => m.tasks).map((t) => [t.id, t]));
  const saved: Order = Object.fromEntries(milestones.map((m) => [m.id, m.tasks.map((t) => t.id)]));
  const [activeId, setActiveId] = useState<number | null>(null);
  /** ドラッグ中と、離してから保存が終わるまでの並び（離した瞬間に元の並びへ戻って見えないように、保存が終わるまで持つ） */
  const [dragOrder, setDragOrder] = useState<Order | null>(null);
  const order = dragOrder ?? saved;

  // 保存を待たずに並びを変え、失敗したら取り直す
  const show = (ms: MilestoneWithTasks[]) => qc.setQueryData<ProjectDetail>(key, (old) => old && { ...old, milestones: ms });
  const onError = () => qc.invalidateQueries({ queryKey: key });
  const moveTask = useMutation({
    mutationFn: ({ task, milestoneId, prevId }: { task: Task; milestoneId: number; prevId: number | null; next: Order }) =>
      api('POST', `/tasks/${task.id}/move`, { milestone_id: milestoneId, prev_id: prevId, version: task.version }),
    onMutate: ({ next }) => show(milestones.map((m) => ({ ...m, tasks: next[m.id]!.map((id) => taskById.get(id)!) }))),
    onError,
    onSettled: () => setDragOrder(null),
  });
  const moveMilestone = useMutation({
    mutationFn: (ms: MilestoneWithTasks[]) => api('PUT', `/projects/${project.id}/milestone-order`, { ids: ms.map((m) => m.id) }),
    onMutate: show,
    onError,
  });
  const busy = moveTask.isPending || moveMilestone.isPending;

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || !dragOrder) return;
    const id = active.id as number;
    const from = milestoneOf(dragOrder, id);
    const to = milestoneOf(dragOrder, over.id);
    if (from === to || !dragOrder[from] || !dragOrder[to]) return;
    const target = dragOrder[to];
    // 見出しに重ねたら先頭、行に重ねたらその行の場所に入れる
    const at = typeof over.id === 'string' ? 0 : target.indexOf(over.id);
    setDragOrder({ ...dragOrder, [from]: dragOrder[from].filter((x) => x !== id), [to]: target.toSpliced(at, 0, id) });
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const current = dragOrder;
    setActiveId(null);
    setDragOrder(null);
    const task = taskById.get(active.id as number);
    if (!current || !task || !over) return;
    const milestoneId = milestoneOf(current, task.id);
    let list = current[milestoneId];
    if (!list) return;
    const overIndex = typeof over.id === 'number' ? list.indexOf(over.id) : over.id === frameId(milestoneId) ? 0 : -1;
    if (overIndex >= 0) list = arrayMove(list, list.indexOf(task.id), overIndex);
    if (list.join() === saved[milestoneId]?.join()) return;
    // ドラッグ中に取り直した最新の並びに、動かした1件だけを当てはめる
    const prevId = list[list.indexOf(task.id) - 1] ?? null;
    const next: Order = Object.fromEntries(milestones.map((m) => [m.id, saved[m.id]!.filter((x) => x !== task.id)]));
    const target = next[milestoneId];
    if (!target) return;
    target.splice(prevId === null ? 0 : target.indexOf(prevId) + 1, 0, task.id);
    setDragOrder(next);
    moveTask.mutate({ task, milestoneId, prevId, next });
  };

  const active = activeId === null ? undefined : taskById.get(activeId);
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={(e) => {
        setActiveId(e.active.id as number);
        setDragOrder(saved);
      }}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setDragOrder(null);
      }}
    >
      {milestones.map((m, i) => (
        <MilestoneCard
          key={m.id}
          m={m}
          tasks={(order[m.id] ?? []).flatMap((id) => taskById.get(id) ?? [])}
          busy={busy}
          onUp={i > 0 ? () => moveMilestone.mutate(arrayMove(milestones, i, i - 1)) : undefined}
          onDown={i < milestones.length - 1 ? () => moveMilestone.mutate(arrayMove(milestones, i, i + 1)) : undefined}
          {...callbacks}
        />
      ))}
      {/* 離したあとに元の位置へ飛んで戻る動きは付けない */}
      <DragOverlay dropAnimation={null}>
        {active && (
          <div className="card flex w-max max-w-md cursor-grabbing items-center gap-2 px-3 py-2 text-sm shadow-lg">
            <span className="text-slate-400">⠿</span>
            {active.kind === 'wait' && <WaitBadge />}
            <span className="truncate">{active.name}</span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function MilestoneCard({
  m,
  tasks,
  busy,
  onUp,
  onDown,
  onEditMilestone,
  onAddTask,
  onAddTaskSet,
  onEditTask,
}: {
  m: MilestoneWithTasks;
  tasks: Task[];
  busy: boolean;
  onUp?: () => void;
  onDown?: () => void;
} & Callbacks) {
  const { setNodeRef, isOver } = useDroppable({ id: frameId(m.id) });
  return (
    <section ref={setNodeRef} className={`card ${isOver ? 'border-blue-400' : ''}`}>
      <div className="flex items-center gap-3 border-b border-slate-200 px-3 py-2">
        <span className="text-amber-500">◆</span>
        <h2 className="font-semibold">{m.name}</h2>
        <span className="text-sm text-slate-500">期限 {fmtDate(m.due_date)}</span>
        <ProgressBar value={m.progress} />
        <div className="ml-auto flex gap-2">
          <button className="btn btn-sm" disabled={!onUp || busy} onClick={onUp} title="このマイルストーンを上へ" aria-label={`${m.name} を上へ`}>↑</button>
          <button className="btn btn-sm" disabled={!onDown || busy} onClick={onDown} title="このマイルストーンを下へ" aria-label={`${m.name} を下へ`}>↓</button>
          <button className="btn btn-sm" onClick={() => onEditMilestone(m)}>編集</button>
          <button className="btn btn-sm" onClick={() => onAddTaskSet(m)}>＋ タスクセット</button>
          <button className="btn btn-sm btn-primary" onClick={() => onAddTask(m)}>＋ タスク</button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[800px]">
          <thead>
            <tr>
              <th className="th w-8 pr-0" aria-label="並べ替え" />
              <th className="th">タスク</th><th className="th">状態</th><th className="th">担当</th><th className="th">業務区分</th>
              <th className="th">開始</th><th className="th">期限</th><th className="th text-right">進捗</th>
              <th className="th text-right">予定</th><th className="th text-right">実績</th>
            </tr>
          </thead>
          <tbody>
            <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
              {tasks.map((t) => <TaskLine key={t.id} t={t} milestoneDue={m.due_date} busy={busy} onEdit={onEditTask} />)}
            </SortableContext>
            {tasks.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={10}>タスクがありません</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TaskLine({ t, milestoneDue, busy, onEdit }: { t: Task; milestoneDue: string | null; busy: boolean; onEdit: (t: Task) => void }) {
  const users = useUsers();
  const categories = useCategories();
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: t.id, disabled: busy });
  const c = categories.data?.find((x) => x.id === t.category_id);
  return (
    <tr
      ref={setNodeRef}
      style={{ transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined, transition }}
      className={`cursor-pointer hover:bg-slate-50 ${isDragging ? 'bg-blue-50 opacity-40' : ''}`}
      onClick={() => onEdit(t)}
    >
      <td
        ref={setActivatorNodeRef}
        {...listeners}
        className="td cursor-grab touch-none pr-0 text-center text-slate-400 select-none hover:text-slate-700"
        title="ドラッグして並べ替え（別のマイルストーンへも移せます）"
        onClick={(e) => e.stopPropagation()}
      >
        ⠿
      </td>
      <td className="td">
        <span className="flex items-center gap-1.5">
          {t.kind === 'wait' && <WaitBadge />}
          {t.name}
          {t.kind === 'wait' && t.waiting_for && <span className="text-xs text-slate-500">（{t.waiting_for}）</span>}
        </span>
      </td>
      <td className="td"><StatusBadge status={t.status} /></td>
      <td className="td">{users.data?.find((u) => u.id === t.assignee_id)?.name ?? '未割当'}</td>
      <td className="td"><CategoryChip name={c?.name} color={c?.color} /></td>
      <td className="td tabular-nums">{fmtDate(t.start_date)}</td>
      <td className={`td tabular-nums ${isOverdue(t, todayString()) ? 'font-semibold text-red-600' : ''}`}>
        {fmtDate(t.due_date)}
        {exceedsMilestone(t, milestoneDue) && (
          <span className="ml-1 rounded bg-amber-100 px-1 text-xs font-normal text-amber-800" title={`マイルストーンの期日 ${fmtDate(milestoneDue)} より後です`}>
            期日超え
          </span>
        )}
      </td>
      <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : `${t.status === 'done' ? 100 : t.progress}%`}</td>
      <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : fmtH(t.estimate_h)}</td>
      <td className="td text-right tabular-nums">{t.kind === 'wait' ? '—' : fmtH(t.actual_h)}</td>
    </tr>
  );
}
