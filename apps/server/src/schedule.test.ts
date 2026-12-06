import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run, type DB } from './db.ts';

let db: DB;
let app: ReturnType<typeof createApp>;
const ADMIN = 'Basic ' + Buffer.from('admin:adminpass').toString('base64');

async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { Authorization: ADMIN, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function project(name = 'PJ') {
  const p = (await call('POST', '/projects', { name })).body;
  const m = (await call('POST', `/projects/${p.id}/milestones`, { name: 'M1', due_date: '2026-12-18' })).body;
  const task = async (n: string) =>
    (await call('POST', `/milestones/${m.id}/tasks`, { name: n, start_date: '2026-12-07', due_date: '2026-12-08' })).body;
  return { p, m, a: await task('A'), b: await task('B') };
}
const moved = (t: { id: number; version: number }) => ({ id: t.id, version: t.version, start_date: '2026-12-08', due_date: '2026-12-09' });
const firstMilestone = async (projectId: number) => (await call('GET', `/projects/${projectId}`)).body.milestones[0];

beforeEach(() => {
  clearAuthCache();
  db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
});

describe('日程の一括変更', () => {
  it('まとめて変わり、返ってきた version で元に戻せる', async () => {
    const { p, m, a, b } = await project();
    const r = await call('POST', `/projects/${p.id}/reschedule`, {
      tasks: [moved(a), moved(b)],
      milestones: [{ id: m.id, version: m.version, due_date: '2026-12-21' }],
    });
    expect(r.status).toBe(200);
    let d = await firstMilestone(p.id);
    expect(d.due_date).toBe('2026-12-21');
    expect(d.version).toBe(r.body.milestones[0].version);
    expect(d.tasks.map((t: { due_date: string }) => t.due_date)).toEqual(['2026-12-09', '2026-12-09']);

    const back = r.body.tasks.map((t: object) => ({ ...t, start_date: '2026-12-07', due_date: '2026-12-08' }));
    expect((await call('POST', `/projects/${p.id}/reschedule`, { tasks: back, milestones: [] })).status).toBe(200);
    d = await firstMilestone(p.id);
    expect(d.tasks[1].start_date).toBe('2026-12-07');
  });

  it('1件でも衝突したら全部もとのまま', async () => {
    const { p, a, b } = await project();
    await call('PUT', `/tasks/${b.id}`, { name: 'B2', version: b.version });
    expect((await call('POST', `/projects/${p.id}/reschedule`, { tasks: [moved(a), moved(b)], milestones: [] })).status).toBe(409);
    expect((await firstMilestone(p.id)).tasks[0]).toMatchObject({ start_date: '2026-12-07', version: a.version });
  });

  it('別のプロジェクトのもの・開始日が期限より後のものは拒否する', async () => {
    const x = await project('X');
    const y = await project('Y');
    const loose = (await call('POST', '/tasks', { name: 'プロジェクトなし' })).body;
    const post = async (tasks: unknown[], milestones: unknown[] = []) =>
      (await call('POST', `/projects/${x.p.id}/reschedule`, { tasks, milestones })).status;
    expect(await post([moved(x.a), moved(y.a)])).toBe(400);
    expect(await post([moved(loose)])).toBe(400);
    expect(await post([], [{ id: y.m.id, version: y.m.version, due_date: null }])).toBe(400);
    expect(await post([{ ...moved(x.a), start_date: '2026-12-31' }])).toBe(400);
    expect(await post([{ ...moved(x.a), id: 9999 }])).toBe(404);
    expect((await firstMilestone(x.p.id)).tasks[0].version).toBe(x.a.version);
  });
});

describe('計画の保存', () => {
  it('保存した時点の日程が残り、タスクを消しても読める。削除もできる', async () => {
    const { p, m, a, b } = await project();
    const r = await call('POST', `/projects/${p.id}/baselines`, { name: '当初計画' });
    expect(r.status).toBe(201);
    await call('POST', `/projects/${p.id}/reschedule`, { tasks: [moved(a)], milestones: [] });
    await call('DELETE', `/tasks/${b.id}`);
    expect((await call('GET', `/projects/${p.id}/baselines`)).body).toMatchObject([{ name: '当初計画', created_by_name: '管理者' }]);
    const d = (await call('GET', `/baselines/${r.body.id}`)).body;
    expect(d.tasks).toEqual([{ task_id: a.id, start_date: '2026-12-07', due_date: '2026-12-08' }]);
    expect(d.milestones).toEqual([{ milestone_id: m.id, due_date: '2026-12-18' }]);
    expect((await call('DELETE', `/baselines/${r.body.id}`)).status).toBe(204);
    expect((await call('GET', `/baselines/${r.body.id}`)).status).toBe(404);
  });

  it('プロジェクトを消すと計画も消える', async () => {
    const { p } = await project();
    const b = (await call('POST', `/projects/${p.id}/baselines`, { name: 'x' })).body;
    expect((await call('DELETE', `/projects/${p.id}`)).status).toBe(204);
    expect((await call('GET', `/baselines/${b.id}`)).status).toBe(404);
  });
});
