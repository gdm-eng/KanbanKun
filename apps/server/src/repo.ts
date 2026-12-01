import { todayString, type CalendarOverrides, type OverrideType } from '@sps/shared';
import { all, get, run, toSql, type DB } from './db.ts';
import { conflict, notFound } from './errors.ts';

/**
 * 楽観ロック付きの更新。version が一致したときだけ更新し、version を 1 進める。
 * patch のキーは zod で検証済みのもの（未知のキーは取り除かれている）だけを渡すこと。
 */
export function updateVersioned(
  db: DB,
  table: 'projects' | 'milestones' | 'tasks',
  id: number,
  version: number,
  patch: Record<string, unknown>,
  userId: number,
) {
  const keys = Object.keys(patch).filter((k) => patch[k] !== undefined && k !== 'version');
  const sets = [
    ...keys.map((k) => `${k} = ?`),
    'version = version + 1',
    'updated_by = ?',
    "updated_at = datetime('now','localtime')",
  ];
  const r = db
    .prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ? AND version = ?`)
    .run(...keys.map((k) => toSql(patch[k])), userId, id, version);
  if (r.changes === 0) {
    const exists = get(db, `SELECT 1 FROM ${table} WHERE id = ?`, id);
    throw exists ? conflict() : notFound();
  }
}

export function insert(db: DB, table: string, values: Record<string, unknown>): number {
  const keys = Object.keys(values).filter((k) => values[k] !== undefined);
  const r = run(
    db,
    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    ...keys.map((k) => values[k]),
  );
  return Number(r.lastInsertRowid);
}

export function calendarOverrides(db: DB): CalendarOverrides {
  const rows = all<{ date: string; type: OverrideType }>(db, 'SELECT date, type FROM calendar_overrides');
  return new Map(rows.map((r) => [r.date, r.type]));
}

export const today = () => todayString();

/** タスク取得用の共通 SELECT（実績工数の合計と更新者名つき） */
export const TASK_SELECT = `
  SELECT t.*,
    COALESCE((SELECT SUM(w.hours) FROM work_logs w WHERE w.task_id = t.id), 0) AS actual_h,
    uu.name AS updated_by_name
  FROM tasks t
  LEFT JOIN users uu ON uu.id = t.updated_by
`;

export const TASK_ROW_SELECT = `
  SELECT t.*,
    COALESCE((SELECT SUM(w.hours) FROM work_logs w WHERE w.task_id = t.id), 0) AS actual_h,
    uu.name AS updated_by_name,
    m.project_id, m.name AS milestone_name, p.name AS project_name,
    a.name AS assignee_name, c.name AS category_name, c.color AS category_color
  FROM tasks t
  JOIN milestones m ON m.id = t.milestone_id
  JOIN projects p ON p.id = m.project_id
  LEFT JOIN users a ON a.id = t.assignee_id
  LEFT JOIN categories c ON c.id = t.category_id
  LEFT JOIN users uu ON uu.id = t.updated_by
`;
