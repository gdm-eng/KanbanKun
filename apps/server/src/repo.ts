import { todayString, type CalendarOverrides, type OverrideType, type TaskRow } from '@kanbankun/shared';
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

/**
 * タスク一覧（プロジェクト横断）。一覧画面と Excel 出力で共通。クエリ:
 * project_id（none でプロジェクトなし）, assignee_id（none で未割当）, status（カンマ区切り）, category_id（none で未設定）,
 * kind, due_to（この日以前が期限）, q（名前の部分一致）, include_closed=1（完了プロジェクトも含める）,
 * done_since（完了タスクはこの日以降に完了したものだけ）,
 * todo_start_to（未着手のタスクは、開始日（なければ期限）がこの日以前のものだけ。どちらもなければ残す）,
 * with_note=1（最後に書かれた実績メモを last_note などに入れる）
 */
export function queryTasks(db: DB, q: Record<string, string | undefined>): TaskRow[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.project_id === 'none') where.push('t.milestone_id IS NULL');
  else if (q.project_id) {
    where.push('m.project_id = ?');
    params.push(Number(q.project_id));
  } else if (q.include_closed !== '1') {
    where.push("(p.id IS NULL OR p.status <> 'closed')");
  }
  if (q.assignee_id === 'none') where.push('t.assignee_id IS NULL');
  else if (q.assignee_id) {
    where.push('t.assignee_id = ?');
    params.push(Number(q.assignee_id));
  }
  if (q.group_id === 'none') where.push('a.group_id IS NULL');
  else if (q.group_id) {
    where.push('a.group_id = ?');
    params.push(Number(q.group_id));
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
  if (q.done_since) {
    // 完了タスクは、この日以降に完了したものだけ
    where.push("(t.status <> 'done' OR t.completed_at IS NULL OR substr(t.completed_at, 1, 10) >= ?)");
    params.push(q.done_since);
  }
  if (q.todo_start_to) {
    // 未着手のタスクは、開始日（なければ期限）がこの日までのものだけ。日付のないタスクと、未着手以外は残す
    where.push("(t.status <> 'todo' OR COALESCE(t.start_date, t.due_date) IS NULL OR COALESCE(t.start_date, t.due_date) <= ?)");
    params.push(q.todo_start_to);
  }
  if (q.q) {
    where.push("t.name LIKE ? ESCAPE '\\'");
    params.push(`%${q.q.replace(/[\\%_]/g, (s) => '\\' + s)}%`);
  }
  const sql = `${q.with_note === '1' ? TASK_ROW_WITH_NOTE_SELECT : TASK_ROW_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY t.due_date IS NULL, t.due_date, p.id, m.sort_order, t.sort_order, t.id`;
  return all<TaskRow>(db, sql, ...params);
}

const taskRowSelect = (columns = '', joins = '') => `
  SELECT t.*,
    COALESCE((SELECT SUM(w.hours) FROM work_logs w WHERE w.task_id = t.id), 0) AS actual_h,
    uu.name AS updated_by_name,
    m.project_id, m.name AS milestone_name, p.name AS project_name,
    a.name AS assignee_name, a.group_id AS assignee_group_id, c.name AS category_name, c.color AS category_color${columns}
  FROM tasks t
  LEFT JOIN milestones m ON m.id = t.milestone_id
  LEFT JOIN projects p ON p.id = m.project_id
  LEFT JOIN users a ON a.id = t.assignee_id
  LEFT JOIN categories c ON c.id = t.category_id
  LEFT JOIN users uu ON uu.id = t.updated_by
  ${joins}
`;

export const TASK_ROW_SELECT = taskRowSelect();

/** 最後に書かれた実績メモつき。同じ日に何人かが書いていたら、あとから保存したほう */
const TASK_ROW_WITH_NOTE_SELECT = taskRowSelect(
  ', ln.note AS last_note, ln.work_date AS last_note_date, ln.user_id AS last_note_user_id, lu.name AS last_note_user_name',
  `LEFT JOIN work_logs ln ON ln.id = (
    SELECT w.id FROM work_logs w WHERE w.task_id = t.id AND w.note <> '' ORDER BY w.work_date DESC, w.updated_at DESC, w.id DESC LIMIT 1)
  LEFT JOIN users lu ON lu.id = ln.user_id`,
);
