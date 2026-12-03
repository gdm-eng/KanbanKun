import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run, type DB } from './db.ts';

let db: DB;
let app: ReturnType<typeof createApp>;

const auth = (id: string, pw: string) => 'Basic ' + Buffer.from(`${id}:${pw}`).toString('base64');
const ADMIN = auth('admin', 'adminpass');
const ALICE = auth('alice', 'alicepass');

async function call(method: string, path: string, body?: unknown, who = ADMIN) {
  const res = await app.request(path, {
    method,
    headers: { Authorization: who, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeEach(() => {
  clearAuthCache();
  db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  run(db, 'INSERT INTO users (login_id, name, password_hash) VALUES (?, ?, ?)', 'alice', 'アリス', hashPassword('alicepass'));
  app = createApp(db);
});

describe('グループ', () => {
  it('管理者だけが作成・変更でき、全員が参照できる', async () => {
    expect((await call('POST', '/api/groups', { name: '開発課' }, ALICE)).status).toBe(403);
    const g = await call('POST', '/api/groups', { name: '開発課', color: '#2563eb' });
    expect(g.status).toBe(201);
    expect(g.body).toMatchObject({ name: '開発課', color: '#2563eb', active: true });

    expect((await call('PUT', `/api/groups/${g.body.id}`, { name: '開発部' }, ALICE)).status).toBe(403);
    const upd = await call('PUT', `/api/groups/${g.body.id}`, { active: false });
    // 送っていない項目は変わらない
    expect(upd.body).toMatchObject({ name: '開発課', color: '#2563eb', active: false });

    const list = await call('GET', '/api/groups', undefined, ALICE);
    expect(list.body).toHaveLength(1);
  });

  it('ユーザーにグループを割り当てられる。本人は自分のグループを変えられない', async () => {
    const g = (await call('POST', '/api/groups', { name: '営業課' })).body;
    const users = (await call('GET', '/api/users')).body as { id: number; login_id: string; group_id: number | null }[];
    const alice = users.find((u) => u.login_id === 'alice')!;
    expect(alice.group_id).toBeNull();

    expect((await call('PUT', `/api/users/${alice.id}`, { group_id: g.id }, ALICE)).status).toBe(403);
    expect((await call('PUT', `/api/users/${alice.id}`, { group_id: 999 })).status).toBe(400);
    const r = await call('PUT', `/api/users/${alice.id}`, { group_id: g.id });
    expect(r.body.group_id).toBe(g.id);
    // 名前だけ変えてもグループは残る
    expect((await call('PUT', `/api/users/${alice.id}`, { name: 'アリス2' }, ALICE)).body.group_id).toBe(g.id);

    const created = await call('POST', '/api/users', { login_id: 'bob', name: 'ボブ', password: 'bobpass12', group_id: g.id });
    expect(created.body.group_id).toBe(g.id);
    expect((await call('GET', '/api/me', undefined, ALICE)).body.group_id).toBe(g.id);
  });

  it('タスク一覧を担当者のグループで絞り込める', async () => {
    const g = (await call('POST', '/api/groups', { name: '設計課' })).body;
    const users = (await call('GET', '/api/users')).body as { id: number; login_id: string }[];
    const alice = users.find((u) => u.login_id === 'alice')!;
    const admin = users.find((u) => u.login_id === 'admin')!;
    await call('PUT', `/api/users/${alice.id}`, { group_id: g.id });
    await call('POST', '/api/tasks', { name: 'A', assignee_id: alice.id });
    await call('POST', '/api/tasks', { name: 'B', assignee_id: admin.id });
    await call('POST', '/api/tasks', { name: 'C' });

    const inGroup = (await call('GET', `/api/tasks?group_id=${g.id}`)).body;
    expect(inGroup.map((t: { name: string }) => t.name)).toEqual(['A']);
    expect(inGroup[0].assignee_group_id).toBe(g.id);
    const none = (await call('GET', '/api/tasks?group_id=none')).body;
    expect(none.map((t: { name: string }) => t.name).sort()).toEqual(['B', 'C']);
  });
});

describe('カンバンで担当者のレーンをまたぐ移動', () => {
  it('assignee_id を送ると担当者も変わり、送らなければ変わらない', async () => {
    const users = (await call('GET', '/api/users')).body as { id: number; login_id: string }[];
    const alice = users.find((u) => u.login_id === 'alice')!;
    const t = (await call('POST', '/api/tasks', { name: 'X' })).body;

    const moved = await call('POST', `/api/tasks/${t.id}/kanban-move`, { status: 'doing', prev_id: null, next_id: null, version: t.version, assignee_id: alice.id });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ status: 'doing', assignee_id: alice.id, version: t.version + 1 });

    const again = await call('POST', `/api/tasks/${t.id}/kanban-move`, { status: 'done', prev_id: null, next_id: null, version: moved.body.version });
    expect(again.body).toMatchObject({ status: 'done', assignee_id: alice.id });

    const unassign = await call('POST', `/api/tasks/${t.id}/kanban-move`, { status: 'done', prev_id: null, next_id: null, version: again.body.version, assignee_id: null });
    expect(unassign.body.assignee_id).toBeNull();

    expect((await call('POST', `/api/tasks/${t.id}/kanban-move`, { status: 'done', prev_id: null, next_id: null, version: unassign.body.version, assignee_id: 999 })).status).toBe(400);
  });
});
