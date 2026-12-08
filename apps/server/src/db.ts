import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = DatabaseSync;

/**
 * マイグレーション。PRAGMA user_version に適用済みの番号を持つ。
 * 追加するときは配列の末尾に足すだけにし、既存の要素は変更しない。
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    login_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    daily_capacity_h REAL NOT NULL DEFAULT 8,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#64748b',
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    start_date TEXT,
    end_date TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    version INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE milestones (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    due_date TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX idx_milestones_project ON milestones(project_id);

  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY,
    milestone_id INTEGER NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'work',
    waiting_for TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category_id INTEGER REFERENCES categories(id),
    status TEXT NOT NULL DEFAULT 'todo',
    assignee_id INTEGER REFERENCES users(id),
    start_date TEXT,
    due_date TEXT,
    progress INTEGER NOT NULL DEFAULT 0,
    estimate_h REAL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX idx_tasks_milestone ON tasks(milestone_id);
  CREATE INDEX idx_tasks_assignee ON tasks(assignee_id);

  CREATE TABLE task_dependencies (
    predecessor_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    successor_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    PRIMARY KEY (predecessor_id, successor_id)
  );

  CREATE TABLE work_logs (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    work_date TEXT NOT NULL,
    hours REAL NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE (task_id, user_id, work_date)
  );
  CREATE INDEX idx_work_logs_user_date ON work_logs(user_id, work_date);

  CREATE TABLE calendar_overrides (
    date TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('holiday','workday')),
    name TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE templates (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('project','task_set','task')),
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE template_milestones (
    id INTEGER PRIMARY KEY,
    template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    offset_days INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE template_tasks (
    id INTEGER PRIMARY KEY,
    template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
    template_milestone_id INTEGER REFERENCES template_milestones(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'work',
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category_id INTEGER REFERENCES categories(id),
    estimate_h REAL,
    offset_days INTEGER NOT NULL DEFAULT 0,
    duration_days INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE template_task_dependencies (
    predecessor_id INTEGER NOT NULL REFERENCES template_tasks(id) ON DELETE CASCADE,
    successor_id INTEGER NOT NULL REFERENCES template_tasks(id) ON DELETE CASCADE,
    PRIMARY KEY (predecessor_id, successor_id)
  );
  `,
  // カンバンの列内の並び順（プロジェクト横断。小さいほど上）。初期値はこれまでの表示順（期限順）。
  // 新しいタスクはどの経路で作っても一番下に来るよう、トリガーで割り当てる。
  `
  ALTER TABLE tasks ADD COLUMN kanban_rank REAL;
  UPDATE tasks SET kanban_rank = r.n FROM (
    SELECT t.id, ROW_NUMBER() OVER (ORDER BY t.due_date IS NULL, t.due_date, m.project_id, m.sort_order, t.sort_order, t.id) AS n
    FROM tasks t JOIN milestones m ON m.id = t.milestone_id
  ) r WHERE r.id = tasks.id;
  CREATE TRIGGER tasks_kanban_rank AFTER INSERT ON tasks WHEN NEW.kanban_rank IS NULL BEGIN
    UPDATE tasks SET kanban_rank = (SELECT COALESCE(MAX(kanban_rank), 0) + 1 FROM tasks) WHERE id = NEW.id;
  END;
  `,
  // プロジェクトに属さないタスク（milestone_id が NULL）を持てるようにする。
  // SQLite は NOT NULL を外せないので作り直す（外部キーは migrate() が止めている）。
  `
  CREATE TABLE tasks_new (
    id INTEGER PRIMARY KEY,
    milestone_id INTEGER REFERENCES milestones(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'work',
    waiting_for TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category_id INTEGER REFERENCES categories(id),
    status TEXT NOT NULL DEFAULT 'todo',
    assignee_id INTEGER REFERENCES users(id),
    start_date TEXT,
    due_date TEXT,
    progress INTEGER NOT NULL DEFAULT 0,
    estimate_h REAL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER REFERENCES users(id),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    kanban_rank REAL
  );
  INSERT INTO tasks_new (id, milestone_id, kind, waiting_for, name, description, category_id, status, assignee_id,
    start_date, due_date, progress, estimate_h, sort_order, version, updated_by, updated_at, kanban_rank)
  SELECT id, milestone_id, kind, waiting_for, name, description, category_id, status, assignee_id,
    start_date, due_date, progress, estimate_h, sort_order, version, updated_by, updated_at, kanban_rank FROM tasks;
  DROP TABLE tasks;
  ALTER TABLE tasks_new RENAME TO tasks;
  CREATE INDEX idx_tasks_milestone ON tasks(milestone_id);
  CREATE INDEX idx_tasks_assignee ON tasks(assignee_id);
  CREATE TRIGGER tasks_kanban_rank AFTER INSERT ON tasks WHEN NEW.kanban_rank IS NULL BEGIN
    UPDATE tasks SET kanban_rank = (SELECT COALESCE(MAX(kanban_rank), 0) + 1 FROM tasks) WHERE id = NEW.id;
  END;
  `,
  // ユーザーのグループ（1人1グループ）。GROUPS は SQLite の予約語なので user_groups にする。
  `
  CREATE TABLE user_groups (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#64748b',
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );
  ALTER TABLE users ADD COLUMN group_id INTEGER REFERENCES user_groups(id);
  `,
  // タスクを完了にした日時（カンバンで古い完了タスクを隠すため）。完了以外に戻したら NULL。
  // どの経路で状態を変えても記録されるよう、トリガーで付ける。既存の完了タスクは最終更新日時を入れておく。
  `
  ALTER TABLE tasks ADD COLUMN completed_at TEXT;
  UPDATE tasks SET completed_at = updated_at WHERE status = 'done';
  CREATE TRIGGER tasks_completed_at_insert AFTER INSERT ON tasks WHEN NEW.status = 'done' AND NEW.completed_at IS NULL BEGIN
    UPDATE tasks SET completed_at = datetime('now','localtime') WHERE id = NEW.id;
  END;
  CREATE TRIGGER tasks_completed_at_update AFTER UPDATE OF status ON tasks WHEN NEW.status IS NOT OLD.status BEGIN
    UPDATE tasks SET completed_at = CASE WHEN NEW.status = 'done' THEN datetime('now','localtime') END WHERE id = NEW.id;
  END;
  `,
  // プロジェクト区分（開発・改造など）。業務区分（categories、タスクの分類）とは別のマスタ。
  `
  CREATE TABLE project_categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#64748b',
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );
  INSERT INTO project_categories (name, color, sort_order) VALUES
    ('開発', '#3b82f6', 1), ('改造', '#f59e0b', 2), ('その他', '#64748b', 3);
  ALTER TABLE projects ADD COLUMN category_id INTEGER REFERENCES project_categories(id);
  `,
  // プロジェクトの進捗状況の説明（複数行。[[ ]] で囲んだところは青字で表示）と、その最終更新日時
  `
  ALTER TABLE projects ADD COLUMN status_note TEXT NOT NULL DEFAULT '';
  ALTER TABLE projects ADD COLUMN status_note_updated_at TEXT;
  `,
  // 節目ごとに保存した計画（その時点の日程の控え）。ガントで今の日程と比べる
  `
  CREATE TABLE schedule_baselines (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX idx_schedule_baselines_project ON schedule_baselines(project_id);
  CREATE TABLE schedule_baseline_tasks (
    baseline_id INTEGER NOT NULL REFERENCES schedule_baselines(id) ON DELETE CASCADE,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    start_date TEXT,
    due_date TEXT,
    PRIMARY KEY (baseline_id, task_id)
  );
  CREATE INDEX idx_schedule_baseline_tasks_task ON schedule_baseline_tasks(task_id);
  CREATE TABLE schedule_baseline_milestones (
    baseline_id INTEGER NOT NULL REFERENCES schedule_baselines(id) ON DELETE CASCADE,
    milestone_id INTEGER NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
    due_date TEXT,
    PRIMARY KEY (baseline_id, milestone_id)
  );
  CREATE INDEX idx_schedule_baseline_milestones_milestone ON schedule_baseline_milestones(milestone_id);
  `,
  // その他雑務の時間（タスクに結び付かない実績。人×日で1行）
  `
  CREATE TABLE misc_logs (
    user_id INTEGER NOT NULL REFERENCES users(id),
    work_date TEXT NOT NULL,
    hours REAL NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    PRIMARY KEY (user_id, work_date)
  );
  CREATE INDEX idx_misc_logs_date ON misc_logs(work_date);
  `,
];

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function migrate(db: DB) {
  const current = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (current >= MIGRATIONS.length) return;
  // テーブルを作り直すマイグレーションで、DROP TABLE が参照元（実績・依存関係）を消さないよう外部キーを止める。
  // この PRAGMA はトランザクションの中では効かないので外側で切り替える。
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    for (let i = current; i < MIGRATIONS.length; i++) {
      tx(db, () => {
        db.exec(MIGRATIONS[i]!);
        if (db.prepare('PRAGMA foreign_key_check').all().length > 0) throw new Error(`マイグレーション ${i + 1} で外部キーの不整合が起きました`);
        db.exec(`PRAGMA user_version = ${i + 1}`);
      });
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** JS の値を SQLite に渡せる形にする（boolean → 0/1） */
export function toSql(v: unknown): SQLInputValue {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v as SQLInputValue;
}

export function all<T>(db: DB, sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...params.map(toSql)) as T[];
}

export function get<T>(db: DB, sql: string, ...params: unknown[]): T | undefined {
  return db.prepare(sql).get(...params.map(toSql)) as T | undefined;
}

export function run(db: DB, sql: string, ...params: unknown[]) {
  return db.prepare(sql).run(...params.map(toSql));
}
