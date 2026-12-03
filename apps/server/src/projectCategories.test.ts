import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run, type DB } from './db.ts';

let db: DB;
let app: ReturnType<typeof createApp>;
const ADMIN = 'Basic ' + Buffer.from('admin:adminpass').toString('base64');
const MEMBER = 'Basic ' + Buffer.from('member:memberpass').toString('base64');

async function call(method: string, path: string, body?: unknown, auth = ADMIN) {
  const res = await app.request(path, {
    method,
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeEach(() => {
  clearAuthCache();
  db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 0)', 'member', 'メンバー', hashPassword('memberpass'));
  app = createApp(db);
});

describe('プロジェクト区分', () => {
  it('初期値として 開発・改造・その他 が入っている', async () => {
    const r = await call('GET', '/api/project-categories');
    expect(r.body.map((c: { name: string }) => c.name)).toEqual(['開発', '改造', 'その他']);
  });

  it('管理者だけが追加・変更できる', async () => {
    expect((await call('POST', '/api/project-categories', { name: '保守' }, MEMBER)).status).toBe(403);
    const added = await call('POST', '/api/project-categories', { name: '保守', color: '#10b981' });
    expect(added.status).toBe(201);
    const upd = await call('PUT', `/api/project-categories/${added.body.id}`, { active: false });
    expect(upd.body.active).toBe(false);
    // 業務区分とは別のマスタ
    expect((await call('GET', '/api/categories')).body.some((c: { name: string }) => c.name === '保守')).toBe(false);
  });

  it('プロジェクトに設定でき、一覧・詳細に名前と色が付く', async () => {
    const cats = (await call('GET', '/api/project-categories')).body;
    const dev = cats.find((c: { name: string }) => c.name === '開発');
    const p = await call('POST', '/api/projects', { name: 'PJ', category_id: dev.id });
    expect(p.status).toBe(201);
    expect(p.body.category_name).toBe('開発');

    const list = (await call('GET', '/api/projects')).body;
    expect(list[0].category_id).toBe(dev.id);
    expect(list[0].category_color).toBe(dev.color);

    // 区分以外を変えても区分は残る（送っていない項目を上書きしない）
    const renamed = await call('PUT', `/api/projects/${p.body.id}`, { name: 'PJ2', version: p.body.version });
    expect(renamed.body.category_id).toBe(dev.id);

    const cleared = await call('PUT', `/api/projects/${p.body.id}`, { category_id: null, version: renamed.body.version });
    expect(cleared.body.category_id).toBeNull();
    expect(cleared.body.category_name).toBeNull();
  });

  it('存在しない区分は 400', async () => {
    expect((await call('POST', '/api/projects', { name: 'PJ', category_id: 999 })).status).toBe(400);
  });
});
