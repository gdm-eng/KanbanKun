import { useMemo, useState } from 'react';
import { planImpact, type SchedulePlan, type TaskDates } from '@kanbankun/shared';
import type { Draft } from './GanttSection.tsx';
import { fmtDate, StatusBadge } from './ui.tsx';

const fmtRange = (d: TaskDates) => `${fmtDate(d.start_date)}〜${fmtDate(d.due_date)}`;

/** 画面の下に浮かせる帯（出したときにガントの位置がずれないように、重ねて置く） */
const BAR = 'card fixed bottom-4 left-1/2 z-30 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 p-3 shadow-lg';

/** 確定前の変更案の帯。影響を見て、確定するか取り消す */
export function ReschedulePanel({
  draft,
  plan,
  hiddenCount,
  saving,
  onExclude,
  onConfirm,
  onCancel,
}: {
  draft: Draft;
  /** チェックを外したタスクを除いた変更案 */
  plan: SchedulePlan;
  /** 絞り込みで画面に出ていないが、一緒に動くタスクの数 */
  hiddenCount: number;
  saving: boolean;
  onExclude: (ids: ReadonlySet<number>) => void;
  onConfirm: (plan: SchedulePlan) => void;
  onCancel: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { project, originId, excluded } = draft;
  const impact = useMemo(() => planImpact(project.milestones, project.dependencies, plan), [project, plan]);
  const info = useMemo(
    () => new Map(project.milestones.flatMap((m) => m.tasks.map((t) => [t.id, { task: t, milestone: m.name }] as const))),
    [project],
  );
  const toggle = (id: number) => {
    const next = new Set(excluded);
    if (!next.delete(id)) next.add(id);
    onExclude(next);
  };
  const count = plan.tasks.length;

  return (
    <div className={`${BAR} border-blue-400`} role="region" aria-label="日程の変更案">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span>
          <b>{count}件</b>
          {plan.milestones.length > 0 && <>と<b>マイルストーン{plan.milestones.length}件</b></>}
          を<b>{Math.abs(plan.delta)}稼働日{plan.delta > 0 ? 'うしろ' : '前'}</b>へ
          {hiddenCount > 0 && <span className="text-slate-500">（うち表示していないタスク {hiddenCount}件）</span>}
        </span>
        <span className={impact.overruns ? 'font-semibold text-amber-700' : 'text-slate-500'}>新たに期日超え {impact.overruns}件</span>
        <span className={impact.violations ? 'font-semibold text-red-700' : 'text-slate-500'}>依存関係の違反 {impact.violations}件</span>
        <div className="flex gap-2">
          <button className="btn btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>内訳 {open ? '▾' : '▴'}</button>
          <button className="btn btn-sm btn-primary" disabled={saving || (count === 0 && plan.milestones.length === 0)} onClick={() => onConfirm(plan)}>確定</button>
          {originId !== null && (
            <button
              className="btn btn-sm"
              disabled={saving}
              onClick={() => onConfirm({ ...draft.plan, tasks: draft.plan.tasks.filter((c) => c.id === originId) })}
            >
              このタスクだけ動かす
            </button>
          )}
          <button className="btn btn-sm" disabled={saving} onClick={onCancel}>取消</button>
        </div>
      </div>
      {open && (
        <div className="mt-2 max-h-[40vh] overflow-auto border-t border-slate-200 pt-2">
          <table className="w-full">
            <tbody>
              {draft.plan.milestones.map((c) => (
                <tr key={`m${c.id}`} className="text-sm">
                  <td />
                  <td className="py-1 pr-4"><span className="text-amber-500">◆</span> {project.milestones.find((m) => m.id === c.id)?.name}</td>
                  <td />
                  <td className="py-1 whitespace-nowrap tabular-nums"><span className="text-slate-500">{fmtDate(c.before)}</span> → {fmtDate(c.after)}</td>
                </tr>
              ))}
              {draft.plan.tasks.map((c) => {
                const x = info.get(c.id);
                return (
                  <tr key={c.id} className={`text-sm ${excluded.has(c.id) ? 'text-slate-400' : ''}`}>
                    <td className="py-1 pr-2">
                      <input
                        type="checkbox"
                        aria-label={`${x?.task.name} を動かす`}
                        checked={!excluded.has(c.id)}
                        disabled={saving || c.id === originId}
                        onChange={() => toggle(c.id)}
                      />
                    </td>
                    <td className="py-1 pr-4">
                      <span className="text-xs text-slate-500">{x?.milestone} / </span>
                      {x?.task.name}
                    </td>
                    <td className="py-1 pr-4 whitespace-nowrap">{x && <StatusBadge status={x.task.status} />}</td>
                    <td className="py-1 whitespace-nowrap tabular-nums"><span className="text-slate-500">{fmtRange(c.before)}</span> → {fmtRange(c.after)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** 確定したあとに出す「元に戻す」 */
export function UndoBar({
  taskCount,
  milestoneCount,
  pending,
  onUndo,
  onClose,
}: {
  taskCount: number;
  milestoneCount: number;
  pending: boolean;
  onUndo: () => void;
  onClose: () => void;
}) {
  return (
    <div className={`${BAR} flex items-center gap-3 text-sm`} role="status">
      <span>タスク{taskCount}件{milestoneCount > 0 && `とマイルストーン${milestoneCount}件`}を動かしました</span>
      <button className="btn btn-sm" disabled={pending} onClick={onUndo}>元に戻す</button>
      <button className="text-slate-400 hover:text-slate-700" onClick={onClose} aria-label="閉じる">✕</button>
    </div>
  );
}
