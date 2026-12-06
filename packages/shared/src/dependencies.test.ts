import { describe, expect, it } from 'vitest';
import { dependencyViolations, exceedsMilestone, milestoneOverruns, wouldCreateCycle } from './dependencies.ts';
import { resolveRelativeDates, workdayDuration, workdayOffset, type OverrideType } from './calendar.ts';

describe('wouldCreateCycle', () => {
  const deps = [
    { predecessor_id: 1, successor_id: 2 },
    { predecessor_id: 2, successor_id: 3 },
  ];
  it('循環を検出する', () => {
    expect(wouldCreateCycle(deps, 3, 1)).toBe(true);
    expect(wouldCreateCycle(deps, 2, 2)).toBe(true);
  });
  it('循環しなければ false', () => {
    expect(wouldCreateCycle(deps, 1, 3)).toBe(false);
    expect(wouldCreateCycle(deps, 4, 1)).toBe(false);
  });
});

describe('dependencyViolations', () => {
  it('後続の開始日が先行の期限以前なら違反', () => {
    const tasks = [
      { id: 1, start_date: '2026-12-01', due_date: '2026-12-04' },
      { id: 2, start_date: '2026-12-04', due_date: '2026-12-10' },
      { id: 3, start_date: '2026-12-07', due_date: '2026-12-10' },
      { id: 4, start_date: null, due_date: null },
    ];
    const deps = [
      { predecessor_id: 1, successor_id: 2 },
      { predecessor_id: 1, successor_id: 3 },
      { predecessor_id: 1, successor_id: 4 },
    ];
    expect(dependencyViolations(tasks, deps)).toEqual([{ predecessor_id: 1, successor_id: 2 }]);
  });
});

describe('相対日程', () => {
  it('稼働日オフセットと実日付が往復する', () => {
    const base = '2026-12-07'; // 月
    expect(workdayOffset(base, '2026-12-07')).toBe(0);
    expect(workdayOffset(base, '2026-12-14')).toBe(5);
    expect(resolveRelativeDates(base, 5, 3)).toEqual({ start_date: '2026-12-14', due_date: '2026-12-16' });
  });
  it('休日が入ると後ろにずれる', () => {
    const o = new Map<string, OverrideType>([['2026-12-08', 'holiday']]);
    expect(resolveRelativeDates('2026-12-07', 1, 2, o)).toEqual({ start_date: '2026-12-09', due_date: '2026-12-10' });
  });
  it('土日をまたぐ所要日数', () => {
    expect(workdayDuration('2026-12-04', '2026-12-08')).toBe(3);
    expect(workdayDuration('2026-12-05', '2026-12-05')).toBe(1);
  });
});

describe('マイルストーンの期日を過ぎるタスク', () => {
  const t = (o: Partial<{ id: number; status: string; start_date: string | null; due_date: string | null }>) => ({
    id: 1,
    status: 'todo',
    start_date: null,
    due_date: null,
    ...o,
  });

  it('期限が期日より後なら警告、同じ日までは警告しない', () => {
    expect(exceedsMilestone(t({ due_date: '2026-12-25' }), '2026-12-24')).toBe(true);
    expect(exceedsMilestone(t({ due_date: '2026-12-24' }), '2026-12-24')).toBe(false);
    // 前のマイルストーンの時期から始まっていても、期日までに終わるなら問題ない
    expect(exceedsMilestone(t({ start_date: '2026-11-01', due_date: '2026-12-20' }), '2026-12-24')).toBe(false);
  });

  it('期限がなければ開始日で判断し、日付のないもの・完了したもの・期日のないマイルストーンは判定しない', () => {
    expect(exceedsMilestone(t({ start_date: '2027-01-05' }), '2026-12-24')).toBe(true);
    expect(exceedsMilestone(t({}), '2026-12-24')).toBe(false);
    expect(exceedsMilestone(t({ status: 'done', due_date: '2027-01-05' }), '2026-12-24')).toBe(false);
    expect(exceedsMilestone(t({ due_date: '2027-01-05' }), null)).toBe(false);
  });

  it('マイルストーンと組にして返す', () => {
    const a = t({ id: 1, due_date: '2027-01-05' });
    const b = t({ id: 2, due_date: '2026-12-01' });
    const m1 = { id: 10, due_date: '2026-12-24', tasks: [a, b] };
    const m2 = { id: 11, due_date: '2027-02-01', tasks: [t({ id: 3, due_date: '2027-01-20' })] };
    expect(milestoneOverruns([m1, m2])).toEqual([{ milestone: m1, task: a }]);
  });
});
