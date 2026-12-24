import { Hono } from 'hono';
import { miscLogUpsertSchema, workLogNoteSchema, workLogUpsertSchema, type LastWorkNote, type MiscLog, type WorkLog, type WorkloadActuals } from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, run, type DB } from '../db.ts';
import { HttpError, notFound, parse } from '../errors.ts';

const SELECT = `SELECT w.*, u.name AS user_name, t.name AS task_name, t.status AS task_status, t.progress AS task_progress, t.version AS task_version, p.id AS project_id, p.name AS project_name
  FROM work_logs w
  JOIN users u ON u.id = w.user_id
  JOIN tasks t ON t.id = w.task_id
  LEFT JOIN milestones m ON m.id = t.milestone_id
  LEFT JOIN projects p ON p.id = m.project_id`;

/** 実績工数（タスク×人×日で1行）と、その他雑務の時間（人×日で1行） */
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
      `INSERT INTO work_logs (task_id, user_id, work_date, hours, note) VALUES (?, ?, ?, ?, COALESCE(?, ''))
       ON CONFLICT (task_id, user_id, work_date)
       DO UPDATE SET hours = excluded.hours, note = COALESCE(?, note), updated_at = datetime('now','localtime')`,
      input.task_id,
      userId,
      input.work_date,
      input.hours,
      input.note ?? null,
      input.note ?? null,
    );
    return c.json(
      get<WorkLog>(db, `${SELECT} WHERE w.task_id = ? AND w.user_id = ? AND w.work_date = ?`, input.task_id, userId, input.work_date),
    );
  });

  /** 自分の実績のメモだけを書き換える。時間を入れていない日には書けない */
  app.put('/worklogs/note', async (c) => {
    const { task_id, work_date, note } = parse(workLogNoteSchema, await c.req.json());
    const r = run(
      db,
      "UPDATE work_logs SET note = ?, updated_at = datetime('now','localtime') WHERE task_id = ? AND user_id = ? AND work_date = ?",
      note,
      task_id,
      c.get('user').id,
      work_date,
    );
    if (r.changes === 0) throw new HttpError(400, { error: '先に、その日の時間を入れてください', code: 'validation' });
    return c.body(null, 204);
  });

  /** タスクごとの、自分が ?before= より前の日に書いた最後のメモ */
  app.get('/worklogs/last-notes', (c) =>
    c.json(
      // SQLite では、MAX() と一緒に選んだ列はその最大の行の値になる
      all<LastWorkNote>(
        db,
        "SELECT task_id, MAX(work_date) AS work_date, note FROM work_logs WHERE user_id = ? AND work_date < ? AND note <> '' GROUP BY task_id",
        c.get('user').id,
        c.req.query('before') ?? '9999-12-31',
      ),
    ),
  );

  /** 負荷画面用の全員の実績。?from=&to=&project_id=&category_id=（none で区分なし）。絞り込んだら、どちらにも属さないその他雑務は外す */
  app.get('/workload/actuals', (c) => {
    const { from = '', to = '9999-12-31', project_id, category_id } = c.req.query();
    const where = ['w.work_date >= ?', 'w.work_date <= ?'];
    const params: unknown[] = [from, to];
    if (project_id) {
      where.push('m.project_id = ?');
      params.push(Number(project_id));
    }
    if (category_id === 'none') where.push('t.category_id IS NULL');
    else if (category_id) {
      where.push('t.category_id = ?');
      params.push(Number(category_id));
    }
    const source = `FROM work_logs w JOIN tasks t ON t.id = w.task_id
      LEFT JOIN milestones m ON m.id = t.milestone_id LEFT JOIN projects p ON p.id = m.project_id
      WHERE ${where.join(' AND ')}`;
    const logs = all<WorkloadActuals['logs'][number]>(db, `SELECT w.user_id, w.task_id, w.work_date, w.hours ${source} ORDER BY w.work_date, w.id`, ...params);
    if (!project_id && !category_id) {
      logs.push(
        ...all<WorkloadActuals['logs'][number]>(
          db,
          'SELECT user_id, NULL AS task_id, work_date, hours FROM misc_logs WHERE work_date >= ? AND work_date <= ? ORDER BY work_date, user_id',
          from,
          to,
        ),
      );
    }
    const tasks = all<WorkloadActuals['tasks'][number]>(
      db,
      `SELECT DISTINCT t.id, t.name, t.start_date, t.due_date, m.project_id, p.name AS project_name ${source}`,
      ...params,
    );
    const data: WorkloadActuals = { logs, tasks };
    return c.json(data);
  });

  /** 自分のその他雑務の時間。?from=&to= */
  app.get('/misc-logs', (c) => {
    const { from = '', to = '9999-12-31' } = c.req.query();
    return c.json(
      all<MiscLog>(db, 'SELECT user_id, work_date, hours FROM misc_logs WHERE user_id = ? AND work_date >= ? AND work_date <= ? ORDER BY work_date', c.get('user').id, from, to),
    );
  });

  app.put('/misc-logs', async (c) => {
    const { work_date, hours } = parse(miscLogUpsertSchema, await c.req.json());
    const userId = c.get('user').id;
    if (hours === 0) run(db, 'DELETE FROM misc_logs WHERE user_id = ? AND work_date = ?', userId, work_date);
    else {
      run(
        db,
        `INSERT INTO misc_logs (user_id, work_date, hours) VALUES (?, ?, ?)
         ON CONFLICT (user_id, work_date) DO UPDATE SET hours = excluded.hours, updated_at = datetime('now','localtime')`,
        userId,
        work_date,
        hours,
      );
    }
    return c.body(null, 204);
  });

  return app;
}
