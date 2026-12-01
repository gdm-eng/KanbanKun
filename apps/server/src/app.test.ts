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

describe('認証', () => {
  it('認証なしは401とWWW-Authenticate', async () => {
    const res = await app.request('/api/me');
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toMatch(/^Basic/);
  });
  it('パスワード違いは401', async () => {
    expect((await call('GET', '/api/me', undefined, auth('alice', 'wrong'))).status).toBe(401);
  });
  it('正しいIDで自分の情報が返る', async () => {
    const r = await call('GET', '/api/me', undefined, ALICE);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ login_id: 'alice', is_admin: false });
  });
  it('無効化したユーザーはログインできない', async () => {
    const users = (await call('GET', '/api/users')).body;
    const alice = users.find((u: { login_id: string }) => u.login_id === 'alice');
    expect((await call('PUT', `/api/users/${alice.id}`, { active: false })).status).toBe(200);
    expect((await call('GET', '/api/me', undefined, ALICE)).status).toBe(401);
  });
});

describe('権限', () => {
  it('一般ユーザーはユーザー作成・業務区分作成ができない', async () => {
    expect((await call('POST', '/api/users', { login_id: 'bob', name: 'ボブ', password: 'bobpass12' }, ALICE)).status).toBe(403);
    expect((await call('POST', '/api/categories', { name: '設計' }, ALICE)).status).toBe(403);
  });
  it('一般ユーザーも自分のパスワードは変更できる', async () => {
    const me = (await call('GET', '/api/me', undefined, ALICE)).body;
    expect((await call('PUT', `/api/users/${me.id}`, { password: 'newpass123' }, ALICE)).status).toBe(200);
    expect((await call('GET', '/api/me', undefined, auth('alice', 'newpass123'))).status).toBe(200);
  });
});

describe('プロジェクト・タスク', () => {
  async function setup() {
    const p = (await call('POST', '/api/projects', { name: 'PJ-A', start_date: '2026-12-01', end_date: '2026-12-31' })).body;
    const m = (await call('POST', `/api/projects/${p.id}/milestones`, { name: '設計' })).body;
    return { p, m };
  }

  it('作成した内容が詳細と進捗率に反映される', async () => {
    const { p, m } = await setup();
    await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'A', estimate_h: 30, progress: 100 });
    await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'B', estimate_h: 10 });
    await call('POST', `/api/milestones/${m.id}/tasks`, { name: '納入待ち', kind: 'wait', estimate_h: 99 });
    const d = (await call('GET', `/api/projects/${p.id}`)).body;
    expect(d.progress).toBe(75);
    expect(d.milestones[0].tasks).toHaveLength(3);
    expect(d.milestones[0].tasks[2].estimate_h).toBeNull(); // 待ちタスクは工数を持たない
    const list = (await call('GET', '/api/projects')).body;
    expect(list[0]).toMatchObject({ progress: 75, task_count: 2, estimate_h: 40 });
  });

  it('更新者が記録され、完了にすると進捗100%になる', async () => {
    const { m } = await setup();
    const t = (await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'A' })).body;
    const u = (await call('PUT', `/api/tasks/${t.id}`, { status: 'done', version: t.version }, ALICE)).body;
    expect(u).toMatchObject({ status: 'done', progress: 100, version: 2, updated_by_name: 'アリス' });
    expect(u.name).toBe('A'); // 送っていない項目は変わらない
  });

  it('古いversionで更新すると409', async () => {
    const { m } = await setup();
    const t = (await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'A' })).body;
    expect((await call('PUT', `/api/tasks/${t.id}`, { name: 'A1', version: 1 })).status).toBe(200);
    const r = await call('PUT', `/api/tasks/${t.id}`, { name: 'A2', version: 1 }, ALICE);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('conflict');
  });

  it('プロジェクト更新で送っていない項目がデフォルトに戻らない', async () => {
    const p = (await call('POST', '/api/projects', { name: 'PJ', description: '説明', status: 'on_hold' })).body;
    const u = (await call('PUT', `/api/projects/${p.id}`, { name: 'PJ2', version: p.version })).body;
    expect(u).toMatchObject({ name: 'PJ2', description: '説明', status: 'on_hold' });
  });

  it('タスク一覧を担当者・状態・業務区分で絞り込める', async () => {
    const { m } = await setup();
    const cat = (await call('POST', '/api/categories', { name: '開発' })).body;
    const me = (await call('GET', '/api/me', undefined, ALICE)).body;
    await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'A', assignee_id: me.id, category_id: cat.id, status: 'doing' });
    await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'B' });
    expect((await call('GET', `/api/tasks?assignee_id=${me.id}`)).body.map((t: { name: string }) => t.name)).toEqual(['A']);
    expect((await call('GET', '/api/tasks?assignee_id=none')).body.map((t: { name: string }) => t.name)).toEqual(['B']);
    expect((await call('GET', `/api/tasks?category_id=${cat.id}`)).body[0].category_name).toBe('開発');
    expect((await call('GET', '/api/tasks?status=todo,hold')).body).toHaveLength(1);
  });

  it('開始日が期限より後なら400', async () => {
    const { m } = await setup();
    const r = await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'A', start_date: '2026-12-10', due_date: '2026-12-01' });
    expect(r.status).toBe(400);
  });
});

describe('実績工数', () => {
  it('日ごとに登録・上書き・削除でき、タスクの実績に合計される', async () => {
    const p = (await call('POST', '/api/projects', { name: 'PJ' })).body;
    const m = (await call('POST', `/api/projects/${p.id}/milestones`, { name: 'M' })).body;
    const t = (await call('POST', `/api/milestones/${m.id}/tasks`, { name: 'A' })).body;
    await call('PUT', '/api/worklogs', { task_id: t.id, work_date: '2026-12-01', hours: 2 }, ALICE);
    await call('PUT', '/api/worklogs', { task_id: t.id, work_date: '2026-12-01', hours: 3 }, ALICE); // 上書き
    await call('PUT', '/api/worklogs', { task_id: t.id, work_date: '2026-12-02', hours: 1.5 });
    let d = (await call('GET', `/api/projects/${p.id}`)).body;
    expect(d.milestones[0].tasks[0].actual_h).toBe(4.5);
    const mine = (await call('GET', '/api/worklogs?user_id=me&from=2026-12-01&to=2026-12-07', undefined, ALICE)).body;
    expect(mine).toHaveLength(1);
    await call('PUT', '/api/worklogs', { task_id: t.id, work_date: '2026-12-01', hours: 0 }, ALICE); // 削除
    d = (await call('GET', `/api/projects/${p.id}`)).body;
    expect(d.milestones[0].tasks[0].actual_h).toBe(1.5);
  });
});

describe('タスク雛形', () => {
  it('作成・一覧・更新・削除', async () => {
    const tpl = (
      await call('POST', '/api/templates/tasks', { name: '見積', task: { name: '見積書作成', estimate_h: 4 } }, ALICE)
    ).body;
    expect(tpl.task).toMatchObject({ name: '見積書作成', estimate_h: 4, kind: 'work' });
    const u = (await call('PUT', `/api/templates/tasks/${tpl.id}`, { name: '納入待ち', task: { name: '納入待ち', kind: 'wait', estimate_h: 3 } })).body;
    expect(u.task).toMatchObject({ kind: 'wait', estimate_h: null });
    expect((await call('GET', '/api/templates/tasks')).body).toHaveLength(1);
    expect((await call('DELETE', `/api/templates/tasks/${tpl.id}`)).status).toBe(204);
  });
});
