import { Hono } from 'hono';
import { addDays, startOfWeek, type DashboardData } from '@sps/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, type DB } from '../db.ts';
import { queryTasks, today } from '../repo.ts';

/** ダッシュボード用の集計（完了以外のプロジェクトと、プロジェクトに属さないタスクが対象。project_id で絞り込み可） */
export function dashboardRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  app.get('/dashboard', (c) => {
    const projectId = c.req.query('project_id');
    const now = today();
    // プロジェクトに属さないタスクは、全体を見るときだけ含める
    const scope = projectId ? 'm.project_id = ?' : "(p.id IS NULL OR p.status <> 'closed')";
    const sp = projectId ? [Number(projectId)] : [];

    // 業務区分別の予定・実績工数（作業タスクのみ。実績は記録された全期間の合計）
    const categories = all<DashboardData['categories'][number]>(
      db,
      `SELECT t.category_id, c.name, c.color,
         COUNT(*) AS task_count,
         COALESCE(SUM(t.estimate_h), 0) AS estimate_h,
         COALESCE(SUM((SELECT SUM(w.hours) FROM work_logs w WHERE w.task_id = t.id)), 0) AS actual_h
       FROM tasks t
       LEFT JOIN milestones m ON m.id = t.milestone_id
       LEFT JOIN projects p ON p.id = m.project_id
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.kind = 'work' AND ${scope}
       GROUP BY t.category_id
       ORDER BY c.sort_order IS NULL, c.sort_order, c.id`,
      ...sp,
    );

    // 今日から30日以内に期限が来る未完了マイルストーン
    const upcoming = all<DashboardData['upcoming_milestones'][number]>(
      db,
      `SELECT m.id, m.name, m.due_date, p.id AS project_id, p.name AS project_name,
         (SELECT COUNT(*) FROM tasks t WHERE t.milestone_id = m.id AND t.status <> 'done') AS open_tasks
       FROM milestones m JOIN projects p ON p.id = m.project_id
       WHERE m.due_date IS NOT NULL AND m.due_date >= ? AND m.due_date <= ? AND ${scope}
       ORDER BY m.due_date, p.id`,
      now,
      addDays(now, 30),
      ...sp,
    ).filter((m) => m.open_tasks > 0);

    const overdue = queryTasks(db, { ...(projectId ? { project_id: projectId } : {}), status: 'todo,doing,hold', due_to: addDays(now, -1) });

    const weekStart = startOfWeek(now);
    const week = get<{ h: number }>(
      db,
      `SELECT COALESCE(SUM(w.hours), 0) AS h FROM work_logs w
       JOIN tasks t ON t.id = w.task_id LEFT JOIN milestones m ON m.id = t.milestone_id LEFT JOIN projects p ON p.id = m.project_id
       WHERE w.work_date >= ? AND w.work_date <= ? AND ${scope}`,
      weekStart,
      addDays(weekStart, 6),
      ...sp,
    )!.h;

    const data: DashboardData = { categories, upcoming_milestones: upcoming, overdue_tasks: overdue, week_actual_h: week };
    return c.json(data);
  });

  return app;
}
