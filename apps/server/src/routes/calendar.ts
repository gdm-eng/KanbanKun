import { Hono } from 'hono';
import { calendarOverrideSchema, type CalendarOverride } from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, run, type DB } from '../db.ts';
import { forbidden, HttpError, parse } from '../errors.ts';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 稼働日カレンダーの上書き（指定休日・指定稼働日）。参照は全員、変更は管理者のみ */
export function calendarRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  app.get('/calendar', (c) => {
    const { from, to } = c.req.query();
    const where: string[] = [];
    const params: string[] = [];
    if (from) {
      where.push('date >= ?');
      params.push(from);
    }
    if (to) {
      where.push('date <= ?');
      params.push(to);
    }
    return c.json(
      all<CalendarOverride>(db, `SELECT * FROM calendar_overrides ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date`, ...params),
    );
  });

  app.put('/calendar/:date', async (c) => {
    if (!c.get('user').is_admin) throw forbidden();
    const date = c.req.param('date');
    if (!DATE.test(date)) throw new HttpError(400, { error: '日付は YYYY-MM-DD 形式', code: 'validation' });
    const input = parse(calendarOverrideSchema, await c.req.json());
    run(
      db,
      'INSERT INTO calendar_overrides (date, type, name) VALUES (?, ?, ?) ON CONFLICT (date) DO UPDATE SET type = excluded.type, name = excluded.name',
      date,
      input.type,
      input.name,
    );
    return c.json({ date, ...input });
  });

  app.delete('/calendar/:date', (c) => {
    if (!c.get('user').is_admin) throw forbidden();
    run(db, 'DELETE FROM calendar_overrides WHERE date = ?', c.req.param('date'));
    return c.body(null, 204);
  });

  return app;
}
