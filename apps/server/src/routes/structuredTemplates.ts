import { Hono } from 'hono';
import {
  applyTaskSetSchema,
  instantiateProjectSchema,
  resolveRelativeDates,
  saveAsTemplateSchema,
  templateStructureSchema,
  todayString,
  workdayDuration,
  workdayOffset,
  addWorkdays,
  type Dependency,
  type Milestone,
  type Project,
  type Task,
  type TemplateDetail,
  type TemplateStructure,
  type TemplateSummary,
} from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, run, tx, type DB } from '../db.ts';
import { HttpError, notFound, parse } from '../errors.ts';
import { calendarOverrides, insert } from '../repo.ts';

type Kind = 'project' | 'task_set';

/**
 * プロジェクトテンプレート（マイルストーン＋タスク＋依存）と、タスクセット（タスク＋依存）。
 * 日程は基準日からの稼働日数で持ち、使うときに休日を考慮して実際の日付にする。
 */
export function structuredTemplateRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  const load = (id: number): TemplateDetail => {
    const t = get<{ id: number; kind: string; name: string; description: string }>(
      db,
      "SELECT id, kind, name, description FROM templates WHERE id = ? AND kind IN ('project','task_set')",
      id,
    );
    if (!t) throw notFound('テンプレート');
    const milestones = all<{ id: number; name: string; offset_days: number }>(
      db,
      'SELECT id, name, offset_days FROM template_milestones WHERE template_id = ? ORDER BY sort_order, id',
      id,
    );
    const tasks = all<{
      id: number;
      template_milestone_id: number | null;
      kind: 'work' | 'wait';
      name: string;
      description: string;
      category_id: number | null;
      estimate_h: number | null;
      offset_days: number;
      duration_days: number;
    }>(db, 'SELECT * FROM template_tasks WHERE template_id = ? ORDER BY sort_order, id', id);
    const deps = all<Dependency>(
      db,
      `SELECT d.predecessor_id, d.successor_id FROM template_task_dependencies d
       JOIN template_tasks t ON t.id = d.predecessor_id WHERE t.template_id = ?`,
      id,
    );
    return {
      id: t.id,
      kind: t.kind as Kind,
      name: t.name,
      description: t.description,
      milestones: milestones.map((m) => ({ key: `m${m.id}`, name: m.name, offset_days: m.offset_days })),
      tasks: tasks.map((x) => ({
        key: `t${x.id}`,
        milestone_key: x.template_milestone_id ? `m${x.template_milestone_id}` : null,
        kind: x.kind,
        name: x.name,
        description: x.description,
        category_id: x.category_id,
        estimate_h: x.estimate_h,
        offset_days: x.offset_days,
        duration_days: x.duration_days,
      })),
      dependencies: deps.map((d) => ({ from: `t${d.predecessor_id}`, to: `t${d.successor_id}` })),
    };
  };

  /** 中身を丸ごと書き直す（id がなければ新規作成） */
  const save = (id: number | null, s: TemplateStructure, userId: number): number =>
    tx(db, () => {
      if (id === null) {
        id = insert(db, 'templates', { kind: s.kind, name: s.name, description: s.description, created_by: userId });
      } else {
        run(db, 'UPDATE templates SET name = ?, description = ? WHERE id = ?', s.name, s.description, id);
        run(db, 'DELETE FROM template_tasks WHERE template_id = ?', id);
        run(db, 'DELETE FROM template_milestones WHERE template_id = ?', id);
      }
      const msIds = new Map<string, number>();
      if (s.kind === 'project') {
        s.milestones.forEach((m, i) => {
          msIds.set(m.key, insert(db, 'template_milestones', { template_id: id, name: m.name, offset_days: m.offset_days, sort_order: i }));
        });
      }
      const taskIds = new Map<string, number>();
      s.tasks.forEach((t, i) => {
        taskIds.set(
          t.key,
          insert(db, 'template_tasks', {
            template_id: id,
            template_milestone_id: s.kind === 'project' && t.milestone_key ? msIds.get(t.milestone_key) : null,
            kind: t.kind,
            name: t.name,
            description: t.description,
            category_id: t.category_id ?? null,
            estimate_h: t.kind === 'wait' ? null : (t.estimate_h ?? null),
            offset_days: t.offset_days,
            duration_days: t.duration_days,
            sort_order: i,
          }),
        );
      });
      for (const d of s.dependencies) {
        run(db, 'INSERT OR IGNORE INTO template_task_dependencies (predecessor_id, successor_id) VALUES (?, ?)', taskIds.get(d.from), taskIds.get(d.to));
      }
      return id;
    });

  app.get('/templates', (c) => {
    const kind = c.req.query('kind');
    const rows = all<TemplateSummary>(
      db,
      `SELECT tp.id, tp.kind, tp.name, tp.description,
         (SELECT COUNT(*) FROM template_milestones m WHERE m.template_id = tp.id) AS milestone_count,
         (SELECT COUNT(*) FROM template_tasks t WHERE t.template_id = tp.id) AS task_count,
         MAX(
           COALESCE((SELECT MAX(offset_days + duration_days) FROM template_tasks t WHERE t.template_id = tp.id), 0),
           COALESCE((SELECT MAX(offset_days + 1) FROM template_milestones m WHERE m.template_id = tp.id), 0)
         ) AS span_days
       FROM templates tp
       WHERE tp.kind IN ('project','task_set') ${kind ? 'AND tp.kind = ?' : ''}
       ORDER BY tp.kind, tp.name`,
      ...(kind ? [kind] : []),
    );
    return c.json(rows);
  });

  app.get('/templates/:id{[0-9]+}', (c) => c.json(load(Number(c.req.param('id')))));

  app.post('/templates', async (c) => {
    const s = parse(templateStructureSchema, await c.req.json());
    return c.json(load(save(null, s, c.get('user').id)), 201);
  });

  app.put('/templates/:id{[0-9]+}', async (c) => {
    const id = Number(c.req.param('id'));
    const current = load(id);
    const s = parse(templateStructureSchema, await c.req.json());
    if (s.kind !== current.kind) throw new HttpError(400, { error: 'テンプレートの種類は変更できません', code: 'validation' });
    return c.json(load(save(id, s, c.get('user').id)));
  });

  app.delete('/templates/:id{[0-9]+}', (c) => {
    const r = run(db, "DELETE FROM templates WHERE id = ? AND kind IN ('project','task_set')", Number(c.req.param('id')));
    if (r.changes === 0) throw notFound('テンプレート');
    return c.body(null, 204);
  });

  /** テンプレートからプロジェクトを作る */
  app.post('/templates/:id{[0-9]+}/instantiate', async (c) => {
    const tpl = load(Number(c.req.param('id')));
    if (tpl.kind !== 'project') throw new HttpError(400, { error: 'プロジェクトテンプレートではありません', code: 'validation' });
    const input = parse(instantiateProjectSchema, await c.req.json());
    if (input.category_id != null && !get(db, 'SELECT 1 FROM project_categories WHERE id = ?', input.category_id)) {
      throw new HttpError(400, { error: 'プロジェクト区分が見つかりません', code: 'validation' });
    }
    const userId = c.get('user').id;
    const ov = calendarOverrides(db);
    const projectId = tx(db, () => {
      const projectId = insert(db, 'projects', {
        name: input.name,
        description: tpl.description,
        start_date: addWorkdays(input.start_date, 0, ov),
        category_id: input.category_id ?? null,
        updated_by: userId,
      });
      const msIds = new Map<string, number>();
      tpl.milestones.forEach((m, i) => {
        msIds.set(
          m.key,
          insert(db, 'milestones', {
            project_id: projectId,
            name: m.name,
            due_date: addWorkdays(input.start_date, m.offset_days, ov),
            sort_order: i + 1,
            updated_by: userId,
          }),
        );
      });
      const taskIds = createTasks(tpl, input.start_date, (t) => msIds.get(t.milestone_key ?? '')!, userId);
      createDependencies(tpl, taskIds);
      // 終了日 = 最後の期限
      run(
        db,
        `UPDATE projects SET end_date = (
           SELECT MAX(d) FROM (
             SELECT due_date AS d FROM milestones WHERE project_id = ?1
             UNION ALL SELECT t.due_date FROM tasks t JOIN milestones m ON m.id = t.milestone_id WHERE m.project_id = ?1
           )
         ) WHERE id = ?1`,
        projectId,
      );
      return projectId;
    });
    return c.json(get<Project>(db, 'SELECT * FROM projects WHERE id = ?', projectId), 201);
  });

  /** タスクセットを既存のマイルストーンに追加する */
  app.post('/templates/:id{[0-9]+}/apply', async (c) => {
    const tpl = load(Number(c.req.param('id')));
    if (tpl.kind !== 'task_set') throw new HttpError(400, { error: 'タスクセットではありません', code: 'validation' });
    const input = parse(applyTaskSetSchema, await c.req.json());
    if (!get<Milestone>(db, 'SELECT id FROM milestones WHERE id = ?', input.milestone_id)) throw notFound('マイルストーン');
    const created = tx(db, () => {
      const taskIds = createTasks(tpl, input.base_date, () => input.milestone_id, c.get('user').id);
      createDependencies(tpl, taskIds);
      return taskIds.size;
    });
    return c.json({ created }, 201);
  });

  /** 既存プロジェクトの構成と日程をテンプレートとして保存する */
  app.post('/projects/:id{[0-9]+}/save-as-template', async (c) => {
    const projectId = Number(c.req.param('id'));
    const p = get<Project>(db, 'SELECT * FROM projects WHERE id = ?', projectId);
    if (!p) throw notFound('プロジェクト');
    const input = parse(saveAsTemplateSchema, await c.req.json());
    const milestones = all<Milestone>(db, 'SELECT * FROM milestones WHERE project_id = ? ORDER BY sort_order, id', projectId);
    const tasks = all<Task>(
      db,
      'SELECT t.* FROM tasks t JOIN milestones m ON m.id = t.milestone_id WHERE m.project_id = ? ORDER BY m.sort_order, t.sort_order, t.id',
      projectId,
    );
    const deps = all<Dependency>(
      db,
      'SELECT d.* FROM task_dependencies d JOIN tasks t ON t.id = d.successor_id JOIN milestones m ON m.id = t.milestone_id WHERE m.project_id = ?',
      projectId,
    );
    const ov = calendarOverrides(db);
    // 基準日 = プロジェクト開始日（なければ一番早いタスクの開始日）
    const starts = tasks.map((t) => t.start_date).filter((d): d is string => !!d).sort();
    const base = p.start_date ?? starts[0] ?? todayString();
    const s: TemplateStructure = {
      kind: 'project',
      name: input.name,
      description: input.description || p.description,
      milestones: milestones.map((m) => ({ key: `m${m.id}`, name: m.name, offset_days: m.due_date ? workdayOffset(base, m.due_date, ov) : 0 })),
      tasks: tasks.map((t) => {
        const start = t.start_date ?? t.due_date;
        return {
          key: `t${t.id}`,
          milestone_key: `m${t.milestone_id}`,
          kind: t.kind,
          name: t.name,
          description: t.description,
          category_id: t.category_id,
          estimate_h: t.estimate_h,
          offset_days: start ? workdayOffset(base, start, ov) : 0,
          duration_days: t.start_date && t.due_date ? workdayDuration(t.start_date, t.due_date, ov) : 1,
        };
      }),
      dependencies: deps.map((d) => ({ from: `t${d.predecessor_id}`, to: `t${d.successor_id}` })),
    };
    if (s.milestones.length === 0) throw new HttpError(400, { error: 'マイルストーンがないプロジェクトはテンプレートにできません', code: 'validation' });
    return c.json(load(save(null, s, c.get('user').id)), 201);
  });

  /** テンプレートのタスクを作成し、key → 作成したタスク ID の対応を返す */
  function createTasks(tpl: TemplateDetail, base: string, milestoneOf: (t: TemplateDetail['tasks'][number]) => number, userId: number) {
    const ov = calendarOverrides(db);
    const ids = new Map<string, number>();
    const nextSort = new Map<number, number>();
    for (const t of tpl.tasks) {
      const msId = milestoneOf(t);
      if (!nextSort.has(msId)) {
        nextSort.set(msId, get<{ n: number }>(db, 'SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM tasks WHERE milestone_id = ?', msId)!.n);
      }
      const sort = nextSort.get(msId)!;
      nextSort.set(msId, sort + 1);
      ids.set(
        t.key,
        insert(db, 'tasks', {
          milestone_id: msId,
          kind: t.kind,
          name: t.name,
          description: t.description,
          category_id: t.category_id,
          estimate_h: t.kind === 'wait' ? null : t.estimate_h,
          ...resolveRelativeDates(base, t.offset_days, t.duration_days, ov),
          sort_order: sort,
          updated_by: userId,
        }),
      );
    }
    return ids;
  }

  function createDependencies(tpl: TemplateDetail, ids: Map<string, number>) {
    for (const d of tpl.dependencies) {
      run(db, 'INSERT OR IGNORE INTO task_dependencies (predecessor_id, successor_id) VALUES (?, ?)', ids.get(d.from), ids.get(d.to));
    }
  }

  return app;
}
