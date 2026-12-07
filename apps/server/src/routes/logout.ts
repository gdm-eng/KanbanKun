import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { REALM, type AuthEnv } from '../auth.ts';

const page = (basePath: string) => `<!doctype html>
<html lang="ja">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ログアウト - Kanban君</title></head>
<body style="font-family:system-ui,'Yu Gothic UI',Meiryo,sans-serif;background:#f8fafc;color:#1e293b;text-align:center;padding-top:20vh">
<h1 style="font-size:1.5rem">ログアウトしました</h1>
<p><a href="${basePath}/" style="color:#1d4ed8">もう一度ログインする</a></p>
</body>
</html>`;

/** ログアウトの URL で 401 になったときは、JSON ではなく「ログアウトしました」の画面を返す。認証より前に置く */
export const logoutPage = (basePath: string) =>
  createMiddleware(async (c, next) => {
    await next();
    if (c.res.status !== 401) return;
    c.res = new Response(page(basePath), {
      status: 401,
      headers: { 'WWW-Authenticate': REALM, 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': 'no-store' },
    });
  });

/**
 * ログアウト。Basic 認証の ID とパスワードはブラウザが覚えていて、画面からは消せない。
 * 正しい ID とパスワードが来ても一度だけ 401 を返すと、ブラウザは覚えていたものを捨てて、入力の窓を出す。
 * 窓で入力し直すと同じ URL に2回目が来るので、そのときはトップへ送る。窓を閉じると「ログアウトしました」が残る。
 */
export function logoutRoutes(basePath: string) {
  const app = new Hono<AuthEnv>();
  /** 発行したが、まだ 401 を返していない id */
  const pending = new Set<string>();

  app.get('/logout', (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.req.query('id');
    if (!id) {
      if (pending.size > 1000) pending.clear(); // 途中でやめたものがたまり続けないように
      const issued = randomUUID();
      pending.add(issued);
      return c.redirect(`${basePath}/api/logout?id=${issued}`);
    }
    return pending.delete(id) ? c.body(null, 401) : c.redirect(`${basePath}/`);
  });
  return app;
}
