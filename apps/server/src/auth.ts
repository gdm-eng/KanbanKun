import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { User } from '@kanbankun/shared';
import { get, type DB } from './db.ts';

/** パスワードは scrypt（Node 標準）でハッシュ化する。形式: scrypt$<salt>$<hash> */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [algo, saltB64, hashB64] = stored.split('$');
  if (algo !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

interface UserRow {
  id: number;
  login_id: string;
  name: string;
  password_hash: string;
  is_admin: number;
  daily_capacity_h: number;
  active: number;
  group_id: number | null;
}

export function toUser(r: Omit<UserRow, 'password_hash'>): User {
  return {
    id: r.id,
    login_id: r.login_id,
    name: r.name,
    is_admin: !!r.is_admin,
    daily_capacity_h: r.daily_capacity_h,
    active: !!r.active,
    group_id: r.group_id ?? null,
  };
}

/**
 * 認証済みヘッダーのキャッシュ。scrypt はわざと遅いので、毎リクエスト計算しないようにする。
 * ユーザー情報を変更したら clearAuthCache() を呼ぶ。
 */
const cache = new Map<string, { user: User; expires: number }>();
const CACHE_MS = 5 * 60_000;
export function clearAuthCache() {
  cache.clear();
}

export type AuthEnv = { Variables: { user: User } };

export const REALM = 'Basic realm="KanbanKun", charset="UTF-8"';

export function basicAuth(db: DB): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const header = c.req.header('Authorization') ?? '';
    const now = Date.now();
    const hit = cache.get(header);
    if (hit && hit.expires > now) {
      c.set('user', hit.user);
      return next();
    }

    const user = authenticate(db, header);
    if (!user) {
      return c.json({ error: 'ログインが必要です' }, 401, { 'WWW-Authenticate': REALM });
    }
    cache.set(header, { user, expires: now + CACHE_MS });
    c.set('user', user);
    return next();
  };
}

function authenticate(db: DB, header: string): User | null {
  const m = /^Basic\s+(.+)$/i.exec(header);
  if (!m) return null;
  const decoded = Buffer.from(m[1]!, 'base64').toString('utf8');
  const sep = decoded.indexOf(':');
  if (sep < 0) return null;
  const loginId = decoded.slice(0, sep);
  const password = decoded.slice(sep + 1);
  const row = get<UserRow>(db, 'SELECT * FROM users WHERE login_id = ? AND active = 1', loginId);
  if (!row || !verifyPassword(password, row.password_hash)) return null;
  return toUser(row);
}
