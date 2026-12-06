/**
 * プロジェクトの進捗状況の説明。[[ と ]] で囲んだところを青字（更新したところ）として表示する。
 * 閉じていない [[ は、ただの文字として扱う。
 */
export interface NoteSegment {
  text: string;
  blue: boolean;
}

export const BLUE_OPEN = '[[';
export const BLUE_CLOSE = ']]';

export function parseStatusNote(note: string): NoteSegment[] {
  const out: NoteSegment[] = [];
  const push = (text: string, blue: boolean) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.blue === blue) last.text += text;
    else out.push({ text, blue });
  };
  let i = 0;
  while (i < note.length) {
    const open = note.indexOf(BLUE_OPEN, i);
    const close = open < 0 ? -1 : note.indexOf(BLUE_CLOSE, open + BLUE_OPEN.length);
    if (open < 0 || close < 0) {
      push(note.slice(i), false);
      break;
    }
    push(note.slice(i, open), false);
    push(note.slice(open + BLUE_OPEN.length, close), true);
    i = close + BLUE_CLOSE.length;
  }
  return out;
}

/** 青字の印をすべて外す（中の文字は残す） */
export function clearBlue(note: string): string {
  return parseStatusNote(note)
    .map((s) => s.text)
    .join('');
}

/** start〜end の範囲を青字にする。範囲の中にある印は外してから囲み直す（入れ子にしない） */
export function wrapBlue(note: string, start: number, end: number): { note: string; start: number; end: number } {
  const inner = clearBlue(note.slice(start, end));
  const next = note.slice(0, start) + BLUE_OPEN + inner + BLUE_CLOSE + note.slice(end);
  return { note: next, start: start + BLUE_OPEN.length, end: start + BLUE_OPEN.length + inner.length };
}
