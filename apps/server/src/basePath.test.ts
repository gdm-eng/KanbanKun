import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, normalizeBasePath } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run } from './db.ts';

const AUTH = { Authorization: 'Basic ' + Buffer.from('admin:adminpass').toString('base64') };
let webRoot: string;

beforeAll(() => {
  // ビルド済みの画面の代わり（vite の base: './' で作ったときと同じく、アセットは相対パス）
  webRoot = mkdtempSync(join(process.cwd(), 'data-test-web-'));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><html><head><script src="./assets/app.js"></script></head><body></body></html>');
  writeFileSync(join(webRoot, 'assets/app.js'), 'console.log(1)');
});
afterAll(() => rmSync(webRoot, { recursive: true, force: true }));

function makeApp(basePath?: string) {
  clearAuthCache();
  const db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  return createApp(db, { webRoot, basePath });
}

describe('BASE_PATH', () => {
  it('書き方の揺れをそろえる', () => {
    expect(normalizeBasePath(undefined)).toBe('');
    expect(normalizeBasePath('/')).toBe('');
    expect(normalizeBasePath('kanbankun')).toBe('/kanbankun');
    expect(normalizeBasePath('/kanbankun/')).toBe('/kanbankun');
    expect(() => normalizeBasePath('/a"b')).toThrow();
  });

  it('指定なしなら一番上で配信し、index.html に <base href="/"> を入れる', async () => {
    const app = makeApp();
    for (const path of ['/', '/projects/1', '/index.html']) {
      const res = await app.request(path, { headers: AUTH });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('<base href="/" />');
    }
    expect(await (await app.request('/assets/app.js', { headers: AUTH })).text()).toBe('console.log(1)');
    expect((await app.request('/api/me', { headers: AUTH })).status).toBe(200);
  });

  it('/kanbankun を指定すると、画面・アセット・API をその下で配信する', async () => {
    const app = makeApp('/kanbankun');
    for (const path of ['/kanbankun/', '/kanbankun/projects/1', '/kanbankun/index.html']) {
      const res = await app.request(path, { headers: AUTH });
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain('<base href="/kanbankun/" />');
    }
    expect(await (await app.request('/kanbankun/assets/app.js', { headers: AUTH })).text()).toBe('console.log(1)');
    const me = await app.request('/kanbankun/api/me', { headers: AUTH });
    expect(me.status).toBe(200);
    expect((await me.json()).login_id).toBe('admin');
    // API の 404 とエラーは、下に載せても JSON のまま
    expect(await (await app.request('/kanbankun/api/nothing', { headers: AUTH })).json()).toEqual({ error: 'APIが見つかりません' });
    // 認証も効いている
    expect((await app.request('/kanbankun/api/me')).status).toBe(401);
  });

  it('/kanbankun と / は /kanbankun/ に転送し、ほかのパスでは配信しない', async () => {
    const app = makeApp('/kanbankun');
    for (const path of ['/kanbankun', '/']) {
      const res = await app.request(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get('Location')).toBe('/kanbankun/');
    }
    expect((await app.request('/api/me', { headers: AUTH })).status).toBe(404);
    expect((await app.request('/assets/app.js', { headers: AUTH })).status).toBe(404);
  });
});
