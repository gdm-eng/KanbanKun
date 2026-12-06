import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run, type DB } from './db.ts';

let db: DB;
let app: ReturnType<typeof createApp>;
const ADMIN = 'Basic ' + Buffer.from('admin:adminpass').toString('base64');

async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { Authorization: ADMIN, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeEach(() => {
  clearAuthCache();
  db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
});

describe('プロジェクトの進捗状況の説明', () => {
  it('作成・更新でき、書き換えたときだけ更新日時が変わる', async () => {
    const p = (await call('POST', '/api/projects', { name: 'PJ' })).body;
    expect(p.status_note).toBe('');
    expect(p.status_note_updated_at).toBeNull();

    const u1 = (await call('PUT', `/api/projects/${p.id}`, { status_note: '試作中\n[[部品が遅延]]', version: p.version })).body;
    expect(u1.status_note).toBe('試作中\n[[部品が遅延]]');
    expect(u1.status_note_updated_at).not.toBeNull();

    // 説明以外を変えても、説明の更新日時はそのまま
    run(db, "UPDATE projects SET status_note_updated_at = '2020-01-01 00:00:00' WHERE id = ?", p.id);
    const u2 = (await call('PUT', `/api/projects/${p.id}`, { name: 'PJ2', status_note: '試作中\n[[部品が遅延]]', version: u1.version })).body;
    expect(u2.status_note_updated_at).toBe('2020-01-01 00:00:00');

    // 最初から説明を付けて作れば、日時も入る
    const p2 = (await call('POST', '/api/projects', { name: 'PJ3', status_note: '開始' })).body;
    expect(p2.status_note_updated_at).not.toBeNull();
  });

  it('一覧に次のマイルストーンとマイルストーンの数が入る', async () => {
    const p = (await call('POST', '/api/projects', { name: 'PJ' })).body;
    const m1 = (await call('POST', `/api/projects/${p.id}/milestones`, { name: '設計', due_date: '2026-12-01' })).body;
    const m2 = (await call('POST', `/api/projects/${p.id}/milestones`, { name: '試作', due_date: '2099-01-15' })).body;
    await call('POST', `/api/milestones/${m1.id}/tasks`, { name: 'A', status: 'done' });
    await call('POST', `/api/milestones/${m2.id}/tasks`, { name: 'B', estimate_h: 4, progress: 25 });
    const list = (await call('GET', '/api/projects')).body;
    const row = list.find((x: { id: number }) => x.id === p.id);
    expect(row.milestone_count).toBe(2);
    expect(row.next_milestone).toEqual({ id: m2.id, name: '試作', due_date: '2099-01-15', index: 2, progress: 25 });
  });
});
