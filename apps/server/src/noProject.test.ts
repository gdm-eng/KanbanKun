import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { addDays, todayString } from '@kanbankun/shared';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { MIGRATIONS, openDb, run, type DB } from './db.ts';

let db: DB;
let app: ReturnType<typeof createApp>;
const ADMIN = 'Basic ' + Buffer.from('admin:adminpass').toString('base64');
const today = todayString();

async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { Authorization: ADMIN, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let msId: number;
let pjTaskId: number;

beforeEach(async () => {
  clearAuthCache();
  db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
  const p = (await call('POST', '/api/projects', { name: 'PJ-A' })).body;
  msId = (await call('POST', `/api/projects/${p.id}/milestones`, { name: '設計' })).body.id;
  pjTaskId = (await call('POST', `/api/milestones/${msId}/tasks`, { name: 'PJのタスク' })).body.id;
});

describe('プロジェクトに属さないタスク', () => {
  it('マイガント用に、ある人が担当する分だけを実績と一緒に返す', async () => {
    const me = (await call('GET', '/api/me')).body.id;
    const mine = (await call('POST', '/api/tasks', { name: '自分の単発', assignee_id: me, start_date: today, due_date: today })).body;
    await call('POST', '/api/tasks', { name: '未割当の単発' });
    const pj = (await call('GET', `/api/tasks?q=PJ`)).body[0];
    await call('PUT', `/api/tasks/${pj.id}`, { assignee_id: me, version: pj.version });
    await call('PUT', '/api/worklogs', { task_id: mine.id, work_date: today, hours: 2 });
    await call('PUT', '/api/worklogs', { task_id: pj.id, work_date: today, hours: 1 });

    const r = await call('GET', `/api/gantt/no-project?assignee_id=${me}`);
    expect(r.status).toBe(200);
    expect(r.body.tasks.map((t: { name: string }) => t.name)).toEqual(['自分の単発']);
    expect(r.body.work_days).toEqual([{ task_id: mine.id, work_date: today, hours: 2 }]);
  });

  it('作成でき、一覧・カンバンに「プロジェクトなし」として出る', async () => {
    const r = await call('POST', '/api/tasks', { name: '単発の作業', estimate_h: 2, due_date: addDays(today, -1) });
    expect(r.status).toBe(201);
    expect(r.body.milestone_id).toBeNull();

    const all = (await call('GET', '/api/tasks')).body;
    const t = all.find((x: { id: number }) => x.id === r.body.id);
    expect(t).toMatchObject({ project_id: null, project_name: null, milestone_name: null });
    // カンバンの末尾に入る
    expect(t.kanban_rank).toBeGreaterThan(all.find((x: { id: number }) => x.id === pjTaskId).kanban_rank);

    const none = (await call('GET', '/api/tasks?project_id=none')).body;
    expect(none.map((x: { name: string }) => x.name)).toEqual(['単発の作業']);

    // ダッシュボードの期限超過にも出る
    const d = (await call('GET', '/api/dashboard')).body;
    expect(d.overdue_tasks.map((x: { name: string }) => x.name)).toContain('単発の作業');
  });

  it('カンバンで動かせ、実績を記録でき、Excel にも出る', async () => {
    const t = (await call('POST', '/api/tasks', { name: '単発' })).body;
    const moved = await call('POST', `/api/tasks/${t.id}/kanban-move`, { status: 'doing', prev_id: null, next_id: pjTaskId, version: t.version });
    expect(moved.body).toMatchObject({ status: 'doing' });
    const log = await call('PUT', '/api/worklogs', { task_id: t.id, work_date: today, hours: 1.5 });
    expect(log.body).toMatchObject({ task_name: '単発', task_status: 'doing', task_progress: 0, project_id: null });

    const res = await app.request('/api/export/worklogs.xlsx', { headers: { Authorization: ADMIN } });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    expect(wb.getWorksheet('実績一覧')!.getRow(2).getCell(3).value).toBe('プロジェクトなし');
  });

  it('依存関係は設定できない', async () => {
    const t = (await call('POST', '/api/tasks', { name: '単発' })).body;
    expect((await call('GET', `/api/tasks/${t.id}/dependencies`)).body).toEqual({ predecessors: [], successors: [], candidates: [] });
    const r = await call('POST', '/api/dependencies', { predecessor_id: pjTaskId, successor_id: t.id });
    expect(r.status).toBe(400);
  });

  it('あとからマイルストーンに入れられる（末尾に並ぶ）', async () => {
    const t = (await call('POST', '/api/tasks', { name: '単発' })).body;
    const r = await call('PUT', `/api/tasks/${t.id}`, { milestone_id: msId, version: t.version });
    expect(r.status).toBe(200);
    expect(r.body.milestone_id).toBe(msId);
    const detail = (await call('GET', `/api/projects/${(await call('GET', '/api/tasks')).body[0].project_id}`)).body;
    expect(detail.milestones[0].tasks.map((x: { name: string }) => x.name)).toEqual(['PJのタスク', '単発']);
  });
});

describe('マイグレーション（tasks の作り直し）', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('既存のタスク・実績・依存関係を残したまま milestone_id を NULL 可にする', () => {
    dir = mkdtempSync(join(tmpdir(), 'sps-'));
    const path = join(dir, 'app.db');
    const old = new DatabaseSync(path);
    old.exec('PRAGMA foreign_keys = ON');
    old.exec(MIGRATIONS[0]!);
    old.exec(MIGRATIONS[1]!);
    old.exec('PRAGMA user_version = 2');
    old.exec(`
      INSERT INTO users (id, login_id, name, password_hash) VALUES (1, 'u', 'U', 'x');
      INSERT INTO projects (id, name) VALUES (1, 'P');
      INSERT INTO milestones (id, project_id, name) VALUES (1, 1, 'M');
      INSERT INTO tasks (id, milestone_id, name) VALUES (1, 1, 'A'), (2, 1, 'B');
      INSERT INTO task_dependencies VALUES (1, 2);
      INSERT INTO work_logs (task_id, user_id, work_date, hours) VALUES (1, 1, '2026-01-05', 3);
    `);
    old.close();

    const db2 = openDb(path);
    expect(db2.prepare('SELECT COUNT(*) AS n FROM work_logs').get()).toEqual({ n: 1 });
    expect(db2.prepare('SELECT COUNT(*) AS n FROM task_dependencies').get()).toEqual({ n: 1 });
    expect(db2.prepare('SELECT id, kanban_rank FROM tasks ORDER BY id').all()).toEqual([
      { id: 1, kanban_rank: 1 },
      { id: 2, kanban_rank: 2 },
    ]);
    db2.exec("INSERT INTO tasks (name) VALUES ('C')");
    expect(db2.prepare("SELECT milestone_id, kanban_rank FROM tasks WHERE name = 'C'").get()).toEqual({ milestone_id: null, kanban_rank: 3 });
    // 外部キーが元どおり有効で、タスクを消すと実績も消える
    db2.exec('DELETE FROM tasks WHERE id = 1');
    expect(db2.prepare('SELECT COUNT(*) AS n FROM work_logs').get()).toEqual({ n: 0 });
    db2.close();
  });
});
