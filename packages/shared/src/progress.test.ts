import { describe, expect, it } from 'vitest';
import { aggregateProgress, isOverdue, plannedProgress, type ProgressInput } from './progress.ts';

const t = (p: Partial<ProgressInput>): ProgressInput => ({
  kind: 'work',
  status: 'doing',
  progress: 0,
  estimate_h: null,
  ...p,
});

describe('aggregateProgress', () => {
  it('予定工数で加重平均', () => {
    expect(aggregateProgress([t({ progress: 100, estimate_h: 30 }), t({ progress: 0, estimate_h: 10 })])).toBe(75);
  });
  it('予定工数がなければ単純平均', () => {
    expect(aggregateProgress([t({ progress: 100 }), t({ progress: 0 })])).toBe(50);
  });
  it('完了タスクは100%扱い', () => {
    expect(aggregateProgress([t({ status: 'done', progress: 20, estimate_h: 1 })])).toBe(100);
  });
  it('待ちタスクは除外', () => {
    expect(aggregateProgress([t({ progress: 50, estimate_h: 10 }), t({ kind: 'wait', progress: 0 })])).toBe(50);
    expect(aggregateProgress([t({ kind: 'wait' })])).toBeNull();
  });
});

describe('plannedProgress', () => {
  it('稼働日ベースで経過率を出す', () => {
    // 12/7(月)〜12/11(金) の5稼働日。12/8 終了時点で 2/5
    expect(plannedProgress('2026-12-07', '2026-12-11', '2026-12-08')).toBe(40);
    expect(plannedProgress('2026-12-07', '2026-12-11', '2026-12-01')).toBe(0);
    expect(plannedProgress('2026-12-07', '2026-12-11', '2026-12-20')).toBe(100);
    expect(plannedProgress(null, '2026-12-11', '2026-12-08')).toBeNull();
  });
});

describe('isOverdue', () => {
  it('期限超過かつ未完了', () => {
    expect(isOverdue({ status: 'doing', due_date: '2026-11-30' }, '2026-12-01')).toBe(true);
    expect(isOverdue({ status: 'done', due_date: '2026-11-30' }, '2026-12-01')).toBe(false);
    expect(isOverdue({ status: 'doing', due_date: null }, '2026-12-01')).toBe(false);
  });
});
