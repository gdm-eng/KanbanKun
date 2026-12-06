import { useQuery } from '@tanstack/react-query';
import type { ApiError, CalendarOverride, CalendarOverrides, Category, Group, ProjectCategory, Template, User } from '@kanbankun/shared';

export class ApiErr extends Error {
  constructor(
    public status: number,
    public body: ApiError,
  ) {
    super(body.error);
  }
  get isConflict() {
    return this.status === 409;
  }
}

/** JSON API 呼び出し。認証はブラウザが Basic 認証ヘッダーを自動で付ける。 */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  // location.origin を基準にする（URL に ID:パスワード@ が含まれていると相対パスの fetch が失敗するため）
  const res = await fetch(`${location.origin}/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({ error: `通信エラー (${res.status})` }));
  if (!res.ok) throw new ApiErr(res.status, data);
  return data as T;
}

export const get = <T>(path: string) => api<T>('GET', path);

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => get<User>('/me'), staleTime: Infinity });
export const useUsers = () => useQuery({ queryKey: ['users'], queryFn: () => get<User[]>('/users') });
export const useGroups = () => useQuery({ queryKey: ['groups'], queryFn: () => get<Group[]>('/groups') });
export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: () => get<Category[]>('/categories') });
export const useProjectCategories = () =>
  useQuery({ queryKey: ['project-categories'], queryFn: () => get<ProjectCategory[]>('/project-categories') });
export const useTaskTemplates = () => useQuery({ queryKey: ['templates', 'tasks'], queryFn: () => get<Template[]>('/templates/tasks') });

/** 指定休日・指定稼働日（件数は少ないので全件取る） */
export const useCalendar = () =>
  useQuery({
    queryKey: ['calendar'],
    queryFn: () => get<CalendarOverride[]>('/calendar'),
    select: (rows) => new Map(rows.map((r) => [r.date, r.type])) as CalendarOverrides,
  });

/** 数値入力欄の値 → number | null */
export const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
/** 日付入力欄の値 → string | null */
export const dateOrNull = (s: string) => (s ? s : null);
