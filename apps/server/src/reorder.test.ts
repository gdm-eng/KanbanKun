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

/** マイルストーン M1（タスク A・B・C）と M2（タスク D）を持つプロジェクト */
async function project() {
  const p = (await call('POST', '/projects', { name: 'PJ' })).body;
  const m1 = (await call('POST', `/projects/${p.id}/milestones`, { name: 'M1' })).body;
  const m2 = (await call('POST', `/projects/${p.id}/milestones`, { name: 'M2' })).body;
  const task = async (m: { id: number }, name: string) => (await call('POST', `/milestones/${m.id}/tasks`, { name })).body;
  return { p, m1, m2, a: await task(m1, 'A'), b: await task(m1, 'B'), c: await task(m1, 'C'), d: await task(m2, 'D') };
}
/** 'M1:ABC M2:D' の形 */
async function layout(projectId: number) {
  const { milestones } = (await call('GET', `/projects/${projectId}`)).body;
  return milestones.map((m: { name: string; tasks: { name: string }[] }) => `${m.name}:${m.tasks.map((t) => t.name).join('')}`).join(' ');
}

beforeEach(() => {
  clearAuthCache();
  const db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
});

describe('タスクの並べ替え', () => {
  it('同じマイルストーンの中で動かす。version は進めない', async () => {
    const { p, m1, a, b, c } = await project();
    const move = (t: { id: number; version: number }, prev_id: number | null) =>
      call('POST', `/tasks/${t.id}/move`, { milestone_id: m1.id, prev_id, version: t.version });
    const r = await move(c, null);
    expect(r.status).toBe(200);
    expect(r.body.version).toBe(c.version);
    expect(await layout(p.id)).toBe('M1:CAB M2:D');
    await move(a, b.id);
    expect(await layout(p.id)).toBe('M1:CBA M2:D');
  });

  it('別のマイルストーンへ移す。内容の変更なので version を照合して進める', async () => {
    const { p, m2, a, d } = await project();
    const body = { milestone_id: m2.id, prev_id: d.id, version: a.version };
    expect((await call('POST', `/tasks/${a.id}/move`, { ...body, version: 99 })).status).toBe(409);
    expect(await layout(p.id)).toBe('M1:ABC M2:D');
    expect((await call('POST', `/tasks/${a.id}/move`, body)).body.version).toBe(a.version + 1);
    expect(await layout(p.id)).toBe('M1:BC M2:DA');
  });

  it('直前のタスクが移動・削除されていたら衝突、別のプロジェクトへは移せない', async () => {
    const x = await project();
    const y = await project();
    const post = async (body: object) => (await call('POST', `/tasks/${x.a.id}/move`, { version: x.a.version, ...body })).status;
    expect(await post({ milestone_id: x.m1.id, prev_id: x.d.id })).toBe(409);
    expect(await post({ milestone_id: x.m1.id, prev_id: x.a.id })).toBe(409);
    expect(await post({ milestone_id: y.m1.id, prev_id: null })).toBe(400);
    expect(await post({ milestone_id: 9999, prev_id: null })).toBe(404);
    expect(await layout(x.p.id)).toBe('M1:ABC M2:D');
  });
});

describe('マイルストーンの並べ替え', () => {
  it('並びを変える。過不足があれば（他の人が追加・削除していたら）衝突にする', async () => {
    const { p, m1, m2 } = await project();
    const put = async (ids: number[]) => (await call('PUT', `/projects/${p.id}/milestone-order`, { ids })).status;
    expect(await put([m2.id, m1.id])).toBe(204);
    expect(await layout(p.id)).toBe('M2:D M1:ABC');
    expect(await put([m1.id])).toBe(409);
    expect(await put([m1.id, m1.id])).toBe(409);
    expect(await put([m1.id, m2.id, 9999])).toBe(409);
    expect(await layout(p.id)).toBe('M2:D M1:ABC');
  });
});
