import type { z } from 'zod';
import type { ApiError } from '@kanbankun/shared';

export class HttpError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409,
    public body: ApiError,
  ) {
    super(body.error);
  }
}

export const notFound = (what = 'データ') => new HttpError(404, { error: `${what}が見つかりません`, code: 'not_found' });
export const forbidden = () => new HttpError(403, { error: '管理者のみ操作できます', code: 'forbidden' });
export const conflict = () =>
  new HttpError(409, {
    error: '他の人が先に更新しました。画面を再読み込みしてから、もう一度操作してください。',
    code: 'conflict',
  });

export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join('.') || '入力'}: ${i.message}`).join(' / ');
    throw new HttpError(400, { error: msg, code: 'validation', details: r.error.issues });
  }
  return r.data;
}
