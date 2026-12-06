import { describe, expect, it } from 'vitest';
import { clearBlue, parseStatusNote, wrapBlue } from './statusNote.ts';
import { nextMilestone } from './progress.ts';

describe('進捗状況の説明の青字', () => {
  it('[[ ]] で囲んだところだけ青字にする', () => {
    expect(parseStatusNote('試作は[[完了]]。評価は[[来週から]]')).toEqual([
      { text: '試作は', blue: false },
      { text: '完了', blue: true },
      { text: '。評価は', blue: false },
      { text: '来週から', blue: true },
    ]);
  });

  it('閉じていない [[ や、ただの ]] は文字として残す', () => {
    expect(parseStatusNote('配列 a[[0] と b')).toEqual([{ text: '配列 a[[0] と b', blue: false }]);
    expect(parseStatusNote('完了]] です')).toEqual([{ text: '完了]] です', blue: false }]);
    expect(parseStatusNote('')).toEqual([]);
  });

  it('複数行のまま扱う', () => {
    expect(parseStatusNote('1行目\n[[2行目\n3行目]]')).toEqual([
      { text: '1行目\n', blue: false },
      { text: '2行目\n3行目', blue: true },
    ]);
  });

  it('青字をすべて戻す', () => {
    expect(clearBlue('試作は[[完了]]。[[評価中]]')).toBe('試作は完了。評価中');
  });

  it('選んだ範囲を青字にし、中の印は外して入れ子にしない', () => {
    const r = wrapBlue('試作は完了。評価中', 3, 5);
    expect(r.note).toBe('試作は[[完了]]。評価中');
    expect(r.note.slice(r.start, r.end)).toBe('完了');
    expect(wrapBlue('a[[b]]c', 0, 7).note).toBe('[[abc]]');
  });
});

describe('次のマイルストーン', () => {
  const task = (status: string) => ({ kind: 'work' as const, status, progress: 0, estimate_h: 1 });
  const today = '2026-12-07';

  it('並び順で最初の、まだ済んでいないマイルストーン', () => {
    const ms = [
      { id: 1, name: '基本設計', due_date: '2026-12-04', tasks: [task('done'), task('done')] },
      { id: 2, name: '試作', due_date: '2027-01-15', tasks: [task('done'), task('doing')] },
      { id: 3, name: '評価', due_date: '2027-02-15', tasks: [task('todo')] },
    ];
    expect(nextMilestone(ms, today)).toEqual({ id: 2, name: '試作', due_date: '2027-01-15', index: 2, progress: 50 });
  });

  it('期日を過ぎても終わっていなければ、そこにいる', () => {
    const ms = [{ id: 1, name: '基本設計', due_date: '2026-12-01', tasks: [task('doing')] }];
    expect(nextMilestone(ms, today)?.id).toBe(1);
  });

  it('タスクのないマイルストーンは、期日が過ぎていれば済んだとみなす', () => {
    const ms = [
      { id: 1, name: 'キックオフ', due_date: '2026-11-01', tasks: [] },
      { id: 2, name: '出荷', due_date: '2027-03-01', tasks: [] },
    ];
    expect(nextMilestone(ms, today)?.id).toBe(2);
  });

  it('すべて済んでいるか、マイルストーンがなければ null', () => {
    expect(nextMilestone([{ id: 1, name: 'A', due_date: null, tasks: [task('done')] }], today)).toBeNull();
    expect(nextMilestone([], today)).toBeNull();
  });
});
