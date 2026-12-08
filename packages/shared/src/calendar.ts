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

/** 前の稼働日（当日が稼働日ならその日） */
export function prevWorkday(s: string, overrides: CalendarOverrides = new Map()): string {
  let d = s;
  while (!isWorkday(d, overrides)) d = addDays(d, -1);
  return d;
}

/** 稼働日を n 日ずらす（負なら前へ）。金曜の1日後は月曜。n=0 ならそのまま */
export function shiftWorkdays(s: string, n: number, overrides: CalendarOverrides = new Map()): string {
  let d = s;
  for (let i = 0; i < n; i++) d = nextWorkday(addDays(d, 1), overrides);
  for (let i = 0; i > n; i--) d = prevWorkday(addDays(d, -1), overrides);
  return d;
}

/** a から b まで何稼働日ずれているか（b が後なら正）。金曜 → 月曜は 1 */
export function workdayDiff(a: string, b: string, overrides: CalendarOverrides = new Map()): number {
  if (a === b) return 0;
  return a < b ? countWorkdays(addDays(a, 1), b, overrides) : -countWorkdays(addDays(b, 1), a, overrides);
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

/**
 * base から date までの稼働日オフセット（addWorkdays の逆）。
 * date が base 以降の最初の稼働日なら 0。date が base より前なら 0。
 */
export function workdayOffset(base: string, date: string, overrides: CalendarOverrides = new Map()): number {
  const first = nextWorkday(base, overrides);
  if (date <= first) return 0;
  return countWorkdays(first, date, overrides) - 1 + (isWorkday(date, overrides) ? 0 : 1);
}

/** 開始日〜期限の所要稼働日数（最低1） */
export function workdayDuration(start: string, due: string, overrides: CalendarOverrides = new Map()): number {
  return Math.max(1, countWorkdays(start, due, overrides));
}

/** テンプレートの相対日程を実際の日付にする */
export function resolveRelativeDates(
  base: string,
  offsetDays: number,
  durationDays: number,
  overrides: CalendarOverrides = new Map(),
): { start_date: string; due_date: string } {
  return {
    start_date: addWorkdays(base, offsetDays, overrides),
    due_date: addWorkdays(base, offsetDays + Math.max(1, durationDays) - 1, overrides),
  };
}

/** 週の月曜日 */
export function startOfWeek(s: string): string {
  const dow = dayOfWeek(s);
  return addDays(s, dow === 0 ? -6 : 1 - dow);
}

/** n か月ずらした月の1日 */
export function addMonths(s: string, n: number): string {
  return formatDate(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1 + n, 1));
}

export function todayString(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}
