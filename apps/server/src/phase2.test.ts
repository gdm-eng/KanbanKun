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

async function project(name = 'PJ') {
  const p = (await call('POST', '/api/projects', { name, start_date: '2026-12-07' })).body;
  const m = (await call('POST', `/api/projects/${p.id}/milestones`, { name: 'M1', due_date: '2026-12-18' })).body;
  const task = async (n: string, start: string, due: string, extra = {}) =>
    (await call('POST', `/api/milestones/${m.id}/tasks`, { name: n, start_date: start, due_date: due, ...extra })).body;
  return { p, m, task };
}

describe('休日カレンダー', () => {
  it('管理者が登録・削除でき、一般ユーザーは参照のみ', async () => {
    expect((await call('PUT', '/api/calendar/2026-12-29', { type: 'holiday', name: '年末' })).status).toBe(200);
    expect((await call('PUT', '/api/calendar/2026-12-05', { type: 'workday', name: '出勤日' })).status).toBe(200);
    expect((await call('PUT', '/api/calendar/2026-12-30', { type: 'holiday' }, ALICE)).status).toBe(403);
    const list = (await call('GET', '/api/calendar?from=2026-12-01&to=2026-12-31', undefined, ALICE)).body;
    expect(list.map((x: { date: string }) => x.date)).toEqual(['2026-12-05', '2026-12-29']);
    await call('DELETE', '/api/calendar/2026-12-29');
    expect((await call('GET', '/api/calendar')).body).toHaveLength(1);
  });
});

describe('依存関係', () => {
  it('追加すると詳細に含まれ、循環は拒否される', async () => {
    const { p, task } = await project();
    const a = await task('A', '2026-12-07', '2026-12-08');
    const b = await task('B', '2026-12-09', '2026-12-10');
    const c = await task('C', '2026-12-11', '2026-12-11');
    expect((await call('POST', '/api/dependencies', { predecessor_id: a.id, successor_id: b.id })).status).toBe(201);
    expect((await call('POST', '/api/dependencies', { predecessor_id: b.id, successor_id: c.id })).status).toBe(201);
    const cyc = await call('POST', '/api/dependencies', { predecessor_id: c.id, successor_id: a.id });
    expect(cyc.status).toBe(400);
    expect(cyc.body.error).toMatch(/循環/);
    const d = (await call('GET', `/api/projects/${p.id}`)).body;
    expect(d.dependencies).toHaveLength(2);
    const info = (await call('GET', `/api/tasks/${b.id}/dependencies`)).body;
    expect(info.predecessors.map((x: { name: string }) => x.name)).toEqual(['A']);
    expect(info.successors.map((x: { name: string }) => x.name)).toEqual(['C']);
    expect(info.candidates).toHaveLength(2);
    await call('DELETE', '/api/dependencies', { predecessor_id: a.id, successor_id: b.id });
    expect((await call('GET', `/api/projects/${p.id}`)).body.dependencies).toHaveLength(1);
  });

  it('別プロジェクトのタスクとはつなげない', async () => {
    const x = await project('X');
    const y = await project('Y');
    const a = await x.task('A', '2026-12-07', '2026-12-08');
    const b = await y.task('B', '2026-12-07', '2026-12-08');
    expect((await call('POST', '/api/dependencies', { predecessor_id: a.id, successor_id: b.id })).status).toBe(400);
  });

  it('ガント用APIは完了以外のプロジェクトを返す', async () => {
    await project('進行中');
    const closed = (await call('POST', '/api/projects', { name: '完了', status: 'closed' })).body;
    const g = (await call('GET', '/api/gantt')).body;
    expect(g.map((p: { name: string }) => p.name)).toEqual(['進行中']);
    expect((await call('GET', '/api/gantt?include_closed=1')).body.some((p: { id: number }) => p.id === closed.id)).toBe(true);
  });
});

