import { Hono } from 'hono';
import {
  aggregateProgress,
  dependencySchema,
  isOverdue,
  nextMilestone,
  kanbanMoveSchema,
  wouldCreateCycle,
  type Dependency,
  type TaskDependencyInfo,
  milestoneCreateSchema,
  milestoneOrderSchema,
  milestoneUpdateSchema,
  plannedProgress,
  projectCreateSchema,
  projectUpdateSchema,
  taskCopySchema,
  taskCreateSchema,
  taskMoveSchema,
  taskUpdateSchema,
  type Milestone,
  type NoProjectGantt,
  type Project,
  type ProjectDetail,
  type TaskWorkDay,
  type ProjectSummary,
  type Task,
  type TaskStatus,
} from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, run, tx, type DB } from '../db.ts';
import { conflict, HttpError, notFound, parse } from '../errors.ts';
import { calendarOverrides, insert, queryTasks, TASK_SELECT, today, updateVersioned } from '../repo.ts';

const PROJECT_SELECT = `SELECT p.*, uu.name AS updated_by_name, pc.name AS category_name, pc.color AS category_color
  FROM projects p LEFT JOIN users uu ON uu.id = p.updated_by LEFT JOIN project_categories pc ON pc.id = p.category_id`;

/** 存在しないプロジェクト区分を指定されたら 400 */
function checkProjectCategory(db: DB, id: number | null | undefined) {
  if (id != null && !get(db, 'SELECT 1 FROM project_categories WHERE id = ?', id)) {
    throw new HttpError(400, { error: 'プロジェクト区分が見つかりません', code: 'validation' });
  }
}
/** SQLite の datetime('now','localtime') と同じ形の今の日時 */
const nowLocal = (db: DB) => get<{ v: string }>(db, "SELECT datetime('now','localtime') AS v")!.v;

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
      `SELECT t.kind, t.status, t.progress, t.estimate_h, t.due_date, t.milestone_id, m.project_id,
         COALESCE((SELECT SUM(w.hours) FROM work_logs w WHERE w.task_id = t.id), 0) AS actual_h
       FROM tasks t JOIN milestones m ON m.id = t.milestone_id`,
    );
    const milestones = all<Pick<Milestone, 'id' | 'project_id' | 'name' | 'due_date'>>(
      db,
      'SELECT id, project_id, name, due_date FROM milestones ORDER BY sort_order, id',
    );
    const overrides = calendarOverrides(db);
    const now = today();
    const byProject = Map.groupBy(tasks, (t) => t.project_id);
    const byMilestone = Map.groupBy(tasks, (t) => t.milestone_id);
    const msByProject = Map.groupBy(milestones, (m) => m.project_id);
    const result: ProjectSummary[] = projects.map((p) => {
      const ts = byProject.get(p.id) ?? [];
      const work = ts.filter((t) => t.kind === 'work');
      const ms = (msByProject.get(p.id) ?? []).map((m) => ({ ...m, tasks: byMilestone.get(m.id) ?? [] }));
      return {
        ...p,
        next_milestone: nextMilestone(ms, now),
        milestone_count: ms.length,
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
    checkProjectCategory(db, input.category_id);
    const id = insert(db, 'projects', {
      ...input,
      status_note_updated_at: input.status_note ? nowLocal(db) : undefined,
      updated_by: c.get('user').id,
    });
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
    const work_days = all<TaskWorkDay>(
      db,
      `SELECT w.task_id, w.work_date, SUM(w.hours) AS hours FROM work_logs w
       JOIN tasks t ON t.id = w.task_id JOIN milestones m ON m.id = t.milestone_id
       WHERE m.project_id = ?
       GROUP BY w.task_id, w.work_date ORDER BY w.task_id, w.work_date`,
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
      work_days,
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

  /** マイガント用: ある人が担当する、プロジェクトに属さないタスク */
  app.get('/gantt/no-project', (c) => {
    const assignee = Number(c.req.query('assignee_id'));
    const body: NoProjectGantt = {
      tasks: all<Task>(db, `${TASK_SELECT} WHERE t.milestone_id IS NULL AND t.assignee_id = ? ORDER BY t.id`, assignee),
      work_days: all<TaskWorkDay>(
        db,
        `SELECT w.task_id, w.work_date, SUM(w.hours) AS hours FROM work_logs w
         JOIN tasks t ON t.id = w.task_id
         WHERE t.milestone_id IS NULL AND t.assignee_id = ?
         GROUP BY w.task_id, w.work_date ORDER BY w.task_id, w.work_date`,
        assignee,
      ),
    };
    return c.json(body);
  });

  app.put('/projects/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const { version, ...patch } = parse(projectUpdateSchema, await c.req.json());
    checkProjectCategory(db, patch.category_id);
    tx(db, () => {
      const before = get<{ status_note: string }>(db, 'SELECT status_note FROM projects WHERE id = ?', id);
      updateVersioned(db, 'projects', id, version, patch, c.get('user').id);
      // 進捗状況の説明を書き換えたときだけ、その日時を残す
      if (patch.status_note !== undefined && patch.status_note !== before?.status_note) {
        run(db, "UPDATE projects SET status_note_updated_at = datetime('now','localtime') WHERE id = ?", id);
      }
    });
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

  /** 並び順は内容の変更ではないので version を進めない（タスクの並べ替えも同じ） */
  app.put('/projects/:id/milestone-order', async (c) => {
    const projectId = Number(c.req.param('id'));
    const { ids } = parse(milestoneOrderSchema, await c.req.json());
    tx(db, () => {
      const current = new Set(all<{ id: number }>(db, 'SELECT id FROM milestones WHERE project_id = ?', projectId).map((m) => m.id));
      // 画面を開いたあとに追加・削除されていたら、並びを決められない
      if (ids.length !== current.size || new Set(ids).size !== ids.length || !ids.every((id) => current.has(id))) throw conflict();
      ids.forEach((id, i) => run(db, 'UPDATE milestones SET sort_order = ? WHERE id = ?', i + 1, id));
    });
    return c.body(null, 204);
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
   * group_id（担当者の所属グループ。none でグループなし）,
   * kind, due_to（この日以前が期限）, q（名前の部分一致）, include_closed=1（完了プロジェクトも含める）,
   * done_since（完了タスクはこの日以降に完了したものだけ）
   */
  app.get('/tasks', (c) => c.json(queryTasks(db, c.req.query())));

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

  /** プロジェクトに属さないタスクを作る（カンバンから登録する用） */
  app.post('/tasks', async (c) => {
    const input = normalizeTask(parse(taskCreateSchema, await c.req.json()));
    const id = insert(db, 'tasks', { ...input, milestone_id: null, updated_by: c.get('user').id });
    return c.json(getTask(id), 201);
  });

  /** タスクをコピーする。元と同じマイルストーン（プロジェクトなしならプロジェクトなし）の、元の直後に置く */
  app.post('/tasks/:id/copy', async (c) => {
    const srcId = Number(c.req.param('id'));
    const { copy_dependencies, ...input } = parse(taskCopySchema, await c.req.json());
    const id = tx(db, () => {
      const src = get<{ milestone_id: number | null; sort_order: number }>(db, 'SELECT milestone_id, sort_order FROM tasks WHERE id = ?', srcId);
      if (!src) throw notFound('タスク');
      let sort = 0;
      if (src.milestone_id !== null) {
        // 並び順だけの変更なので version は進めない
        run(db, 'UPDATE tasks SET sort_order = sort_order + 1 WHERE milestone_id = ? AND sort_order > ?', src.milestone_id, src.sort_order);
        sort = src.sort_order + 1;
      }
      const id = insert(db, 'tasks', { ...normalizeTask(input), sort_order: sort, milestone_id: src.milestone_id, updated_by: c.get('user').id });
      if (copy_dependencies && src.milestone_id !== null) {
        // 元と同じ先行・後続につなぐだけなので、循環は生じない
        run(db, 'INSERT INTO task_dependencies (predecessor_id, successor_id) SELECT predecessor_id, ? FROM task_dependencies WHERE successor_id = ?', id, srcId);
        run(db, 'INSERT INTO task_dependencies (predecessor_id, successor_id) SELECT ?, successor_id FROM task_dependencies WHERE predecessor_id = ?', id, srcId);
      }
      return id;
    });
    return c.json(getTask(id), 201);
  });

  app.put('/tasks/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const { version, ...patch } = normalizeTask(parse(taskUpdateSchema, await c.req.json()));
    if (patch.milestone_id !== undefined) {
      if (!get(db, 'SELECT 1 FROM milestones WHERE id = ?', patch.milestone_id)) throw notFound('移動先のマイルストーン');
      const cur = get<{ milestone_id: number | null }>(db, 'SELECT milestone_id FROM tasks WHERE id = ?', id);
      // 別のマイルストーンへ移すときは、並び順の指定がなければ移動先の末尾に置く
      if (cur && cur.milestone_id !== patch.milestone_id && patch.sort_order === undefined) {
        patch.sort_order = get<{ n: number }>(
          db,
          'SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM tasks WHERE milestone_id = ?',
          patch.milestone_id,
        )!.n;
      }
    }
    tx(db, () => updateVersioned(db, 'tasks', id, version, patch, c.get('user').id));
    return c.json(getTask(id));
  });

  /** プロジェクト内でのタスクの並べ替え（同じプロジェクトの別のマイルストーンへも移せる） */
  app.post('/tasks/:id/move', async (c) => {
    const id = Number(c.req.param('id'));
    const { milestone_id, prev_id, version } = parse(taskMoveSchema, await c.req.json());
    tx(db, () => {
      const t = getTask(id);
      const target = get<{ project_id: number }>(db, 'SELECT project_id FROM milestones WHERE id = ?', milestone_id);
      if (!target) throw notFound('移動先のマイルストーン');
      if (projectOfTask(id) !== target.project_id) {
        throw new HttpError(400, { error: '別のプロジェクトのマイルストーンには移せません', code: 'validation' });
      }
      if (t.milestone_id !== milestone_id) updateVersioned(db, 'tasks', id, version, { milestone_id }, c.get('user').id);
      const ids = all<{ id: number }>(db, 'SELECT id FROM tasks WHERE milestone_id = ? AND id <> ? ORDER BY sort_order, id', milestone_id, id).map((x) => x.id);
      const at = prev_id === null ? 0 : ids.indexOf(prev_id) + 1;
      if (prev_id !== null && at === 0) throw conflict(); // すぐ上のタスクが、移動・削除されていた
      ids.splice(at, 0, id);
      ids.forEach((x, i) => run(db, 'UPDATE tasks SET sort_order = ? WHERE id = ?', i + 1, x));
    });
    return c.json(getTask(id));
  });

  /** カンバンでの移動（列＝状態の変更と、列内の並び順の変更） */
  app.post('/tasks/:id/kanban-move', async (c) => {
    const id = Number(c.req.param('id'));
    const { status, prev_id, next_id, version, assignee_id } = parse(kanbanMoveSchema, await c.req.json());
    tx(db, () => {
      const t = getTask(id);
      const patch: { status?: TaskStatus; assignee_id?: number | null } = {};
      if (t.status !== status) patch.status = status;
      if (assignee_id !== undefined && assignee_id !== t.assignee_id) {
        if (assignee_id !== null && !get(db, 'SELECT 1 FROM users WHERE id = ?', assignee_id)) {
          throw new HttpError(400, { error: '担当者が見つかりません', code: 'validation' });
        }
        patch.assignee_id = assignee_id;
      }
      if (Object.keys(patch).length) {
        updateVersioned(db, 'tasks', id, version, normalizeTask(patch), c.get('user').id);
      }
      // 並び順は内容の変更ではないので version を進めない（開いている編集画面と衝突させない）
      const rank = kanbanRankBetween(db, id, prev_id, next_id);
      if (rank !== undefined) run(db, 'UPDATE tasks SET kanban_rank = ? WHERE id = ?', rank, id);
    });
    return c.json(getTask(id));
  });

  app.delete('/tasks/:id', (c) => {
    const r = run(db, 'DELETE FROM tasks WHERE id = ?', Number(c.req.param('id')));
    if (r.changes === 0) throw notFound('タスク');
    return c.body(null, 204);
  });

  // ---- 依存関係（同じプロジェクト内のタスク同士、終了→開始） ----

  /** タスクの属するプロジェクト。タスクがなければ undefined、プロジェクトに属さなければ null */
  const projectOfTask = (taskId: number) =>
    get<{ project_id: number | null }>(
      db,
      'SELECT m.project_id FROM tasks t LEFT JOIN milestones m ON m.id = t.milestone_id WHERE t.id = ?',
      taskId,
    )?.project_id;

  app.get('/tasks/:id/dependencies', (c) => {
    const id = Number(c.req.param('id'));
    const projectId = projectOfTask(id);
    if (projectId === undefined) throw notFound('タスク');
    if (projectId === null) return c.json({ predecessors: [], successors: [], candidates: [] } satisfies TaskDependencyInfo);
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
    if (pp === null || sp === null) {
      throw new HttpError(400, { error: 'プロジェクトに属さないタスクには依存関係を設定できません', code: 'validation' });
    }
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

/**
 * prev_id と next_id のカードの間に入る kanban_rank を返す。片方だけなら、もう片方は全タスク中の隣の値を使う。
 * 間隔が詰まりすぎたら全体を 1, 2, 3… に振り直してから計算する。
 */
function kanbanRankBetween(db: DB, id: number, prevId: number | null, nextId: number | null, renumbered = false): number | undefined {
  if (prevId === null && nextId === null) return undefined;
  const rankOf = (tid: number) => {
    const r = get<{ kanban_rank: number }>(db, 'SELECT kanban_rank FROM tasks WHERE id = ?', tid);
    if (!r) throw notFound('移動先の隣のタスク');
    return r.kanban_rank;
  };
  let lo = prevId === null ? undefined : rankOf(prevId);
  let hi = nextId === null ? undefined : rankOf(nextId);
  if (hi === undefined) {
    hi = get<{ r: number | null }>(db, 'SELECT MIN(kanban_rank) AS r FROM tasks WHERE kanban_rank > ? AND id <> ?', lo, id)!.r ?? lo! + 2;
  }
  if (lo === undefined) {
    lo = get<{ r: number | null }>(db, 'SELECT MAX(kanban_rank) AS r FROM tasks WHERE kanban_rank < ? AND id <> ?', hi, id)!.r ?? hi - 2;
  }
  if (hi - lo < 1e-6 && !renumbered) {
    run(
      db,
      `UPDATE tasks SET kanban_rank = r.n FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY kanban_rank, id) AS n FROM tasks) r
       WHERE r.id = tasks.id`,
    );
    return kanbanRankBetween(db, id, prevId, nextId, true);
  }
  return (lo + hi) / 2;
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
