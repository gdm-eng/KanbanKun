import { Hono } from 'hono';
import { addDays, eachDay, isOverdue, isWorkday, NO_GROUP_LABEL, spreadEstimate, startOfWeek, UNASSIGNED_LABEL, type CategoryHours, type DashboardData, type DashboardGroup } from '@kanbankun/shared';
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

  /** 期間中のその他雑務の合計。グループは記録した人の所属で見る */
  const miscHours = (from: string, to: string, groupId: string | undefined) =>
    get<{ h: number }>(
      db,
      `SELECT COALESCE(SUM(w.hours), 0) AS h FROM misc_logs w JOIN users wu ON wu.id = w.user_id
       WHERE w.work_date >= ? AND w.work_date <= ? ${!groupId ? '' : groupId === 'none' ? 'AND wu.group_id IS NULL' : 'AND wu.group_id = ?'}`,
      from,
      to,
      ...(groupId && groupId !== 'none' ? [Number(groupId)] : []),
    )!.h;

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
    const misc = projectId ? 0 : miscHours(weekStart, addDays(weekStart, 6), groupId);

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
      misc_h: projectId ? 0 : miscHours('', '9999-12-31', groupId),
      upcoming_milestones: upcoming,
      overdue_tasks: overdue,
      week_actual_h: week + misc,
      week_misc_h: misc,
      groups: groupSummary(db, scope, sp, now, weekStart),
      project_ids: projectIds,
    };
    return c.json(data);
  });

  /**
   * 期間を区切った業務区分別の工数（?from=&to=&group_id=）。完了したプロジェクトの分も含む。
   * 予定は、負荷と同じく予定工数を開始日〜期限の稼働日に割り振った、期間内の分。実績は期間内に記録された分。
   * タスク数は、日程が期間にかかるか、期間内に実績のあるタスク。グループは、予定は担当者、実績は記録した人の所属で見る。
   */
  app.get('/dashboard/category-hours', (c) => {
    const { from = '', to = '9999-12-31', group_id: groupId } = c.req.query();
    const overrides = calendarOverrides(db);
    const byCategory = new Map<number | null, { tasks: Set<number>; estimate_h: number; actual_h: number }>();
    const row = (categoryId: number | null) => {
      let r = byCategory.get(categoryId);
      if (!r) byCategory.set(categoryId, (r = { tasks: new Set(), estimate_h: 0, actual_h: 0 }));
      return r;
    };

    for (const t of queryTasks(db, { kind: 'work', include_closed: '1', group_id: groupId })) {
      const start = t.start_date ?? t.due_date;
      const due = t.due_date ?? t.start_date;
      if (!start || !due || start > to || due < from) continue;
      const r = row(t.category_id);
      r.tasks.add(t.id);
      for (const [d, h] of spreadEstimate(t, overrides)) if (d >= from && d <= to) r.estimate_h += h;
    }

    const cond = !groupId ? '' : groupId === 'none' ? 'AND wu.group_id IS NULL' : 'AND wu.group_id = ?';
    const params = [from, to, ...(groupId && groupId !== 'none' ? [Number(groupId)] : [])];
    const logs = all<{ task_id: number; category_id: number | null; h: number }>(
      db,
      `SELECT w.task_id, t.category_id, SUM(w.hours) AS h
       FROM work_logs w JOIN users wu ON wu.id = w.user_id JOIN tasks t ON t.id = w.task_id
       WHERE w.work_date >= ? AND w.work_date <= ? ${cond} GROUP BY w.task_id`,
      ...params,
    );
    for (const l of logs) {
      const r = row(l.category_id);
      r.tasks.add(l.task_id);
      r.actual_h += l.h;
    }

    const masters: { id: number | null; name: string | null; color: string | null }[] = [
      ...all<{ id: number; name: string; color: string }>(db, 'SELECT id, name, color FROM categories ORDER BY sort_order, id'),
      { id: null, name: null, color: null },
    ];
    const data: CategoryHours = {
      categories: masters.flatMap(({ id, name, color }) => {
        const r = byCategory.get(id);
        return r ? [{ category_id: id, name, color, task_count: r.tasks.size, estimate_h: r.estimate_h, actual_h: r.actual_h }] : [];
      }),
      misc_h: miscHours(from, to, groupId),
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