describe('プロジェクトテンプレート', () => {
  it('既存プロジェクトから保存し、別の開始日でプロジェクトを作ると日程・依存が再現される', async () => {
    const { p, task } = await project();
    const cat = (await call('POST', '/api/categories', { name: '設計' })).body;
    // 12/7(月) 開始。A: 12/7-12/8、待ち: 12/9-12/15（土日をまたぐ）
    const a = await task('A', '2026-12-07', '2026-12-08', { estimate_h: 8, category_id: cat.id });
    const w = await task('納入待ち', '2026-12-09', '2026-12-15', { kind: 'wait' });
    await call('POST', '/api/dependencies', { predecessor_id: a.id, successor_id: w.id });

    const tpl = (await call('POST', `/api/projects/${p.id}/save-as-template`, { name: '標準' })).body;
    expect(tpl.milestones[0]).toMatchObject({ name: 'M1', offset_days: 9 }); // 12/18 は開始から9稼働日後
    expect(tpl.tasks.map((t: { offset_days: number; duration_days: number }) => [t.offset_days, t.duration_days])).toEqual([
      [0, 2],
      [2, 5],
    ]);
    expect(tpl.dependencies).toHaveLength(1);

    // 年末に休日を入れて、12/28(月) 開始で作る
    await call('PUT', '/api/calendar/2026-12-30', { type: 'holiday' });
    await call('PUT', '/api/calendar/2026-12-31', { type: 'holiday' });
    const np = (await call('POST', `/api/templates/${tpl.id}/instantiate`, { name: '新PJ', start_date: '2026-12-28' }, ALICE)).body;
    const d = (await call('GET', `/api/projects/${np.id}`)).body;
    const ts = d.milestones[0].tasks;
    expect(ts[0]).toMatchObject({ name: 'A', start_date: '2026-12-28', due_date: '2026-12-29', estimate_h: 8, category_id: cat.id });
    expect(ts[1]).toMatchObject({ name: '納入待ち', kind: 'wait', start_date: '2027-01-01', due_date: '2027-01-07' });
    expect(d.dependencies).toHaveLength(1);
    expect(d).toMatchObject({ start_date: '2026-12-28', end_date: d.milestones[0].due_date, updated_by_name: 'アリス' });
  });

  it('マイルストーン未指定のタスクがあるとエラー', async () => {
    const r = await call('POST', '/api/templates', {
      kind: 'project',
      name: 'x',
      milestones: [{ key: 'm', name: 'M' }],
      tasks: [{ key: 't', name: 'T' }],
    });
    expect(r.status).toBe(400);
  });
});

describe('タスクセット', () => {
  it('作成・編集し、マイルストーンに基準日を指定して追加できる', async () => {
    const created = (
      await call('POST', '/api/templates', {
        kind: 'task_set',
        name: '発注〜納入',
        tasks: [
          { key: 'a', name: '発注', estimate_h: 2, duration_days: 1 },
          { key: 'b', name: '納入待ち', kind: 'wait', offset_days: 1, duration_days: 10 },
        ],
        dependencies: [{ from: 'a', to: 'b' }],
      })
    ).body;
    expect(created.tasks).toHaveLength(2);
    // 編集: key は保存済みのものを使い回せる
    const edited = (await call('PUT', `/api/templates/${created.id}`, { ...created, name: '発注セット' })).body;
    expect(edited).toMatchObject({ name: '発注セット' });
    expect(edited.dependencies).toHaveLength(1);
    const list = (await call('GET', '/api/templates?kind=task_set')).body;
    expect(list[0]).toMatchObject({ task_count: 2, span_days: 11 });

    const { p, m } = await project();
    expect((await call('POST', `/api/templates/${created.id}/apply`, { milestone_id: m.id, base_date: '2026-12-11' })).status).toBe(201);
    const d = (await call('GET', `/api/projects/${p.id}`)).body;
    expect(d.milestones[0].tasks.map((t: { name: string; start_date: string; due_date: string }) => [t.name, t.start_date, t.due_date])).toEqual([
      ['発注', '2026-12-11', '2026-12-11'],
      ['納入待ち', '2026-12-14', '2026-12-25'],
    ]);
    expect(d.dependencies).toHaveLength(1);
  });

  it('タスクセットはプロジェクト作成に使えない', async () => {
    const t = (await call('POST', '/api/templates', { kind: 'task_set', name: 's', tasks: [{ key: 'a', name: 'A' }] })).body;
    expect((await call('POST', `/api/templates/${t.id}/instantiate`, { name: 'x', start_date: '2026-12-01' })).status).toBe(400);
  });

  it('既存のタスク雛形APIと共存する', async () => {
    await call('POST', '/api/templates/tasks', { name: '単体', task: { name: '単体' } });
    await call('POST', '/api/templates', { kind: 'task_set', name: 's', tasks: [{ key: 'a', name: 'A' }] });
    expect((await call('GET', '/api/templates/tasks')).body).toHaveLength(1);
    expect((await call('GET', '/api/templates')).body).toHaveLength(1);
  });
});

