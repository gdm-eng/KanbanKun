/**
 * 日付の入力欄（年・月・日の3つの欄）の決まり。画面の DateInput が使う。
 * ブラウザ標準の日付欄は年に6桁まで入るので、4桁を打っても月へ移らない。ここでは、
 * これ以上は入らないと決まったら次の欄へ移し、「/」でも、ありえる値なら次へ移す。
 */

export type DateSegment = 'y' | 'm' | 'd';

/** 欄に入れた結果。next なら次の欄へ移る */
export interface SegmentResult {
  value: string;
  next: boolean;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 日の上限。年と月が決まっていればその月の日数、まだなら 31 */
function maxDay(year: string, month: string): number {
  const y = Number(year);
  const m = Number(month);
  return year.length === 4 && m >= 1 && m <= 12 ? daysInMonth(y, m) : 31;
}

/**
 * 数字を1つ打ったとき。入らない数字なら null（打たなかったことにする）。
 * 欄がもう埋まっているときは、打ち直しとして最初から入れる。
 */
export function typeDigit(seg: DateSegment, cur: string, digit: string, year = '', month = ''): SegmentResult | null {
  const full = seg === 'y' ? cur.length >= 4 : cur.length >= 2;
  const base = full ? '' : cur;
  const v = base + digit;
  const n = Number(v);
  if (seg === 'y') return { value: v, next: v.length === 4 };
  const max = seg === 'm' ? 12 : maxDay(year, month);
  if (v.length === 1) {
    // 2桁目を足すと上限を超える数字なら、ここで決まる（月の 2〜9、日の 4〜9 など）
    if (n * 10 > max) return n === 0 ? { value: v, next: false } : { value: `0${v}`, next: true };
    return { value: v, next: false };
  }
  if (n < 1 || n > max) return null;
  return { value: v, next: true };
}

/** 「/」などの区切りを打ったとき。ありえる値になれば、そろえて次へ移る。まだ決められなければ null */
export function typeSeparator(seg: DateSegment, cur: string): SegmentResult | null {
  if (seg === 'y') {
    if (cur.length === 4) return { value: cur, next: true };
    // 2桁なら 20xx 年とみなす
    if (cur.length === 2) return { value: `20${cur}`, next: true };
    return null;
  }
  if (cur.length === 2 && Number(cur) >= 1) return { value: cur, next: true };
  if (cur.length === 1 && Number(cur) >= 1) return { value: `0${cur}`, next: true };
  return null;
}

/**
 * 3つの欄から 'YYYY-MM-DD' を作る。欄を離れたときのように、1桁の月・日と2桁の年はそろえる。
 * 全部空なら ''、日付にならなければ null。
 */
export function composeDate(y: string, m: string, d: string): string | null {
  if (!y && !m && !d) return '';
  const year = y.length === 2 ? `20${y}` : y;
  if (year.length !== 4 || !m || !d) return null;
  const mm = Number(m);
  const dd = Number(d);
  if (!(mm >= 1 && mm <= 12) || !(dd >= 1 && dd <= daysInMonth(Number(year), mm))) return null;
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/** 貼り付けた文字などを日付として読む（2026/12/25、2026-12-25、20261225、全角数字も）。読めなければ null */
export function parseLooseDate(text: string): string | null {
  const t = text.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[／．－年月]/g, '/').replace(/日$/, '');
  const m = /^(\d{4}|\d{2})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  return m ? composeDate(m[1]!, m[2]!, m[3]!) : null;
}
