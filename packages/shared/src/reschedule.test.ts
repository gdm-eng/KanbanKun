import { describe, expect, it } from 'vitest';
import { shiftWorkdays, workdayDiff, type OverrideType } from './calendar.ts';
import { applyPlan, compareBaseline, downstreamIds, planCascade, planImpact, planRangeShift, shiftTask, type SchedulePlan } from './reschedule.ts';

// 2026-12-04 は金曜、12-07 は月曜
const t = (id: number, start_date: string | null, due_date: string | null, status = 'todo') => ({ id, start_date, due_date, status });
const dep = (predecessor_id: number, successor_id: number) => ({ predecessor_id, successor_id });
const d = (start_date: string | null, due_date: string | null) => ({ start_date, due_date });
const after = (p: SchedulePlan) => Object.fromEntries(p.tasks.map((c) => [c.id, c.after]));

describe('稼働日でずらす', () => {
  it('金曜の1日後は月曜、月曜の1日前は金曜', () => {
    expect(shiftWorkdays('2026-12-04', 1)).toBe('2026-12-07');
    expect(shiftWorkdays('2026-12-07', -1)).toBe('2026-12-04');
    expect(workdayDiff('2026-12-04', '2026-12-07')).toBe(1);
    expect(workdayDiff('2026-12-07', '2026-12-04')).toBe(-1);
  });
  it('指定休日は飛ばし、指定稼働日の土曜には置く', () => {
    expect(shiftWorkdays('2026-12-04', 1, new Map<string, OverrideType>([['2026-12-07', 'holiday']]))).toBe('2026-12-08');
    expect(shiftWorkdays('2026-12-04', 1, new Map<string, OverrideType>([['2026-12-05', 'workday']]))).toBe('2026-12-05');
  });
  it('休日にかかるタスクは稼働日に寄せ、所要稼働日数を保つ', () => {
    expect(shiftTask(d('2026-12-05', '2026-12-08'), 1)).toEqual(d('2026-12-08', '2026-12-09'));
    expect(shiftTask(d('2026-12-05', '2026-12-06'), 1)).toEqual(d('2026-12-08', '2026-12-08'));
    expect(shiftTask(d(null, '2026-12-04'), 1)).toEqual(d(null, '2026-12-07'));
    expect(shiftTask(d('2026-12-05', '2026-12-06'), 0)).toEqual(d('2026-12-05', '2026-12-06'));
  });
});

describe('planCascade', () => {
  const tasks = [
    t(1, '2026-12-03', '2026-12-04'),
    t(2, '2026-12-07', '2026-12-08'),
    t(3, '2026-12-07', '2026-12-11'),
    t(4, '2026-12-14', '2026-12-18'),
    t(5, '2026-12-14', '2026-12-18'),
  ];

  it('期限を土曜まで伸ばすと月曜になり、後続は1稼働日ずつずれる（合流しても二重にずれない）', () => {
    const p = planCascade(tasks, [dep(1, 2), dep(1, 3), dep(2, 4), dep(3, 4)], { id: 1, mode: 'resize', target: '2026-12-05' });
    expect(p.delta).toBe(1);
    expect(after(p)).toEqual({
      1: d('2026-12-03', '2026-12-07'),
      2: d('2026-12-08', '2026-12-09'),
      3: d('2026-12-08', '2026-12-14'),
      4: d('2026-12-15', '2026-12-21'),
    });
  });
  it('左へ動かして休日に当たったら前の稼働日。後続も前倒しになる', () => {
    const p = planCascade(tasks, [dep(2, 4)], { id: 2, mode: 'move', target: '2026-12-06' });
    expect(p.delta).toBe(-1);
    expect(after(p)).toEqual({ 2: d('2026-12-04', '2026-12-07'), 4: d('2026-12-11', '2026-12-17') });
  });
  it('期限は開始日より前に縮まない。動かさなければ変更なし', () => {
    expect(after(planCascade(tasks, [], { id: 3, mode: 'resize', target: '2026-12-01' }))).toEqual({ 3: d('2026-12-07', '2026-12-07') });
    expect(planCascade(tasks, [dep(1, 2)], { id: 1, mode: 'move', target: '2026-12-03' }).tasks).toEqual([]);
  });
  it('休日に置かれたタスクは、次の稼働日へ動かすだけでも変更になる', () => {
    const p = planCascade([t(1, '2026-12-05', '2026-12-05')], [], { id: 1, mode: 'move', target: '2026-12-07' });
    expect(after(p)).toEqual({ 1: d('2026-12-07', '2026-12-07') });
  });
  it('完了したタスクは動かさず、その先へも進まない', () => {
    const withDone = tasks.map((x) => (x.id === 2 ? { ...x, status: 'done' } : x));
    expect([...downstreamIds(withDone, [dep(1, 2), dep(2, 4), dep(1, 3)], 1)]).toEqual([3]);
  });
});

