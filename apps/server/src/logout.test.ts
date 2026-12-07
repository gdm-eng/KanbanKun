import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run } from './db.ts';

const basic = (pw: string) => ({ headers: { Authorization: 'Basic ' + Buffer.from(`admin:${pw}`).toString('base64') } });

describe('ログアウト', () => {
  it.each(['', '/kanbankun'])('正しいパスワードでも一度だけ 401 を返し、入力し直すとトップへ送る（BASE_PATH=%s）', async (basePath) => {
    clearAuthCache();
    const db = openDb(':memory:');
    run(db, 'INSERT INTO users (login_id, name, password_hash) VALUES (?, ?, ?)', 'admin', '管理者', hashPassword('adminpass'));
    const app = createApp(db, { basePath });

    const start = await app.request(`${basePath}/api/logout`, basic('adminpass'));
    expect(start.status).toBe(302);
    const url = start.headers.get('Location')!;
    expect(url.startsWith(`${basePath}/api/logout?id=`)).toBe(true);

    const out = await app.request(url, basic('adminpass'));
    expect(out.status).toBe(401);
    // ブラウザが覚えているものを捨てるには、ふだんと同じ realm で返す必要がある
    expect(out.headers.get('WWW-Authenticate')).toBe((await app.request(`${basePath}/api/me`)).headers.get('WWW-Authenticate'));
    const html = await out.text();
    expect(html).toContain('ログアウトしました');
    expect(html).toContain(`href="${basePath}/"`);

    // 入力の窓で間違えたら、もう一度聞く
    expect((await app.request(url, basic('wrong'))).status).toBe(401);
    const again = await app.request(url, basic('adminpass'));
    expect(again.status).toBe(302);
    expect(again.headers.get('Location')).toBe(`${basePath}/`);
  });
});
