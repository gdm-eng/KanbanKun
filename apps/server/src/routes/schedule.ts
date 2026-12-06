import { Hono } from 'hono';
import { baselineCreateSchema, rescheduleSchema, type Baseline, type BaselineDetail, type RescheduleResult } from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, run, tx, type DB } from '../db.ts';
import { HttpError, notFound, parse } from '../errors.ts';
import { insert, updateVersioned } from '../repo.ts';

const BASELINE_SELECT = `SELECT b.*, u.name AS created_by_name FROM schedule_baselines b LEFT JOIN users u ON u.id = b.created_by`;

/** 日程の一括変更と、計画（その時点の日程の控え）の保存 */
export function scheduleRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  const checkProject = (id: number) => {
    if (!get(db, 'SELECT 1 FROM projects WHERE id = ?', id)) throw notFound('プロジェクト');
  };
  const getBaseline = (id: number) => {
    const b = get<Baseline>(db, `${BASELINE_SELECT} WHERE b.id = ?`, id);
    if (!b) throw notFound('保存した計画');
    return b;
  };

  /** 複数のタスク・マイルストーンの日付をまとめて変える。1件でも衝突したら、全部もとのまま */
  app.post('/projects/:id/reschedule', async (c) => {
    const projectId = Number(c.req.param('id'));
    checkProject(projectId);
    const { tasks, milestones } = parse(rescheduleSchema, await c.req.json());
    const userId = c.get('user').id;
    /** 見つからなければ 404、別のプロジェクトのもの（プロジェクトなしのタスクを含む）なら 400 */
    const checkOwner = (row: { project_id: number | null } | undefined, what: string) => {
      if (!row) throw notFound(what);
      if (row.project_id !== projectId) {
        throw new HttpError(400, { error: '別のプロジェクトの日程は一緒に変更できません', code: 'validation' });
      }
    };
    tx(db, () => {
      for (const { id, version, ...dates } of tasks) {
        checkOwner(get(db, 'SELECT m.project_id FROM tasks t LEFT JOIN milestones m ON m.id = t.milestone_id WHERE t.id = ?', id), 'タスク');
        updateVersioned(db, 'tasks', id, version, dates, userId);
      }
      for (const { id, version, due_date } of milestones) {
        checkOwner(get(db, 'SELECT project_id FROM milestones WHERE id = ?', id), 'マイルストーン');
        updateVersioned(db, 'milestones', id, version, { due_date }, userId);
      }
    });
    const bumped = (x: { id: number; version: number }) => ({ id: x.id, version: x.version + 1 });
    return c.json({ tasks: tasks.map(bumped), milestones: milestones.map(bumped) } satisfies RescheduleResult);
  });

  app.get('/projects/:id/baselines', (c) =>
    c.json(all<Baseline>(db, `${BASELINE_SELECT} WHERE b.project_id = ? ORDER BY b.id`, Number(c.req.param('id')))),
  );

  /** 今の日程を、名前を付けて控えておく */
  app.post('/projects/:id/baselines', async (c) => {
    const projectId = Number(c.req.param('id'));
    checkProject(projectId);
    const { name } = parse(baselineCreateSchema, await c.req.json());
    const id = tx(db, () => {
      const id = insert(db, 'schedule_baselines', { project_id: projectId, name, created_by: c.get('user').id });
      run(
        db,
        `INSERT INTO schedule_baseline_tasks (baseline_id, task_id, start_date, due_date)
         SELECT ?, t.id, t.start_date, t.due_date FROM tasks t JOIN milestones m ON m.id = t.milestone_id WHERE m.project_id = ?`,
        id,
        projectId,
      );
      run(
        db,
        'INSERT INTO schedule_baseline_milestones (baseline_id, milestone_id, due_date) SELECT ?, id, due_date FROM milestones WHERE project_id = ?',
        id,
        projectId,
      );
      return id;
    });
    return c.json(getBaseline(id), 201);
  });

  app.get('/baselines/:id', (c) => {
    const b = getBaseline(Number(c.req.param('id')));
    return c.json({
      ...b,
      tasks: all<BaselineDetail['tasks'][number]>(db, 'SELECT task_id, start_date, due_date FROM schedule_baseline_tasks WHERE baseline_id = ?', b.id),
      milestones: all<BaselineDetail['milestones'][number]>(db, 'SELECT milestone_id, due_date FROM schedule_baseline_milestones WHERE baseline_id = ?', b.id),
    } satisfies BaselineDetail);
  });

  app.delete('/baselines/:id', (c) => {
    const r = run(db, 'DELETE FROM schedule_baselines WHERE id = ?', Number(c.req.param('id')));
    if (r.changes === 0) throw notFound('保存した計画');
    return c.body(null, 204);
  });

  return app;
}
