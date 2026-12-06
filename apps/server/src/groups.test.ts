import { beforeEach, describe, expect, it } from 'vitest';
import { todayString } from '@kanbankun/shared';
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

describe('ダッシュボードのグループ別', () => {
  it('group_id で絞り込み、groups に全グループの状況を返す', async () => {
    const g = (await call('POST', '/api/groups', { name: '開発課', color: '#2563eb' })).body;
    const users = (await call('GET', '/api/users')).body as { id: number; login_id: string }[];
    const alice = users.find((u) => u.login_id === 'alice')!;
    const admin = users.find((u) => u.login_id === 'admin')!;
    await call('PUT', `/api/users/${alice.id}`, { group_id: g.id });
    const p = (await call('POST', '/api/projects', { name: 'P' })).body;
    const m = (await call('POST', `/api/projects/${p.id}/milestones`, { name: 'M' })).body;
    const a1 = (await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'A1', assignee_id: alice.id, estimate_h: 5, due_date: '2000-01-01' })).body;
    await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'B1', assignee_id: admin.id, estimate_h: 3 });
    await call('POST', '/api/tasks', { name: 'U1', estimate_h: 2 });
    await call('PUT', '/api/worklogs', { task_id: a1.id, work_date: todayString(), hours: 1.5 }, ALICE);

    const all = (await call('GET', '/api/dashboard')).body;
    expect(all.project_ids).toBeNull();
    expect(all.overdue_tasks).toHaveLength(1);
    const byKey = Object.fromEntries(all.groups.map((x: { key: string }) => [x.key, x]));
    expect(byKey[`g${g.id}`]).toMatchObject({ name: '開発課', member_count: 1, open_count: 1, overdue_count: 1, open_estimate_h: 5 });
    expect(byKey.none).toMatchObject({ member_count: 1, open_count: 1, open_estimate_h: 3 });
    expect(byKey[`g${g.id}`].week_actual_h).toBe(1.5);
    expect(byKey.unassigned).toMatchObject({ member_count: 0, open_count: 1, open_estimate_h: 2 });

    const dev = (await call('GET', `/api/dashboard?group_id=${g.id}`)).body;
    expect(dev.project_ids).toEqual([p.id]);
    expect(dev.overdue_tasks.map((t: { name: string }) => t.name)).toEqual(['A1']);
    expect(dev.categories[0]).toMatchObject({ task_count: 1, estimate_h: 5 });
    expect(dev.week_actual_h).toBe(1.5);
    // 絞り込んでも groups は全グループ分
    expect(dev.groups).toHaveLength(3);

    const none = (await call('GET', '/api/dashboard?group_id=none')).body;
    expect(none.overdue_tasks).toHaveLength(0);
    expect(none.categories[0]).toMatchObject({ task_count: 2, estimate_h: 5 });
    expect(none.week_actual_h).toBe(0);
  });
});
