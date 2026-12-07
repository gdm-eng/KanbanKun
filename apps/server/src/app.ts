import { Hono, type Context } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { basicAuth, type AuthEnv } from './auth.ts';
import type { DB } from './db.ts';
import { HttpError } from './errors.ts';
import { adminRoutes } from './routes/admin.ts';
import { logoutPage, logoutRoutes } from './routes/logout.ts';
import { projectRoutes } from './routes/projects.ts';
import { scheduleRoutes } from './routes/schedule.ts';
import { templateRoutes } from './routes/templates.ts';
import { workLogRoutes } from './routes/worklogs.ts';
import { structuredTemplateRoutes } from './routes/structuredTemplates.ts';
import { calendarRoutes } from './routes/calendar.ts';
import { dashboardRoutes } from './routes/dashboard.ts';
import { exportRoutes } from './routes/export.ts';
import { backupRoutes } from './routes/backup.ts';

export interface AppOptions {
  /** ビルド済みフロント（apps/web/dist）の場所。あれば同じポートで配信する */
  webRoot?: string;
  /**
   * 公開するパスの頭（例: '/kanbankun'）。Apache などで http://サーバー/kanbankun/ の形で公開するときに使う。
   * 画面も API もこの下に置く（/kanbankun/api/...）。空なら一番上（/）に置く
   */
  basePath?: string;
}

/** '/kanbankun/'・'kanbankun' などを '/kanbankun' の形にそろえる。空や '/' は '' */
export function normalizeBasePath(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  if (!/^[A-Za-z0-9._~\-\/]+$/.test(trimmed)) throw new Error(`BASE_PATH に使えない文字があります: ${raw}`);
  return `/${trimmed}`;
}

export function createApp(db: DB, opts: AppOptions = {}) {
  const basePath = normalizeBasePath(opts.basePath);
  const app = new Hono<AuthEnv>();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json(err.body, err.status);
    if (err instanceof SyntaxError) return c.json({ error: 'リクエストの形式が正しくありません' }, 400);
    console.error(err);
    return c.json({ error: 'サーバーでエラーが発生しました' }, 500);
  });

  app.use('/api/logout', logoutPage(basePath));
  // 画面もAPIもすべてBasic認証の内側に置く（ブラウザが最初に1回だけID/パスワードを聞く）
  app.use('*', basicAuth(db));

  const api = new Hono<AuthEnv>();
  api.route('/', logoutRoutes(basePath));
  api.route('/', adminRoutes(db));
  api.route('/', projectRoutes(db));
  api.route('/', scheduleRoutes(db));
  api.route('/', workLogRoutes(db));
  api.route('/', templateRoutes(db));
  api.route('/', structuredTemplateRoutes(db));
  api.route('/', calendarRoutes(db));
  api.route('/', dashboardRoutes(db));
  api.route('/', exportRoutes(db));
  api.route('/', backupRoutes(db));
  api.all('*', (c) => c.json({ error: 'APIが見つかりません' }, 404));
  app.route('/api', api);

  if (opts.webRoot && existsSync(opts.webRoot)) {
    // serveStatic の root はカレントディレクトリからの相対パス
    const root = relative(process.cwd(), opts.webRoot) || '.';
    // basePath の下に置いたときは、ファイルを探す前にパスの頭を外す
    const rewriteRequestPath = (p: string) => p.slice(basePath.length) || '/';
    const indexHtml = join(opts.webRoot, 'index.html');
    // index.html には <base href> を入れて返す。画面はこれを見て、アセット・API・画面遷移のパスの頭を決める
    const serveIndex = (c: Context) =>
      c.html(readFileSync(indexHtml, 'utf8').replace('<head>', `<head>\n    <base href="${basePath}/" />`));
    const staticFiles = serveStatic({ root, rewriteRequestPath });
    app.use('/assets/*', staticFiles);
    app.get('/index.html', serveIndex);
    // '/' で終わるパスは serveStatic に渡さない（index.html を <base> なしで返してしまうため）。下の SPA の処理に回す
    app.use('*', (c, next) => (c.req.path.endsWith('/') ? next() : staticFiles(c, next)));
    // SPA: それ以外のパスは index.html を返す（画面側のルーティングに任せる）
    app.get('*', serveIndex);
  }

  if (!basePath) return app;
  // basePath の下にまとめて載せる。/kanbankun は /kanbankun/ に転送する（<base href> と相対パスを正しく解決させるため）。
  // basePath の外（/ を含む）は何も返さない（404）
  const outer = new Hono();
  outer.get(basePath, (c) => c.redirect(`${basePath}/`));
  outer.route(basePath, app);
  return outer;
}