describe('カンバンの並び替え', () => {
  const order = async (status: string) =>
    ((await call('GET', '/api/tasks')).body as { id: number; status: string; kanban_rank: number }[])
      .filter((t) => t.status === status)
      .sort((x, y) => x.kanban_rank - y.kanban_rank)
      .map((t) => t.id);

  it('新しいタスクは下に追加され、列内の任意の位置へ動かせる', async () => {
    const { task } = await project();
    const a = await task('A', '2026-12-07', '2026-12-08');
    const b = await task('B', '2026-12-07', '2026-12-08');
    const c = await task('C', '2026-12-07', '2026-12-08');
    expect(await order('todo')).toEqual([a.id, b.id, c.id]);

    // C を A と B の間へ
    const r = await call('POST', `/api/tasks/${c.id}/kanban-move`, { status: 'todo', prev_id: a.id, next_id: b.id, version: c.version });
    expect(r.status).toBe(200);
    expect(r.body.version).toBe(c.version); // 並び替えだけでは version は進まない
    expect(await order('todo')).toEqual([a.id, c.id, b.id]);

    // B を先頭へ
    await call('POST', `/api/tasks/${b.id}/kanban-move`, { status: 'todo', prev_id: null, next_id: a.id, version: b.version });
    expect(await order('todo')).toEqual([b.id, a.id, c.id]);
  });

  it('別の列へ動かすと状態が変わり、古い version なら衝突', async () => {
    const { task } = await project();
    const a = await task('A', '2026-12-07', '2026-12-08');
    const b = await task('B', '2026-12-07', '2026-12-08', { status: 'done' });
    const r = await call('POST', `/api/tasks/${a.id}/kanban-move`, { status: 'done', prev_id: null, next_id: b.id, version: a.version });
    expect(r.body.status).toBe('done');
    expect(r.body.progress).toBe(100);
    expect(await order('done')).toEqual([a.id, b.id]);
    const stale = await call('POST', `/api/tasks/${a.id}/kanban-move`, { status: 'todo', prev_id: null, next_id: null, version: a.version });
    expect(stale.status).toBe(409);
  });

  it('何度も同じ隙間に入れても並び順が壊れない', async () => {
    const { task } = await project();
    const a = await task('A', '2026-12-07', '2026-12-08');
    const b = await task('B', '2026-12-07', '2026-12-08');
    let prev = a;
    for (let i = 0; i < 40; i++) {
      const x = await task(`X${i}`, '2026-12-07', '2026-12-08');
      await call('POST', `/api/tasks/${x.id}/kanban-move`, { status: 'todo', prev_id: prev.id, next_id: b.id, version: x.version });
      prev = x;
    }
    const ids = await order('todo');
    expect(ids[0]).toBe(a.id);
    expect(ids.at(-1)).toBe(b.id);
    expect(ids[ids.length - 2]).toBe(prev.id);
  });
});
