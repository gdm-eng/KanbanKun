import { serve } from '@hono/node-server';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApp, normalizeBasePath } from './app.ts';
import { hashPassword } from './auth.ts';
import { get, run, openDb } from './db.ts';

/**
 * 起動:          node dist/index.js
 * ユーザー作成:  node dist/index.js user <ログインID> <名前> <パスワード> [--admin]
 * パスワード変更: node dist/index.js passwd <ログインID> <パスワード>
 *
 * 環境変数: PORT（既定 3000）, HOST（既定 0.0.0.0）, DB_PATH（既定 ./data/app.db）,
 *           BASE_PATH（既定なし。例: /kanbankun で http://サーバー/kanbankun/ に置く）
 */

const here = dirname(fileURLToPath(import.meta.url));
// dist/index.js からも src/index.ts からも ../../web/dist を指す
const webRoot = resolve(here, '../../web/dist');
const repoRoot = resolve(here, '../../..');
const dbPath = resolve(process.env.DB_PATH ?? resolve(repoRoot, 'data/app.db'));

const db = openDb(dbPath);
const [command, ...rest] = process.argv.slice(2);

if (command === 'user') {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { admin: { type: 'boolean' } } });
  const [loginId, name, password] = positionals;
  if (!loginId || !name || !password) {
    console.error('使い方: user <ログインID> <名前> <パスワード> [--admin]');
    process.exit(1);
  }
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, ?)', loginId, name, hashPassword(password), !!values.admin);
  console.log(`ユーザー「${loginId}」を作成しました${values.admin ? '（管理者）' : ''}`);
} else if (command === 'passwd') {
  const [loginId, password] = rest;
  if (!loginId || !password) {
    console.error('使い方: passwd <ログインID> <パスワード>');
    process.exit(1);
  }
  const r = run(db, 'UPDATE users SET password_hash = ? WHERE login_id = ?', hashPassword(password), loginId);
  console.log(r.changes ? `「${loginId}」のパスワードを変更しました` : `「${loginId}」は見つかりません`);
} else {
  ensureInitialAdmin();
  const port = Number(process.env.PORT ?? 3000);
  const hostname = process.env.HOST ?? '0.0.0.0';
  const basePath = normalizeBasePath(process.env.BASE_PATH);
  const app = createApp(db, { webRoot, basePath });
  serve({ fetch: app.fetch, port, hostname }, (info) => {
    console.log(`起動しました: http://localhost:${info.port}${basePath}/  (DB: ${dbPath})`);
  });
}

/** 初回起動時、ユーザーが1人もいなければ管理者 admin を作り、パスワードを表示する */
function ensureInitialAdmin() {
  if (get(db, 'SELECT 1 FROM users LIMIT 1')) return;
  const password = process.env.ADMIN_PASSWORD ?? randomBytes(9).toString('base64url');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword(password));
  console.log('========================================');
  console.log(' 初期管理者を作成しました');
  console.log('   ログインID: admin');
  console.log(`   パスワード: ${process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD の値)' : password}`);
  console.log(' ログイン後、ユーザー管理画面でパスワードを変更してください');
  console.log('========================================');
}
