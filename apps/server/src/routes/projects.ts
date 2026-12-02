import { Hono } from 'hono';
import {
  aggregateProgress,
  dependencySchema,
  isOverdue,
  wouldCreateCycle,
  type Dependency,
  type TaskDependencyInfo,
  milestoneCreateSchema,
  milestoneUpdateSchema,
  plannedProgress,
  projectCreateSchema,
  projectUpdateSchema,
  taskCreateSchema,
  taskUpdateSchema,
  type Milestone,
  type Project,
  type ProjectDetail,
  type ProjectSummary,
  type Task,
  type TaskRow,
} from '@sps/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, run, tx, type DB } from '../db.ts';
import { HttpError, notFound, parse } from '../errors.ts';
import { calendarOverrides, insert, TASK_ROW_SELECT, TASK_SELECT, today, updateVersioned } from '../repo.ts';

const PROJECT_SELECT = `SELECT p.*, uu.name AS updated_by_name FROM projects p LEFT JOIN users uu ON uu.id = p.updated_by`;
const MILESTONE_SELECT = `SELECT m.*, uu.name AS updated_by_name FROM milestones m LEFT JOIN users uu ON uu.id = m.updated_by`;

export function projectRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  const getTask = (id: number) => {
    const t = get<Task>(db, `${TASK_SELECT} WHERE t.id = ?`, id);
    if (!t) throw notFound('タスク');
    return t;
  };

  // ---- プロジェクト ----

  app.get('/projects', (c) => {
    const projects = all<Project>(db, `${PROJECT_SELECT} ORDER BY p.status = 'closed', p.start_date IS NULL, p.start_date, p.id`);
    const tasks = all<Task & { project_id: number }>(
      db,
      `SELECT t.kind, t.status, t.progress, t.estimate_h, t.due_date, m.project_id,
         COALESCE((SELECT SUM(w.hours) FROM work_logs w WHERE w.task_id = t.id), 0) AS actual_h
       FROM tasks t JOIN milestones m ON m.id = t.milestone_id`,
    );
    const overrides = calendarOverrides(db);
    const now = today();
    const byProject = Map.groupBy(tasks, (t) => t.project_id);
    const result: ProjectSummary[] = projects.map((p) => {
      const ts = byProject.get(p.id) ?? [];
      const work = ts.filter((t) => t.kind === 'work');
      return {
        ...p,
        progress: aggregateProgress(ts),
        planned_progress: plannedProgress(p.start_date, p.end_date, now, overrides),
        task_count: work.length,
        done_count: work.filter((t) => t.status === 'done').length,
        overdue_count: ts.filter((t) => isOverdue(t, now)).length,
        estimate_h: work.reduce((s, t) => s + (t.estimate_h ?? 0), 0),
        actual_h: ts.reduce((s, t) => s + t.actual_h, 0),
      };
    });
    return c.json(result);
  });

  app.post('/projects', async (c) => {
    const input = parse(projectCreateSchema, await c.req.json());
    const id = insert(db, 'projects', { ...input, updated_by: c.get('user').id });
    return c.json(get<Project>(db, `${PROJECT_SELECT} WHERE p.id = ?`, id), 201);
  });

  const loadDetail = (p: Project): ProjectDetail => {
    const milestones = all<Milestone>(db, `${MILESTONE_SELECT} WHERE m.project_id = ? ORDER BY m.sort_order, m.id`, p.id);
    const tasks = all<Task>(
      db,
      `${TASK_SELECT} WHERE t.milestone_id IN (SELECT id FROM milestones WHERE project_id = ?) ORDER BY t.sort_order, t.id`,
      p.id,
    );
    const dependencies = all<Dependency>(
      db,
      `SELECT d.predecessor_id, d.successor_id FROM task_dependencies d
       JOIN tasks t ON t.id = d.successor_id JOIN milestones m ON m.id = t.milestone_id
       WHERE m.project_id = ?`,
      p.id,
    );
    const byMs = Map.groupBy(tasks, (t) => t.milestone_id);
    return {
      ...p,
      progress: aggregateProgress(tasks),
      milestones: milestones.map((m) => {
        const ts = byMs.get(m.id) ?? [];
        return { ...m, progress: aggregateProgress(ts), tasks: ts };
      }),
      dependencies,
    };
  };

  app.get('/projects/:id', (c) => {
    const p = get<Project>(db, `${PROJECT_SELECT} WHERE p.id = ?`, Number(c.req.param('id')));
    if (!p) throw notFound('プロジェクト');
    return c.json(loadDetail(p));
  });

  /** 全体ガント用: 完了以外のプロジェクトの詳細をまとめて返す（include_closed=1 で完了も含む） */
  app.get('/gantt', (c) => {
    const closed = c.req.query('include_closed') === '1';
    const projects = all<Project>(
      db,
      `${PROJECT_SELECT} ${closed ? '' : "WHERE p.status <> 'closed'"} ORDER BY p.start_date IS NULL, p.start_date, p.id`,
    );
    return c.json(projects.map(loadDetail));
  });

  app.put('/projects/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const { version, ...patch } = parse(projectUpdateSchema, await c.req.json());
    updateVersioned(db, 'projects', id, version, patch, c.get('user').id);
    return c.json(get<Project>(db, `${PROJECT_SELECT} WHERE p.id = ?`, id));
  });

  app.delete('/projects/:id', (c) => {
    const r = run(db, 'DELETE FROM projects WHERE id = ?', Number(c.req.param('id')));
    if (r.changes === 0) throw notFound('プロジェクト');
    return c.body(null, 204);
  });

  // ---- マイルストーン ----

  app.post('/projects/:id/milestones', async (c) => {
    const projectId = Number(c.req.param('id'));
    if (!get(db, 'SELECT 1 FROM projects WHERE id = ?', projectId)) throw notFound('プロジェクト');
    const input = parse(milestoneCreateSchema, await c.req.json());
    const sort =
      input.sort_order ??
      (get<{ n: number }>(db, 'SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM milestones WHERE project_id = ?', projectId)!.n);
    const id = insert(db, 'milestones', { ...input, sort_order: sort, project_id: projectId, updated_by: c.get('user').id });
    return c.json(get<Milestone>(db, `${MILESTONE_SELECT} WHERE m.id = ?`, id), 201);
  });

  app.put('/milestones/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const { version, ...patch } = parse(milestoneUpdateSchema, await c.req.json());
    updateVersioned(db, 'milestones', id, version, patch, c.get('user').id);
    return c.json(get<Milestone>(db, `${MILESTONE_SELECT} WHERE m.id = ?`, id));
  });

  app.delete('/milestones/:id', (c) => {
    const r = run(db, 'DELETE FROM milestones WHERE id = ?', Number(c.req.param('id')));
    if (r.changes === 0) throw notFound('マイルストーン');
    return c.body(null, 204);
  });

  // ---- タスク ----

  /**
   * タスク一覧（プロジェクト横断）。クエリ:
   * project_id, assignee_id（none で未割当）, status（カンマ区切り）, category_id（none で未設定）,
   * kind, due_to（この日以前が期限）, q（名前の部分一致）, include_closed=1（完了プロジェクトも含める）
   */
  app.get('/tasks', (c) => {
    const q = c.req.query();
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.project_id) {
      where.push('m.project_id = ?');
      params.push(Number(q.project_id));
    } else if (q.include_closed !== '1') {
      where.push("p.status <> 'closed'");
    }
    if (q.assignee_id === 'none') where.push('t.assignee_id IS NULL');
    else if (q.assignee_id) {
      where.push('t.assignee_id = ?');
      params.push(Number(q.assignee_id));
    }
    if (q.category_id === 'none') where.push('t.category_id IS NULL');
    else if (q.category_id) {
      where.push('t.category_id = ?');
      params.push(Number(q.category_id));
    }
    if (q.status) {
      const sts = q.status.split(',').filter(Boolean);
      where.push(`t.status IN (${sts.map(() => '?').join(',')})`);
      params.push(...sts);
    }
    if (q.kind) {
      where.push('t.kind = ?');
      params.push(q.kind);
    }
    if (q.due_to) {
      where.push('t.due_date IS NOT NULL AND t.due_date <= ?');
      params.push(q.due_to);
    }
    if (q.q) {
      where.push("t.name LIKE ? ESCAPE '\\'");
      params.push(`%${q.q.replace(/[\\%_]/g, (s) => '\\' + s)}%`);
    }
    const sql = `${TASK_ROW_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY t.due_date IS NULL, t.due_date, p.id, m.sort_order, t.sort_order, t.id`;
    return c.json(all<TaskRow>(db, sql, ...params));
  });

  app.post('/milestones/:id/tasks', async (c) => {
    const milestoneId = Number(c.req.param('id'));
    if (!get(db, 'SELECT 1 FROM milestones WHERE id = ?', milestoneId)) throw notFound('マイルストーン');
    const input = normalizeTask(parse(taskCreateSchema, await c.req.json()));
    const sort =
      input.sort_order ??
      get<{ n: number }>(db, 'SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM tasks WHERE milestone_id = ?', milestoneId)!.n;
    const id = insert(db, 'tasks', { ...input, sort_order: sort, milestone_id: milestoneId, updated_by: c.get('user').id });
    return c.json(getTask(id), 201);
  });

  app.put('/tasks/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const { version, ...patch } = normalizeTask(parse(taskUpdateSchema, await c.req.json()));
    if (patch.milestone_id !== undefined && !get(db, 'SELECT 1 FROM milestones WHERE id = ?', patch.milestone_id)) {
      throw notFound('移動先のマイルストーン');
    }
    tx(db, () => updateVersioned(db, 'tasks', id, version, patch, c.get('user').id));
    return c.json(getTask(id));
  });

  app.delete('/tasks/:id', (c) => {
    const r = run(db, 'DELETE FROM tasks WHERE id = ?', Number(c.req.param('id')));
    if (r.changes === 0) throw notFound('タスク');
    return c.body(null, 204);
  });

  // ---- 依存関係（同じプロジェクト内のタスク同士、終了→開始） ----

  const projectOfTask = (taskId: number) =>
    get<{ project_id: number }>(db, 'SELECT m.project_id FROM tasks t JOIN milestones m ON m.id = t.milestone_id WHERE t.id = ?', taskId)
      ?.project_id;

  app.get('/tasks/:id/dependencies', (c) => {
    const id = Number(c.req.param('id'));
    const projectId = projectOfTask(id);
    if (projectId === undefined) throw notFound('タスク');
    const info: TaskDependencyInfo = {
      predecessors: all(db, 'SELECT t.id, t.name, t.due_date FROM task_dependencies d JOIN tasks t ON t.id = d.predecessor_id WHERE d.successor_id = ? ORDER BY t.due_date', id),
      successors: all(db, 'SELECT t.id, t.name, t.start_date FROM task_dependencies d JOIN tasks t ON t.id = d.successor_id WHERE d.predecessor_id = ? ORDER BY t.start_date', id),
      candidates: all(
        db,
        `SELECT t.id, t.name, m.name AS milestone_name FROM tasks t JOIN milestones m ON m.id = t.milestone_id
         WHERE m.project_id = ? AND t.id <> ? ORDER BY m.sort_order, t.sort_order, t.id`,
        projectId,
        id,
      ),
    };
    return c.json(info);
  });

  app.post('/dependencies', async (c) => {
    const { predecessor_id, successor_id } = parse(dependencySchema, await c.req.json());
    const pp = projectOfTask(predecessor_id);
    const sp = projectOfTask(successor_id);
    if (pp === undefined || sp === undefined) throw notFound('タスク');
    if (pp !== sp) throw new HttpError(400, { error: '依存関係は同じプロジェクトのタスク同士でだけ設定できます', code: 'validation' });
    tx(db, () => {
      const deps = all<Dependency>(
        db,
        `SELECT d.predecessor_id, d.successor_id FROM task_dependencies d
         JOIN tasks t ON t.id = d.successor_id JOIN milestones m ON m.id = t.milestone_id WHERE m.project_id = ?`,
        pp,
      );
      if (wouldCreateCycle(deps, predecessor_id, successor_id)) {
        throw new HttpError(400, { error: 'この依存関係を追加すると、タスクの順番が循環してしまいます', code: 'validation' });
      }
      run(db, 'INSERT OR IGNORE INTO task_dependencies (predecessor_id, successor_id) VALUES (?, ?)', predecessor_id, successor_id);
    });
    return c.json({ predecessor_id, successor_id }, 201);
  });

  app.delete('/dependencies', async (c) => {
    const { predecessor_id, successor_id } = parse(dependencySchema, await c.req.json());
    run(db, 'DELETE FROM task_dependencies WHERE predecessor_id = ? AND successor_id = ?', predecessor_id, successor_id);
    return c.body(null, 204);
  });

  return app;
}

/** 入力の整合をとる: 完了→進捗100%、待ちタスクは工数を持たない、開始日 ≤ 期限 */
function normalizeTask<T extends { status?: string; progress?: number; kind?: string; estimate_h?: number | null; start_date?: string | null; due_date?: string | null }>(
  t: T,
): T {
  const out = { ...t };
  if (out.status === 'done') out.progress = 100;
  if (out.kind === 'wait') out.estimate_h = null;
  if (out.start_date && out.due_date && out.start_date > out.due_date) {
    throw new HttpError(400, { error: '開始日が期限より後になっています', code: 'validation' });
  }
  return out;
}