describe('planRangeShift', () => {
  const ms = [
    { id: 10, due_date: '2026-12-11', tasks: [t(1, '2026-12-01', '2026-12-08'), t(2, '2026-12-07', '2026-12-11'), t(3, '2026-12-08', '2026-12-09', 'done')] },
    { id: 11, due_date: '2026-12-25', tasks: [t(4, null, '2026-12-18'), t(5, null, null)] },
  ];
  const base = { from: '2026-12-07', milestoneIds: new Set([10, 11]), delta: 1, moveMilestones: false };
  it('起点以降に始まる未完了のタスクだけを動かす', () => {
    const p = planRangeShift(ms, base);
    expect(after(p)).toEqual({ 2: d('2026-12-08', '2026-12-14'), 4: d(null, '2026-12-21') });
    expect(p.milestones).toEqual([]);
  });
  it('選んだマイルストーンだけを、期日ごと動かせる', () => {
    const p = planRangeShift(ms, { ...base, milestoneIds: new Set([10]), moveMilestones: true });
    expect(p.tasks.map((x) => x.id)).toEqual([2]);
    expect(p.milestones).toEqual([{ id: 10, before: '2026-12-11', after: '2026-12-14' }]);
  });
  it('新しく増えた警告だけを数える', () => {
    // タスク6 はもともと期日を過ぎている
    const already = [{ ...ms[0]!, tasks: [...ms[0]!.tasks, t(6, '2026-12-14', '2026-12-15')] }, ms[1]!];
    expect(planImpact(already, [], planRangeShift(already, base))).toEqual({ violations: 0, overruns: 1 });
    expect(planImpact(already, [], planRangeShift(already, { ...base, moveMilestones: true }))).toEqual({ violations: 0, overruns: 0 });
    // 先行だけを動かすと、依存関係の違反が増える
    const only1 = planRangeShift(already, { ...base, milestoneIds: new Set([10]) });
    expect(planImpact(already, [dep(2, 6), dep(6, 2)], { ...only1, tasks: only1.tasks.filter((c) => c.id === 2) }).violations).toBe(1);
  });
});

describe('compareBaseline', () => {
  it('ずれ・追加と、マイルストーンの期日と最終日のずれ', () => {
    const tasks = [t(1, '2026-12-03', '2026-12-04'), t(2, '2026-12-07', '2026-12-08')];
    const ms = [{ id: 10, due_date: '2026-12-11', tasks }];
    const baseline = {
      tasks: tasks.map((x) => ({ task_id: x.id, start_date: x.start_date, due_date: x.due_date })),
      milestones: [{ milestone_id: 10, due_date: '2026-12-11' }],
    };
    const moved = applyPlan(ms, planCascade(tasks, [], { id: 2, mode: 'resize', target: '2026-12-14' }));
    moved[0]!.tasks.push(t(3, null, null));
    const c = compareBaseline(moved, baseline);
    expect(c.tasks.get(1)).toMatchObject({ changed: false, endDelta: 0 });
    expect(c.tasks.get(2)).toMatchObject({ changed: true, startDelta: 0, endDelta: 4 });
    expect(c.tasks.get(3)).toMatchObject({ base: null, changed: true });
    expect(c.milestones.get(10)).toEqual({ baseDue: '2026-12-11', dueDelta: 0, end: '2026-12-14', endDelta: 4 });
  });
});
