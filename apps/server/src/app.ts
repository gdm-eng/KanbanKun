import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import { basicAuth, type AuthEnv } from './auth.ts';
import type { DB } from './db.ts';
import { HttpError } from './errors.ts';
import { adminRoutes } from './routes/admin.ts';
import { projectRoutes } from './routes/projects.ts';
import { templateRoutes } from './routes/templates.ts';
import { workLogRoutes } from './routes/worklogs.ts';
import { structuredTemplateRoutes } from './routes/structuredTemplates.ts';
import { calendarRoutes } from './routes/calendar.ts';
import { dashboardRoutes } from './routes/dashboard.ts';
import { exportRoutes } from './routes/export.ts';

export interface AppOptions {
  /** ビルド済みフロント（apps/web/dist）の場所。あれば同じポートで配信する */
  webRoot?: string;
}

export function createApp(db: DB, opts: AppOptions = {}) {
  const app = new Hono<AuthEnv>();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json(err.body, err.status);
    if (err instanceof SyntaxError) return c.json({ error: 'リクエストの形式が正しくありません' }, 400);
    console.error(err);
    return c.json({ error: 'サーバーでエラーが発生しました' }, 500);
  });

  // 画面もAPIもすべてBasic認証の内側に置く（ブラウザが最初に1回だけID/パスワードを聞く）
  app.use('*', basicAuth(db));

  const api = new Hono<AuthEnv>();
  api.route('/', adminRoutes(db));
  api.route('/', projectRoutes(db));
  api.route('/', workLogRoutes(db));
  api.route('/', templateRoutes(db));
  api.route('/', structuredTemplateRoutes(db));
  api.route('/', calendarRoutes(db));
  api.route('/', dashboardRoutes(db));
  api.route('/', exportRoutes(db));
  api.all('*', (c) => c.json({ error: 'APIが見つかりません' }, 404));
  app.route('/api', api);

  if (opts.webRoot && existsSync(opts.webRoot)) {
    // serveStatic の root はカレントディレクトリからの相対パス
    const root = relative(process.cwd(), opts.webRoot) || '.';
    app.use('/assets/*', serveStatic({ root }));
    app.use('*', serveStatic({ root }));
    // SPA: それ以外のパスは index.html を返す（画面側のルーティングに任せる）
    app.get('*', serveStatic({ root, path: 'index.html' }));
  }

  return app;
}
