/**
 * 稼働日カレンダー。
 * 基本は土日休み。calendar_overrides で「指定休日」「指定稼働日」を上書きする。
 * 日付はすべて 'YYYY-MM-DD' 文字列で扱い、内部計算は UTC で行う（タイムゾーンのずれを避けるため）。
 */

export type OverrideType = 'holiday' | 'workday';
export type CalendarOverrides = ReadonlyMap<string, OverrideType>;

const DAY_MS = 86_400_000;

export function parseDate(s: string): number {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

export function formatDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

export function addDays(s: string, n: number): string {
  return formatDate(parseDate(s) + n * DAY_MS);
}

/** 0=日曜 … 6=土曜 */
export function dayOfWeek(s: string): number {
  return new Date(parseDate(s)).getUTCDay();
}

export function isWorkday(s: string, overrides: CalendarOverrides = new Map()): boolean {
  const o = overrides.get(s);
  if (o === 'holiday') return false;
  if (o === 'workday') return true;
  const dow = dayOfWeek(s);
  return dow !== 0 && dow !== 6;
}

/** from〜to（両端含む）の日付を列挙する */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = parseDate(from), end = parseDate(to); t <= end; t += DAY_MS) out.push(formatDate(t));
  return out;
}

/** from〜to（両端含む）の稼働日数 */
export function countWorkdays(from: string, to: string, overrides: CalendarOverrides = new Map()): number {
  return eachDay(from, to).filter((d) => isWorkday(d, overrides)).length;
}

/** 次の稼働日（当日が稼働日ならその日） */
export function nextWorkday(s: string, overrides: CalendarOverrides = new Map()): string {
  let d = s;
  while (!isWorkday(d, overrides)) d = addDays(d, 1);
  return d;
}

/**
 * 稼働日を n 日進める。n=0 なら「s 以降の最初の稼働日」。
 * テンプレートの相対日程（開始日 + offset 稼働日）の計算に使う。
 */
export function addWorkdays(s: string, n: number, overrides: CalendarOverrides = new Map()): string {
  let d = nextWorkday(s, overrides);
  for (let i = 0; i < n; i++) d = nextWorkday(addDays(d, 1), overrides);
  return d;
}

/** 週の月曜日 */
export function startOfWeek(s: string): string {
  const dow = dayOfWeek(s);
  return addDays(s, dow === 0 ? -6 : 1 - dow);
}

export function todayString(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}
