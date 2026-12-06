import { Hono } from 'hono';
import { taskTemplateSchema, type Template } from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, run, tx, type DB } from '../db.ts';
import { notFound, parse } from '../errors.ts';
import { insert } from '../repo.ts';

interface TemplateRow {
  id: number;
  kind: Template['kind'];
  name: string;
  description: string;
  created_by: number | null;
  t_name: string | null;
  t_description: string | null;
  t_kind: 'work' | 'wait' | null;
  t_category_id: number | null;
  t_estimate_h: number | null;
}

/**
 * テンプレート。フェーズ1では単体タスクの雛形（kind=task）だけを扱う。
 * プロジェクトテンプレートとタスクセットはフェーズ2で追加する。
 */
export function templateRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  const list = (id?: number): Template[] =>
    all<TemplateRow>(
      db,
      `SELECT tp.*, tt.name AS t_name, tt.description AS t_description, tt.kind AS t_kind,
         tt.category_id AS t_category_id, tt.estimate_h AS t_estimate_h
       FROM templates tp
       LEFT JOIN template_tasks tt ON tt.template_id = tp.id AND tp.kind = 'task'
       WHERE tp.kind = 'task' ${id ? 'AND tp.id = ?' : ''}
       ORDER BY tp.name`,
      ...(id ? [id] : []),
    ).map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      description: r.description,
      created_by: r.created_by,
      task: {
        name: r.t_name ?? '',
        description: r.t_description ?? '',
        kind: r.t_kind ?? 'work',
        category_id: r.t_category_id,
        estimate_h: r.t_estimate_h,
      },
    }));

  app.get('/templates/tasks', (c) => c.json(list()));

  app.post('/templates/tasks', async (c) => {
    const input = parse(taskTemplateSchema, await c.req.json());
    const id = tx(db, () => {
      const id = insert(db, 'templates', {
        kind: 'task',
        name: input.name,
        description: input.description,
        created_by: c.get('user').id,
      });
      insert(db, 'template_tasks', { template_id: id, ...input.task, estimate_h: input.task.kind === 'wait' ? null : input.task.estimate_h });
      return id;
    });
    return c.json(list(id)[0], 201);
  });

  app.put('/templates/tasks/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const input = parse(taskTemplateSchema, await c.req.json());
    if (!get(db, "SELECT 1 FROM templates WHERE id = ? AND kind = 'task'", id)) throw notFound('テンプレート');
    tx(db, () => {
      run(db, 'UPDATE templates SET name = ?, description = ? WHERE id = ?', input.name, input.description, id);
      run(db, 'DELETE FROM template_tasks WHERE template_id = ?', id);
      insert(db, 'template_tasks', { template_id: id, ...input.task, estimate_h: input.task.kind === 'wait' ? null : input.task.estimate_h });
    });
    return c.json(list(id)[0]);
  });

  app.delete('/templates/tasks/:id', (c) => {
    const r = run(db, "DELETE FROM templates WHERE id = ? AND kind = 'task'", Number(c.req.param('id')));
    if (r.changes === 0) throw notFound('テンプレート');
    return c.body(null, 204);
  });

  return app;
}
