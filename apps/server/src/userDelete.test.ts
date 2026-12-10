import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run } from './db.ts';

let app: ReturnType<typeof createApp>;

async function call(method: string, path: string, body?: unknown, login = 'admin:adminpass') {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { Authorization: 'Basic ' + Buffer.from(login).toString('base64'), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const addUser = async (login_id: string) => (await call('POST', '/users', { login_id, name: login_id, password: 'password1' })).body;

beforeEach(() => {
  clearAuthCache();
  const db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
});

describe('ユーザーの削除', () => {
  it('記録のないユーザーを削除すると、すぐにログインできなくなる', async () => {
    const u = await addUser('taro');
    expect((await call('GET', '/me', undefined, 'taro:password1')).status).toBe(200);
    expect((await call('DELETE', `/users/${u.id}`)).status).toBe(204);
    expect((await call('GET', '/me', undefined, 'taro:password1')).status).toBe(401);
    expect((await call('DELETE', `/users/${u.id}`)).status).toBe(404);
  });

  it('担当・更新者・実績の記録があるユーザーは削除できない', async () => {
    const [assignee, editor, worker] = [await addUser('assignee'), await addUser('editor'), await addUser('worker')];
    const task = (await call('POST', '/tasks', { name: 'A', assignee_id: assignee.id })).body;
    await call('POST', '/projects', { name: 'PJ' }, 'editor:password1');
    const log = await call('PUT', '/worklogs', { task_id: task.id, work_date: '2026-12-07', hours: 1 }, 'worker:password1');
    expect(log.status).toBeLessThan(300);
    for (const u of [assignee, editor, worker]) {
      const r = await call('DELETE', `/users/${u.id}`);
      expect(r.status).toBe(400);
      expect(r.body.error).toContain('削除できません');
    }
    expect((await call('GET', '/users')).body).toHaveLength(4);
  });

  it('自分自身は削除できず、管理者以外は削除できない', async () => {
    const u = await addUser('taro');
    const me = (await call('GET', '/me')).body;
    expect((await call('DELETE', `/users/${me.id}`)).status).toBe(400);
    expect((await call('DELETE', `/users/${me.id}`, undefined, 'taro:password1')).status).toBe(403);
    expect((await call('GET', '/users')).body.map((x: { id: number }) => x.id)).toContain(u.id);
  });
});

describe('ユーザーの並び順', () => {
  it('有効な人をログイン ID の順に並べ、無効にした人は最後にまとめる', async () => {
    // 名前の順（あいうえお順）とは逆になるようにする
    await call('POST', '/users', { login_id: 'c-user', name: 'あ', password: 'password1' });
    const b = (await call('POST', '/users', { login_id: 'b-user', name: 'い', password: 'password1' })).body;
    await call('POST', '/users', { login_id: 'a-user', name: 'う', password: 'password1' });
    await call('PUT', `/users/${b.id}`, { active: false });
    expect((await call('GET', '/users')).body.map((x: { login_id: string }) => x.login_id)).toEqual(['a-user', 'admin', 'c-user', 'b-user']);
  });
});
