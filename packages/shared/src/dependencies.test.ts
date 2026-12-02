import { describe, expect, it } from 'vitest';
import { dependencyViolations, wouldCreateCycle } from './dependencies.ts';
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
