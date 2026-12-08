import { Hono } from 'hono';
import { addDays, eachDay, isOverdue, isWorkday, NO_GROUP_LABEL, startOfWeek, UNASSIGNED_LABEL, type DashboardData, type DashboardGroup } from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, get, type DB } from '../db.ts';
import { calendarOverrides, queryTasks, today } from '../repo.ts';

/**
 * ダッシュボード用の集計（完了以外のプロジェクトと、プロジェクトに属さないタスクが対象）。
 * project_id で絞り込み可。group_id（none でグループなし・未割当）を指定すると、
 * そのグループの人が担当するタスク・記録した実績だけで集計する（groups は常に全グループ分）。
 */
export function dashboardRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  app.get('/dashboard', (c) => {
    const projectId = c.req.query('project_id');
    const now = today();
    // プロジェクトに属さないタスクは、全体を見るときだけ含める
    const scope = projectId ? 'm.project_id = ?' : "(p.id IS NULL OR p.status <> 'closed')";
    const sp = projectId ? [Number(projectId)] : [];
    // グループの絞り込み。タスクは担当者（a）、実績は記録した人（wu）の所属で見る
    const groupId = c.req.query('group_id');
    const gp = groupId && groupId !== 'none' ? [Number(groupId)] : [];
    const groupCond = (alias: string) => (!groupId ? '1 = 1' : groupId === 'none' ? `${alias}.group_id IS NULL` : `${alias}.group_id = ?`);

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
       LEFT JOIN users a ON a.id = t.assignee_id
       WHERE t.kind = 'work' AND ${scope} AND ${groupCond('a')}
       GROUP BY t.category_id
       ORDER BY c.sort_order IS NULL, c.sort_order, c.id`,
      ...sp,
      ...gp,
    );

    // 今日から30日以内に期限が来る未完了マイルストーン（グループで絞り込んだときは、そのグループの未完了タスクがあるもの）
    const upcoming = all<DashboardData['upcoming_milestones'][number]>(
      db,
      `SELECT m.id, m.name, m.due_date, p.id AS project_id, p.name AS project_name,
         (SELECT COUNT(*) FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id
          WHERE t.milestone_id = m.id AND t.status <> 'done' AND ${groupCond('a')}) AS open_tasks
       FROM milestones m JOIN projects p ON p.id = m.project_id
       WHERE m.due_date IS NOT NULL AND m.due_date >= ? AND m.due_date <= ? AND ${scope}
       ORDER BY m.due_date, p.id`,
      ...gp,
      now,
      addDays(now, 30),
      ...sp,
    ).filter((m) => m.open_tasks > 0);

    const overdue = queryTasks(db, {
      ...(projectId ? { project_id: projectId } : {}),
      ...(groupId ? { group_id: groupId } : {}),
      status: 'todo,doing,hold',
      due_to: addDays(now, -1),
    });

    const weekStart = startOfWeek(now);
    const week = get<{ h: number }>(
      db,
      `SELECT COALESCE(SUM(w.hours), 0) AS h FROM work_logs w
       JOIN tasks t ON t.id = w.task_id LEFT JOIN milestones m ON m.id = t.milestone_id LEFT JOIN projects p ON p.id = m.project_id
       JOIN users wu ON wu.id = w.user_id
       WHERE w.work_date >= ? AND w.work_date <= ? AND ${scope} AND ${groupCond('wu')}`,
      weekStart,
      addDays(weekStart, 6),
      ...sp,
      ...gp,
    )!.h;

    // その他雑務はプロジェクトに結び付かないので、全体を見るときだけ含める
    const misc = projectId
      ? 0
      : get<{ h: number }>(
          db,
          `SELECT COALESCE(SUM(w.hours), 0) AS h FROM misc_logs w JOIN users wu ON wu.id = w.user_id
           WHERE w.work_date >= ? AND w.work_date <= ? AND ${groupCond('wu')}`,
          weekStart,
          addDays(weekStart, 6),
          ...gp,
        )!.h;

    const projectIds = groupId
      ? all<{ id: number }>(
          db,
          `SELECT DISTINCT m.project_id AS id FROM tasks t JOIN milestones m ON m.id = t.milestone_id
           LEFT JOIN users a ON a.id = t.assignee_id WHERE ${groupCond('a')}`,
          ...gp,
        ).map((r) => r.id)
      : null;

    const data: DashboardData = {
      categories,
      upcoming_milestones: upcoming,
      overdue_tasks: overdue,
      week_actual_h: week + misc,
      week_misc_h: misc,
      groups: groupSummary(db, scope, sp, now, weekStart),
      project_ids: projectIds,
    };
    return c.json(data);
  });

  return app;
}

/** グループ別の状況。グループの並び順 → グループなし → 未割当。グループなし・未割当は該当がなければ出さない */
function groupSummary(db: DB, scope: string, sp: unknown[], now: string, weekStart: string): DashboardGroup[] {
  const groups = all<{ id: number; name: string; color: string; active: number }>(db, 'SELECT id, name, color, active FROM user_groups ORDER BY sort_order, id');
  const users = all<{ id: number; group_id: number | null; daily_capacity_h: number }>(db, 'SELECT id, group_id, daily_capacity_h FROM users WHERE active = 1');
  const tasks = all<{ kind: string; status: string; due_date: string | null; estimate_h: number | null; assignee_id: number | null; group_id: number | null }>(
    db,
    `SELECT t.kind, t.status, t.due_date, t.estimate_h, t.assignee_id, a.group_id
     FROM tasks t LEFT JOIN milestones m ON m.id = t.milestone_id LEFT JOIN projects p ON p.id = m.project_id
     LEFT JOIN users a ON a.id = t.assignee_id
     WHERE t.status <> 'done' AND ${scope}`,
    ...sp,
  );
  const logs = all<{ group_id: number | null; h: number }>(
    db,
    `SELECT wu.group_id, SUM(w.hours) AS h FROM work_logs w
     JOIN tasks t ON t.id = w.task_id LEFT JOIN milestones m ON m.id = t.milestone_id LEFT JOIN projects p ON p.id = m.project_id
     JOIN users wu ON wu.id = w.user_id
     WHERE w.work_date >= ? AND w.work_date <= ? AND ${scope}
     GROUP BY wu.group_id`,
    weekStart,
    addDays(weekStart, 6),
    ...sp,
  );
  if (sp.length === 0) {
    logs.push(
      ...all<{ group_id: number | null; h: number }>(
        db,
        `SELECT wu.group_id, SUM(w.hours) AS h FROM misc_logs w JOIN users wu ON wu.id = w.user_id
         WHERE w.work_date >= ? AND w.work_date <= ? GROUP BY wu.group_id`,
        weekStart,
        addDays(weekStart, 6),
      ),
    );
  }
  const overrides = calendarOverrides(db);
  const weekDays = eachDay(weekStart, addDays(weekStart, 6)).filter((d) => isWorkday(d, overrides)).length;

  const make = (key: string, groupId: number | null, name: string, color: string | null, unassigned: boolean): DashboardGroup => {
    const members = unassigned ? [] : users.filter((u) => u.group_id === groupId);
    const ts = tasks.filter((t) => (unassigned ? t.assignee_id === null : t.assignee_id !== null && t.group_id === groupId));
    return {
      key,
      group_id: groupId,
      name,
      color,
      member_count: members.length,
      open_count: ts.length,
      overdue_count: ts.filter((t) => isOverdue(t, now)).length,
      open_estimate_h: ts.filter((t) => t.kind === 'work').reduce((s, t) => s + (t.estimate_h ?? 0), 0),
      week_actual_h: unassigned ? 0 : logs.filter((l) => l.group_id === groupId).reduce((s, l) => s + l.h, 0),
      week_capacity_h: members.reduce((s, u) => s + u.daily_capacity_h, 0) * weekDays,
    };
  };
  const out = groups.map((g) => make(`g${g.id}`, g.id, g.name, g.color, false)).filter((g, i) => groups[i]!.active || g.member_count > 0 || g.open_count > 0);
  const none = make('none', null, NO_GROUP_LABEL, null, false);
  if (none.member_count > 0 || none.open_count > 0 || none.week_actual_h > 0) out.push(none);
  const unassigned = make('unassigned', null, UNASSIGNED_LABEL, null, true);
  if (unassigned.open_count > 0) out.push(unassigned);
  return out;
}
