import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run } from './db.ts';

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

beforeEach(() => {
  clearAuthCache();
  const db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
});

describe('タスクのコピー', () => {
  it('同じマイルストーンの元の直後に置き、依存関係も写す。ほかのタスクの version は進めない', async () => {
    const p = (await call('POST', '/projects', { name: 'PJ' })).body;
    const m = (await call('POST', `/projects/${p.id}/milestones`, { name: 'M1' })).body;
    const task = async (name: string) => (await call('POST', `/milestones/${m.id}/tasks`, { name })).body;
    const a = await task('A');
    const b = await task('B');
    const c = await task('C');
    await call('POST', '/dependencies', { predecessor_id: a.id, successor_id: b.id });
    await call('POST', '/dependencies', { predecessor_id: b.id, successor_id: c.id });

    const r = await call('POST', `/tasks/${b.id}/copy`, { name: 'B2', estimate_h: 4, start_date: '2026-12-14', due_date: '2026-12-15' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: 'B2', milestone_id: m.id, status: 'todo', estimate_h: 4, actual_h: 0 });

    const detail = (await call('GET', `/projects/${p.id}`)).body;
    const ts = detail.milestones[0].tasks as { name: string; version: number }[];
    expect(ts.map((t) => t.name)).toEqual(['A', 'B', 'B2', 'C']);
    expect(ts.find((t) => t.name === 'C')!.version).toBe(c.version);

    const deps = (await call('GET', `/tasks/${r.body.id}/dependencies`)).body;
    expect(deps.predecessors.map((t: { id: number }) => t.id)).toEqual([a.id]);
    expect(deps.successors.map((t: { id: number }) => t.id)).toEqual([c.id]);
  });

  it('copy_dependencies=false なら依存関係を写さない', async () => {
    const p = (await call('POST', '/projects', { name: 'PJ' })).body;
    const m = (await call('POST', `/projects/${p.id}/milestones`, { name: 'M1' })).body;
    const a = (await call('POST', `/milestones/${m.id}/tasks`, { name: 'A' })).body;
    const b = (await call('POST', `/milestones/${m.id}/tasks`, { name: 'B' })).body;
    await call('POST', '/dependencies', { predecessor_id: a.id, successor_id: b.id });
    const r = await call('POST', `/tasks/${b.id}/copy`, { name: 'B2', copy_dependencies: false });
    const deps = (await call('GET', `/tasks/${r.body.id}/dependencies`)).body;
    expect(deps.predecessors).toEqual([]);
  });

  it('プロジェクトなしのタスクは、プロジェクトなしのままコピーする', async () => {
    const t = (await call('POST', '/tasks', { name: 'X' })).body;
    const r = await call('POST', `/tasks/${t.id}/copy`, { name: 'X' });
    expect(r.status).toBe(201);
    expect(r.body.milestone_id).toBeNull();
    expect(r.body.id).not.toBe(t.id);
  });

  it('元のタスクがなければ 404', async () => {
    expect((await call('POST', '/tasks/999/copy', { name: 'X' })).status).toBe(404);
  });
});
