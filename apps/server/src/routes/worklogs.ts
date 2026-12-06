import { Hono } from 'hono';
import { workLogUpsertSchema, type WorkLog } from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, run, type DB } from '../db.ts';
import { notFound, parse } from '../errors.ts';

const SELECT = `SELECT w.*, u.name AS user_name, t.name AS task_name, p.id AS project_id, p.name AS project_name
  FROM work_logs w
  JOIN users u ON u.id = w.user_id
  JOIN tasks t ON t.id = w.task_id
  LEFT JOIN milestones m ON m.id = t.milestone_id
  LEFT JOIN projects p ON p.id = m.project_id`;

/** 実績工数（タスク×人×日で1行） */
export function workLogRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  /** ?task_id= または ?user_id=&from=&to= */
  app.get('/worklogs', (c) => {
    const q = c.req.query();
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.task_id) {
      where.push('w.task_id = ?');
      params.push(Number(q.task_id));
    }
    if (q.user_id) {
      where.push('w.user_id = ?');
      params.push(q.user_id === 'me' ? c.get('user').id : Number(q.user_id));
    }
    if (q.from) {
      where.push('w.work_date >= ?');
      params.push(q.from);
    }
    if (q.to) {
      where.push('w.work_date <= ?');
      params.push(q.to);
    }
    return c.json(
      all<WorkLog>(db, `${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY w.work_date DESC, w.id`, ...params),
    );
  });

  /** 自分の実績を登録・上書きする。hours=0 なら削除。 */
  app.put('/worklogs', async (c) => {
    const input = parse(workLogUpsertSchema, await c.req.json());
    const userId = c.get('user').id;
    if (!get(db, 'SELECT 1 FROM tasks WHERE id = ?', input.task_id)) throw notFound('タスク');
    if (input.hours === 0) {
      run(db, 'DELETE FROM work_logs WHERE task_id = ? AND user_id = ? AND work_date = ?', input.task_id, userId, input.work_date);
      return c.json(null);
    }
    run(
      db,
      `INSERT INTO work_logs (task_id, user_id, work_date, hours, note) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (task_id, user_id, work_date)
       DO UPDATE SET hours = excluded.hours, note = excluded.note, updated_at = datetime('now','localtime')`,
      input.task_id,
      userId,
      input.work_date,
      input.hours,
      input.note,
    );
    return c.json(
      get<WorkLog>(db, `${SELECT} WHERE w.task_id = ? AND w.user_id = ? AND w.work_date = ?`, input.task_id, userId, input.work_date),
    );
  });

  return app;
}
