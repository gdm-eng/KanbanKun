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

beforeEach(() => {
  clearAuthCache();
  const db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  run(db, 'INSERT INTO users (login_id, name, password_hash) VALUES (?, ?, ?)', 'taro', '太郎', hashPassword('taropass'));
  app = createApp(db);
});

describe('実績のメモ', () => {
  it('メモだけを書き換える。時間は変えず、時間のない日とほかの人の実績には書けない', async () => {
    const t = (await call('POST', '/tasks', { name: 'A' })).body;
    const note = { task_id: t.id, work_date: '2026-12-23', note: ' 電源まで ' };
    expect((await call('PUT', '/worklogs/note', note)).status).toBe(400);
    await call('PUT', '/worklogs', { task_id: t.id, work_date: '2026-12-23', hours: 3 });
    expect((await call('PUT', '/worklogs/note', note)).status).toBe(204);
    expect((await call('PUT', '/worklogs/note', note, 'taro:taropass')).status).toBe(400);
    // 時間だけを直しても、メモは残る
    await call('PUT', '/worklogs', { task_id: t.id, work_date: '2026-12-23', hours: 4 });
    expect((await call('GET', `/worklogs?task_id=${t.id}`)).body).toEqual([expect.objectContaining({ hours: 4, note: '電源まで' })]);
  });

  it('前回のメモは、自分が before より前に書いた最後のものをタスクごとに返す', async () => {
    const a = (await call('POST', '/tasks', { name: 'A' })).body;
    const b = (await call('POST', '/tasks', { name: 'B' })).body;
    const log = (task_id: number, work_date: string, note: string, login?: string) => call('PUT', '/worklogs', { task_id, work_date, hours: 1, note }, login);
    await log(a.id, '2026-12-22', '新しい');
    await log(a.id, '2026-12-18', '古い');
    await log(a.id, '2026-12-23', ''); // メモのない日は飛ばす
    await log(a.id, '2026-12-24', '今日');
    await log(a.id, '2026-12-23', '太郎のメモ', 'taro:taropass');
    await log(b.id, '2026-12-01', 'Bのメモ');
    expect((await call('GET', '/worklogs/last-notes?before=2026-12-24')).body).toEqual([
      { task_id: a.id, work_date: '2026-12-22', note: '新しい' },
      { task_id: b.id, work_date: '2026-12-01', note: 'Bのメモ' },
    ]);
  });

  it('タスク一覧は with_note=1 のとき、だれのものでも最後のメモを付ける', async () => {
    const a = (await call('POST', '/tasks', { name: 'A' })).body;
    await call('POST', '/tasks', { name: 'メモなし' });
    const log = (work_date: string, note: string, login?: string) => call('PUT', '/worklogs', { task_id: a.id, work_date, hours: 1, note }, login);
    await log('2026-12-23', '太郎のメモ', 'taro:taropass');
    await log('2026-12-22', '管理者のメモ');
    await log('2026-12-24', '');
    const rows = (await call('GET', '/tasks?with_note=1')).body;
    expect(rows).toHaveLength(2); // メモが何件あっても、タスクは1行
    expect(rows.find((t: { id: number }) => t.id === a.id)).toMatchObject({ last_note: '太郎のメモ', last_note_date: '2026-12-23', last_note_user_name: '太郎', actual_h: 3 });
    expect(rows.find((t: { id: number }) => t.id !== a.id).last_note).toBeNull();
    expect((await call('GET', '/tasks')).body[0]).not.toHaveProperty('last_note');
  });
});
