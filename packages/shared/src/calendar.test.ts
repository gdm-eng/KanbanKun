import { describe, expect, it } from 'vitest';
import { addMonths, addWorkdays, countWorkdays, isWorkday, startOfWeek, type OverrideType } from './calendar.ts';

describe('addMonths', () => {
  it('ずらした月の1日を返す。年もまたぐ', () => {
    expect(addMonths('2026-12-31', 0)).toBe('2026-12-01');
    expect(addMonths('2026-12-31', 1)).toBe('2027-01-01');
    expect(addMonths('2027-01-15', -1)).toBe('2026-12-01');
  });
});

describe('isWorkday', () => {
  it('土日は休み、平日は稼働', () => {
    expect(isWorkday('2026-12-05')).toBe(false); // 土
    expect(isWorkday('2026-12-06')).toBe(false); // 日
    expect(isWorkday('2026-12-07')).toBe(true); // 月
  });
  it('指定休日と指定稼働日で上書きできる', () => {
    const o = new Map<string, OverrideType>([
      ['2026-12-07', 'holiday'],
      ['2026-12-05', 'workday'],
    ]);
    expect(isWorkday('2026-12-07', o)).toBe(false);
    expect(isWorkday('2026-12-05', o)).toBe(true);
  });
});

describe('countWorkdays', () => {
  it('1週間は5稼働日', () => {
    expect(countWorkdays('2026-12-07', '2026-12-13')).toBe(5);
  });
  it('年末年始の指定休日を除く', () => {
    const o = new Map<string, OverrideType>([
      ['2026-12-29', 'holiday'],
      ['2026-12-30', 'holiday'],
      ['2026-12-31', 'holiday'],
    ]);
    expect(countWorkdays('2026-12-28', '2027-01-01', o)).toBe(2); // 28(月) と 1/1(金)
  });
});

describe('addWorkdays', () => {
  it('0日なら次の稼働日', () => {
    expect(addWorkdays('2026-12-05', 0)).toBe('2026-12-07');
    expect(addWorkdays('2026-12-07', 0)).toBe('2026-12-07');
  });
  it('週末をまたいで進める', () => {
    expect(addWorkdays('2026-12-04', 1)).toBe('2026-12-07'); // 金 + 1 = 月
    expect(addWorkdays('2026-12-07', 5)).toBe('2026-12-14');
  });
});

describe('startOfWeek', () => {
  it('月曜始まり', () => {
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30'); // 日 → 前の月曜
    expect(startOfWeek('2026-12-09')).toBe('2026-12-07');
  });
});
