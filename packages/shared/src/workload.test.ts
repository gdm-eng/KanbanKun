import { describe, expect, it } from 'vitest';
import { computeActuals, computeWorkload, makeBuckets, spreadEstimate, sumActuals, type LoadTask } from './workload.ts';
import type { OverrideType } from './calendar.ts';

const task = (p: Partial<LoadTask>): LoadTask => ({
  id: 1,
  kind: 'work',
  assignee_id: 1,
  start_date: null,
  due_date: null,
  estimate_h: null,
  ...p,
});

describe('makeBuckets', () => {
  it('週は月曜始まり', () => {
    expect(makeBuckets('week', '2026-12-02', 2).map((b) => [b.from, b.to])).toEqual([
      ['2026-11-30', '2026-12-06'],
      ['2026-12-07', '2026-12-13'],
    ]);
  });
  it('月は年をまたぐ', () => {
    expect(makeBuckets('month', '2026-12-15', 3).map((b) => [b.key, b.to])).toEqual([
      ['2026-12', '2026-12-31'],
      ['2027-01', '2027-01-31'],
      ['2027-02', '2027-02-28'],
    ]);
  });
});

describe('spreadEstimate', () => {
  it('稼働日に均等に割り振る（土日は除く）', () => {
    const m = spreadEstimate(task({ start_date: '2026-12-04', due_date: '2026-12-07', estimate_h: 8 }));
    expect([...m]).toEqual([
      ['2026-12-04', 4],
      ['2026-12-07', 4],
    ]);
  });
  it('指定休日は除き、期間が全部休日なら期限日に積む', () => {
    const o = new Map<string, OverrideType>([['2026-12-07', 'holiday']]);
    expect([...spreadEstimate(task({ start_date: '2026-12-05', due_date: '2026-12-07', estimate_h: 3 }), o)]).toEqual([['2026-12-07', 3]]);
  });
  it('待ちタスク・工数なし・日付なしは対象外', () => {
    expect(spreadEstimate(task({ kind: 'wait', due_date: '2026-12-07', estimate_h: 3 })).size).toBe(0);
    expect(spreadEstimate(task({ due_date: '2026-12-07' })).size).toBe(0);
    expect(spreadEstimate(task({ estimate_h: 3 })).size).toBe(0);
  });
});

describe('computeWorkload', () => {
  it('担当者×週に集計し、稼働上限を稼働日から出す', () => {
    const buckets = makeBuckets('week', '2026-12-07', 2);
    const o = new Map<string, OverrideType>([['2026-12-08', 'holiday']]);
    const users = [{ id: 1, daily_capacity_h: 8 }, { id: 2, daily_capacity_h: 6 }];
    const w = computeWorkload(
      [
        // 12/10(木)〜12/15(火): 稼働日 10,11,14,15 の4日に 4h ずつ
        task({ id: 10, start_date: '2026-12-10', due_date: '2026-12-15', estimate_h: 16 }),
        task({ id: 11, assignee_id: null, due_date: '2026-12-07', estimate_h: 2 }),
      ],
      users,
      buckets,
      o,
    );
    const u1 = w.get(1)!;
    expect(u1.get('2026-12-07')).toMatchObject({ hours: 8, capacity: 32 }); // 休日1日で稼働4日
    expect(u1.get('2026-12-14')).toMatchObject({ hours: 8, capacity: 40, tasks: [{ id: 10, hours: 8 }] });
    expect(w.get(2)!.get('2026-12-07')!.hours).toBe(0);
    expect(w.get(0)!.get('2026-12-07')).toMatchObject({ hours: 2, capacity: 0 });
  });
});

describe('computeActuals', () => {
  const buckets = makeBuckets('week', '2026-12-07', 2);
  const log = (user_id: number, task_id: number | null, work_date: string, hours: number) => ({ user_id, task_id, work_date, hours });

  it('記録した人と期間ごとに、タスクの時間をまとめる。期間の外は数えない', () => {
    const a = computeActuals(
      [log(1, 10, '2026-12-07', 3), log(1, 10, '2026-12-13', 2), log(1, null, '2026-12-08', 1), log(1, 10, '2026-12-14', 4), log(2, 10, '2026-12-07', 5), log(1, 10, '2026-12-06', 9)],
      buckets,
    );
    expect(a.get(1)!.get('2026-12-07')).toEqual({ hours: 6, tasks: [{ id: 10, hours: 5 }, { id: null, hours: 1 }] });
    expect(a.get(1)!.get('2026-12-14')).toEqual({ hours: 4, tasks: [{ id: 10, hours: 4 }] });
    expect(a.get(2)!.get('2026-12-14')).toBeUndefined();
  });

  it('グループの小計では、同じタスクを1つにまとめる', () => {
    const a = computeActuals([log(1, 10, '2026-12-07', 3), log(2, 10, '2026-12-07', 5)], buckets);
    expect(sumActuals([1, 2, 3].map((id) => a.get(id)?.get('2026-12-07')))).toEqual({ hours: 8, tasks: [{ id: 10, hours: 8 }] });
  });
});
