import { beforeEach, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { addDays, startOfWeek, todayString } from '@kanbankun/shared';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run, type DB } from './db.ts';

let db: DB;
let app: ReturnType<typeof createApp>;
const ADMIN = 'Basic ' + Buffer.from('admin:adminpass').toString('base64');

async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { Authorization: ADMIN, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function xlsx(path: string) {
  const res = await app.request(path, { headers: { Authorization: ADMIN } });
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Type')).toContain('spreadsheetml');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  return { wb, disposition: res.headers.get('Content-Disposition') ?? '' };
}

const today = todayString();

beforeEach(async () => {
  clearAuthCache();
  db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
  const cat = (await call('POST', '/api/categories', { name: '設計' })).body;
  const p = (await call('POST', '/api/projects', { name: 'PJ-A' })).body;
  const m = (await call('POST', `/api/projects/${p.id}/milestones`, { name: '設計完了', due_date: addDays(today, 10) })).body;
  const a = (await call('POST', `/api/milestones/${m.id}/tasks`, { name: '遅れタスク', category_id: cat.id, estimate_h: 10, due_date: addDays(today, -3) })).body;
  await call('POST', `/api/milestones/${m.id}/tasks`, { name: '区分なし', estimate_h: 5, due_date: addDays(today, 5) });
  await call('POST', `/api/milestones/${m.id}/tasks`, { name: '納入待ち', kind: 'wait', due_date: addDays(today, -1) });
  await call('PUT', '/api/worklogs', { task_id: a.id, work_date: startOfWeek(today), hours: 3, note: 'メモ' });
  await call('PUT', '/api/worklogs', { task_id: a.id, work_date: addDays(startOfWeek(today), -7), hours: 2 });
  await call('POST', '/api/projects', { name: '完了PJ', status: 'closed' });
});

describe('ダッシュボード', () => {
  it('業務区分別の工数・直近マイルストーン・期限超過・今週の実績を返す', async () => {
    const d = (await call('GET', '/api/dashboard')).body;
    expect(d.categories).toEqual([
      expect.objectContaining({ name: '設計', estimate_h: 10, actual_h: 5, task_count: 1 }),
      expect.objectContaining({ category_id: null, estimate_h: 5, actual_h: 0 }),
    ]);
    expect(d.upcoming_milestones).toEqual([expect.objectContaining({ name: '設計完了', project_name: 'PJ-A', open_tasks: 3 })]);
    // 待ちタスクも期限を過ぎていれば出す
    expect(d.overdue_tasks.map((t: { name: string }) => t.name).sort()).toEqual(['納入待ち', '遅れタスク']);
    expect(d.week_actual_h).toBe(3);
  });

  it('待ち・停滞中のタスクも、期限を過ぎていれば出す。完了は出さない', async () => {
    const add = (name: string, status: string) => call('POST', '/api/tasks', { name, status, due_date: addDays(today, -1) });
    expect((await add('待ち中', 'hold')).status).toBe(201);
    expect((await add('停滞', 'stalled')).status).toBe(201);
    await add('済み', 'done');
    const names = (await call('GET', '/api/dashboard')).body.overdue_tasks.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(['待ち中', '停滞']));
    expect(names).not.toContain('済み');
  });
});

describe('ガントの実績ヒートマップ', () => {
  it('実績を入力した日を、タスク×日で全員分合計して返す', async () => {
    run(db, 'INSERT INTO users (login_id, name, password_hash) VALUES (?, ?, ?)', 'u2', '担当2', hashPassword('pass2'));
    const [p] = (await call('GET', '/api/gantt')).body;
    const taskId = p.milestones[0].tasks[0].id;
    const res = await app.request('/api/worklogs', {
      method: 'PUT',
      headers: { Authorization: 'Basic ' + Buffer.from('u2:pass2').toString('base64'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_id: taskId, work_date: startOfWeek(today), hours: 1.5 }),
    });
    expect(res.status).toBe(200);
    const detail = (await call('GET', `/api/projects/${p.id}`)).body;
    expect(detail.work_days).toEqual([
      { task_id: taskId, work_date: addDays(startOfWeek(today), -7), hours: 2 },
      { task_id: taskId, work_date: startOfWeek(today), hours: 4.5 },
    ]);
  });
});

describe('Excel出力', () => {
  it('タスク一覧を絞り込み条件どおりに出力する', async () => {
    const { wb, disposition } = await xlsx('/api/export/tasks.xlsx?kind=work');
    expect(disposition).toContain(encodeURIComponent('タスク一覧'));
    const ws = wb.getWorksheet('タスク一覧')!;
    expect(ws.getRow(1).getCell(3).value).toBe('タスク');
    expect(ws.rowCount).toBe(3); // 見出し + 作業タスク2件
    const names = [2, 3].map((r) => ws.getRow(r).getCell(3).value);
    expect(names).toContain('遅れタスク');
    const row = ws.getRow(names.indexOf('遅れタスク') + 2);
    expect(row.getCell(13).value).toBe(5); // 実績工数
  });

  it('実績工数を期間で出力し、担当者×プロジェクトの集計シートをつける', async () => {
    const { wb } = await xlsx(`/api/export/worklogs.xlsx?from=${startOfWeek(today)}`);
    const list = wb.getWorksheet('実績一覧')!;
    expect(list.rowCount).toBe(2);
    expect(list.getRow(2).getCell(7).value).toBe(3);
    expect(list.getRow(2).getCell(8).value).toBe('メモ');
    const pivot = wb.getWorksheet('担当者×プロジェクト')!;
    expect(pivot.getRow(1).values).toEqual([undefined, '担当者', 'PJ-A', '合計']);
    expect(pivot.getRow(2).values).toEqual([undefined, '管理者', 3, 3]);
  });
});
