import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayString } from '@kanbankun/shared';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { get, openDb, run, type DB } from './db.ts';

let db: DB;
let app: ReturnType<typeof createApp>;
const ADMIN = 'Basic ' + Buffer.from('admin:adminpass').toString('base64');
const today = todayString();

async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { Authorization: ADMIN, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const completedAt = (id: number) => get<{ completed_at: string | null }>(db, 'SELECT completed_at FROM tasks WHERE id = ?', id)!.completed_at;

beforeEach(() => {
  clearAuthCache();
  db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
});

describe('完了日時', () => {
  it('完了にすると記録され、完了以外に戻すと消える', async () => {
    const t = (await call('POST', '/api/tasks', { name: 'A' })).body;
    expect(t.completed_at).toBeNull();

    const done = (await call('POST', `/api/tasks/${t.id}/kanban-move`, { status: 'done', prev_id: null, next_id: null, version: t.version })).body;
    expect(done.completed_at?.slice(0, 10)).toBe(today);

    // 完了のまま他の項目を変えても、完了日時は変わらない
    run(db, "UPDATE tasks SET completed_at = '2020-01-01 09:00:00' WHERE id = ?", t.id);
    const edited = (await call('PUT', `/api/tasks/${t.id}`, { name: 'A2', version: done.version })).body;
    expect(edited.completed_at).toBe('2020-01-01 09:00:00');

    const back = (await call('PUT', `/api/tasks/${t.id}`, { status: 'doing', version: edited.version })).body;
    expect(back.completed_at).toBeNull();
  });

  it('最初から完了で作っても記録される', async () => {
    const t = (await call('POST', '/api/tasks', { name: 'B', status: 'done' })).body;
    expect(completedAt(t.id)?.slice(0, 10)).toBe(today);
  });

  it('done_since で古い完了タスクを除ける（完了以外は残る）', async () => {
    const open = (await call('POST', '/api/tasks', { name: '未完了' })).body;
    const recent = (await call('POST', '/api/tasks', { name: '最近完了', status: 'done' })).body;
    const old = (await call('POST', '/api/tasks', { name: '昔に完了', status: 'done' })).body;
    run(db, 'UPDATE tasks SET completed_at = ? WHERE id = ?', `${addDays(today, -30)} 10:00:00`, old.id);

    const since = addDays(today, -14);
    const ids = (await call('GET', `/api/tasks?done_since=${since}`)).body.map((t: { id: number }) => t.id);
    expect(ids).toEqual(expect.arrayContaining([open.id, recent.id]));
    expect(ids).not.toContain(old.id);

    // ちょうど境目の日に完了したものは残る
    run(db, 'UPDATE tasks SET completed_at = ? WHERE id = ?', `${since} 00:00:01`, old.id);
    expect((await call('GET', `/api/tasks?done_since=${since}`)).body.map((t: { id: number }) => t.id)).toContain(old.id);

    // 指定しなければ全部出る
    expect((await call('GET', '/api/tasks')).body).toHaveLength(3);
  });
});

describe('todo_start_to（未着手タスクの先読みの期間）', () => {
  it('開始日（なければ期限）が先の未着手タスクだけを除く', async () => {
    const to = addDays(today, 14);
    const mk = async (name: string, extra: object) => (await call('POST', '/api/tasks', { name, ...extra })).body.id as number;
    const soon = await mk('もうすぐ開始', { start_date: addDays(today, 3) });
    const edge = await mk('ちょうど境目', { start_date: to });
    const later = await mk('先に開始', { start_date: addDays(today, 30) });
    const dueLater = await mk('開始日なし・期限が先', { due_date: addDays(today, 60) });
    const dueSoon = await mk('開始日なし・期限が近い', { due_date: addDays(today, 5) });
    const noDate = await mk('日付なし', {});
    const startedEarly = await mk('先の予定だが着手済み', { start_date: addDays(today, 30), status: 'doing' });

    const ids = (await call('GET', `/api/tasks?todo_start_to=${to}`)).body.map((t: { id: number }) => t.id);
    expect(ids).toEqual(expect.arrayContaining([soon, edge, dueSoon, noDate, startedEarly]));
    expect(ids).not.toContain(later);
    expect(ids).not.toContain(dueLater);
    expect((await call('GET', '/api/tasks')).body).toHaveLength(7);
  });
});
