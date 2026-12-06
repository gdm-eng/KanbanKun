import { Hono } from 'hono';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AuthEnv } from '../auth.ts';
import type { DB } from '../db.ts';
import { forbidden } from '../errors.ts';

/** 'kanbankun-backup-20261206-1530.db'（サーバーの時刻） */
function backupFileName(now = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `kanbankun-backup-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.db`;
}

/** DB のバックアップ（管理者のみ）。動かしたまま、一貫した状態の DB ファイルを1つダウンロードさせる */
export function backupRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  app.get('/admin/backup', (c) => {
    if (!c.get('user').is_admin) throw forbidden();
    // VACUUM INTO は、書き込み中でも一貫したコピーを1ファイル（WAL を含まない）に書き出す
    const dir = mkdtempSync(join(tmpdir(), 'kanbankun-backup-'));
    try {
      const file = join(dir, 'backup.db');
      db.prepare('VACUUM INTO ?').run(file);
      const data = readFileSync(file);
      return c.body(new Uint8Array(data), 200, {
        'Content-Type': 'application/vnd.sqlite3',
        'Content-Disposition': `attachment; filename="${backupFileName()}"`,
        'Cache-Control': 'no-store',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  return app;
}
