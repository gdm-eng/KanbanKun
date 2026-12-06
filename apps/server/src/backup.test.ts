import { beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run, type DB } from './db.ts';

const ADMIN = { Authorization: 'Basic ' + Buffer.from('admin:adminpass').toString('base64') };
const MEMBER = { Authorization: 'Basic ' + Buffer.from('member:memberpass').toString('base64') };
let db: DB;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  clearAuthCache();
  db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 0)', 'member', 'メンバー', hashPassword('memberpass'));
  app = createApp(db);
});

describe('DB のバックアップ', () => {
  it('管理者は、今のデータが入った SQLite ファイルをダウンロードできる', async () => {
    await app.request('/api/projects', { method: 'POST', headers: { ...ADMIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'PJ-バックアップ' }) });
    const res = await app.request('/api/admin/backup', { headers: ADMIN });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toMatch(/attachment; filename="kanbankun-backup-\d{8}-\d{4}\.db"/);
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 15).toString()).toBe('SQLite format 3');

    // 開き直すと、中身とマイグレーションの番号がそのまま入っている
    const dir = mkdtempSync(join(tmpdir(), 'kanbankun-test-'));
    try {
      const file = join(dir, 'restored.db');
      writeFileSync(file, bytes);
      const restored = new DatabaseSync(file);
      expect(restored.prepare('SELECT name FROM projects').all()).toEqual([{ name: 'PJ-バックアップ' }]);
      expect(restored.prepare('PRAGMA user_version').get()).toEqual(db.prepare('PRAGMA user_version').get());
      restored.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('管理者以外は 403、ログインなしは 401', async () => {
    expect((await app.request('/api/admin/backup', { headers: MEMBER })).status).toBe(403);
    expect((await app.request('/api/admin/backup')).status).toBe(401);
  });
});
