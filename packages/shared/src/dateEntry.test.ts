import { describe, expect, it } from 'vitest';
import { composeDate, parseLooseDate, typeDigit, typeSeparator } from './dateEntry.ts';

/** 1つの欄に数字を順に打つ。移った時点で止める */
function typeAll(seg: 'y' | 'm' | 'd', keys: string, year = '', month = '') {
  let cur = '';
  for (const k of keys) {
    const r = typeDigit(seg, cur, k, year, month);
    if (!r) continue;
    cur = r.value;
    if (r.next) return { value: cur, next: true };
  }
  return { value: cur, next: false };
}

describe('日付の入力欄', () => {
  it('年は4桁で次へ移る', () => {
    expect(typeAll('y', '202')).toEqual({ value: '202', next: false });
    expect(typeAll('y', '2026')).toEqual({ value: '2026', next: true });
  });
  it('月は、2桁目を足すと13以上になる数字なら1桁で決まる', () => {
    expect(typeAll('m', '3')).toEqual({ value: '03', next: true });
    expect(typeAll('m', '1')).toEqual({ value: '1', next: false });
    expect(typeAll('m', '12')).toEqual({ value: '12', next: true });
    expect(typeAll('m', '0')).toEqual({ value: '0', next: false });
    expect(typeAll('m', '09')).toEqual({ value: '09', next: true });
    expect(typeDigit('m', '1', '5')).toBeNull(); // 15月はない
  });
  it('日は、その月の日数で決める（2月は3で決まる）', () => {
    expect(typeAll('d', '4')).toEqual({ value: '04', next: true });
    expect(typeAll('d', '3', '2026', '12')).toEqual({ value: '3', next: false });
    expect(typeAll('d', '3', '2026', '02')).toEqual({ value: '03', next: true });
    expect(typeDigit('d', '3', '1', '2026', '11')).toBeNull(); // 11月31日はない
    expect(typeAll('d', '31', '2026', '12')).toEqual({ value: '31', next: true });
  });
  it('埋まった欄に打つと、打ち直しになる', () => {
    expect(typeDigit('y', '2026', '2')).toEqual({ value: '2', next: false });
    expect(typeDigit('m', '12', '4')).toEqual({ value: '04', next: true });
  });
  it('「/」は、ありえる値のときだけ次へ移る', () => {
    expect(typeSeparator('y', '2026')).toEqual({ value: '2026', next: true });
    expect(typeSeparator('y', '26')).toEqual({ value: '2026', next: true });
    expect(typeSeparator('y', '202')).toBeNull();
    expect(typeSeparator('m', '1')).toEqual({ value: '01', next: true });
    expect(typeSeparator('m', '0')).toBeNull();
    expect(typeSeparator('m', '')).toBeNull();
  });
  it('3つの欄から日付を作る', () => {
    expect(composeDate('2026', '1', '5')).toBe('2026-01-05');
    expect(composeDate('26', '12', '25')).toBe('2026-12-25');
    expect(composeDate('2026', '2', '29')).toBeNull();
    expect(composeDate('2028', '2', '29')).toBe('2028-02-29');
    expect(composeDate('', '', '')).toBe('');
    expect(composeDate('2026', '', '')).toBeNull();
  });
  it('貼り付けた文字を日付として読む', () => {
    expect(parseLooseDate('2026/12/25')).toBe('2026-12-25');
    expect(parseLooseDate('2026-1-5')).toBe('2026-01-05');
    expect(parseLooseDate('20261225')).toBe('2026-12-25');
    expect(parseLooseDate('２０２６年１２月２５日')).toBe('2026-12-25');
    expect(parseLooseDate('12/25')).toBeNull();
  });
});
