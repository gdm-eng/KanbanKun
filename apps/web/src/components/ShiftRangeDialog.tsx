import { useMemo, useState } from 'react';
import { planRangeShift, todayString, type CalendarOverrides, type ProjectDetail, type SchedulePlan } from '@kanbankun/shared';
import { Field, fmtDate, Modal } from './ui.tsx';

/** 起点の日以降のタスクを、まとめて何稼働日かずらす。ここでは保存せず、ガントでの確認に進む */
export function ShiftRangeDialog({
  project,
  initialFrom,
  overrides,
  onPreview,
  onClose,
}: {
  project: ProjectDetail;
  initialFrom?: string;
  overrides: CalendarOverrides;
  onPreview: (plan: SchedulePlan) => void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(initialFrom ?? todayString());
  const [days, setDays] = useState('1');
  const [direction, setDirection] = useState<1 | -1>(1);
  const [moveMilestones, setMoveMilestones] = useState(false);
  const [ids, setIds] = useState<ReadonlySet<number>>(() => new Set(project.milestones.map((m) => m.id)));

  const n = Number(days);
  const valid = from !== '' && Number.isInteger(n) && n >= 1 && n <= 1000;
  const plan = useMemo(
    () => (valid ? planRangeShift(project.milestones, { from, milestoneIds: ids, delta: n * direction, moveMilestones }, overrides) : null),
    [project, from, ids, n, direction, moveMilestones, overrides, valid],
  );
  const empty = !plan || (plan.tasks.length === 0 && plan.milestones.length === 0);
  const toggle = (id: number) => {
    const next = new Set(ids);
    if (!next.delete(id)) next.add(id);
    setIds(next);
  };

  return (
    <Modal title={`「${project.name}」の日程をまとめてずらす`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (plan && !empty) onPreview(plan);
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="起点の日（この日以降に始まるタスク）">
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
          </Field>
          <Field label="ずらす稼働日数">
            <div className="flex gap-2">
              <input className="input w-20" type="number" min={1} max={1000} step={1} value={days} onChange={(e) => setDays(e.target.value)} required autoFocus />
              <select className="input" aria-label="向き" value={direction} onChange={(e) => setDirection(e.target.value === '1' ? 1 : -1)}>
                <option value={1}>うしろへ</option>
                <option value={-1}>前へ</option>
              </select>
            </div>
          </Field>
        </div>
        <fieldset>
          <legend className="label">対象のマイルストーン</legend>
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {project.milestones.map((m) => (
              <label key={m.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={ids.has(m.id)} onChange={() => toggle(m.id)} />
                {m.name}
                <span className="text-xs text-slate-500">期日 {fmtDate(m.due_date)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={moveMilestones} onChange={(e) => setMoveMilestones(e.target.checked)} />
          マイルストーンの期日も一緒にずらす
        </label>
        <p className="text-xs text-slate-500">完了したタスクと、起点の日より前に始まるタスクは動かしません。休日は飛ばします。</p>
        <div className="flex items-center gap-2">
          <button className="btn btn-primary" disabled={empty}>プレビュー</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <span className="ml-auto text-sm text-slate-600">
            対象 タスク{plan?.tasks.length ?? 0}件{plan && plan.milestones.length > 0 && `・マイルストーン${plan.milestones.length}件`}
          </span>
        </div>
      </form>
    </Modal>
  );
}
