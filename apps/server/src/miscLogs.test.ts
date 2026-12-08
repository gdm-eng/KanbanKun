import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { MISC_LABEL, addDays, startOfWeek, todayString } from '@kanbankun/shared';
import { createApp } from './app.ts';
import { clearAuthCache, hashPassword } from './auth.ts';
import { openDb, run } from './db.ts';

let app: ReturnType<typeof createApp>;
const monday = startOfWeek(todayString());
const auth = (login: string) => 'Basic ' + Buffer.from(login).toString('base64');

async function call(method: string, path: string, body?: unknown, login = 'admin:adminpass') {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { Authorization: auth(login), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const put = (work_date: string, hours: number, login?: string) => call('PUT', '/misc-logs', { work_date, hours }, login);

beforeEach(() => {
  clearAuthCache();
  const db = openDb(':memory:');
  run(db, 'INSERT INTO users (login_id, name, password_hash, is_admin) VALUES (?, ?, ?, 1)', 'admin', '管理者', hashPassword('adminpass'));
  app = createApp(db);
});

async function project() {
  const p = (await call('POST', '/projects', { name: 'PJ' })).body;
  const m = (await call('POST', `/projects/${p.id}/milestones`, { name: 'M' })).body;
  const t = (await call('POST', `/milestones/${m.id}/tasks`, { name: 'A' })).body;
  await call('PUT', '/worklogs', { task_id: t.id, work_date: monday, hours: 3, note: 'メモ' });
  return { p, t };
}

describe('その他雑務の時間', () => {
  it('日ごとに登録・上書き・削除する。ほかの人の分は見えない', async () => {
    await call('POST', '/users', { login_id: 'taro', name: '太郎', password: 'password1' });
    await put(monday, 1);
    await put(monday, 1.5);
    await put(addDays(monday, 1), 2);
    await put(addDays(monday, 7), 4);
    await put(monday, 5, 'taro:password1');
    const week = async () =>
      (await call('GET', `/misc-logs?from=${monday}&to=${addDays(monday, 6)}`)).body.map((l: { work_date: string; hours: number }) => [l.work_date, l.hours]);
    expect(await week()).toEqual([[monday, 1.5], [addDays(monday, 1), 2]]);
    expect((await put(monday, 0)).status).toBe(204);
    expect(await week()).toEqual([[addDays(monday, 1), 2]]);
    expect((await put(monday, 25)).status).toBe(400);
  });

  it('今週の実績（全体・グループ別）に含める。プロジェクトで絞り込んだときは含めない', async () => {
    const { p } = await project();
    const g = (await call('POST', '/groups', { name: '開発課' })).body;
    await call('POST', '/users', { login_id: 'taro', name: '太郎', password: 'password1', group_id: g.id });
    await put(monday, 1);
    await put(addDays(monday, -1), 8);
    await put(monday, 2, 'taro:password1');

    const all = (await call('GET', '/dashboard')).body;
    expect([all.week_actual_h, all.week_misc_h]).toEqual([6, 3]);
    const groupHours = Object.fromEntries(all.groups.map((x: { key: string; week_actual_h: number }) => [x.key, x.week_actual_h]));
    expect(groupHours).toMatchObject({ [`g${g.id}`]: 2, none: 4 });
    const group = (await call('GET', `/dashboard?group_id=${g.id}`)).body;
    expect([group.week_actual_h, group.week_misc_h]).toEqual([2, 2]);
    const one = (await call('GET', `/dashboard?project_id=${p.id}`)).body;
    expect([one.week_actual_h, one.week_misc_h]).toEqual([3, 0]);
    expect((await call('GET', '/projects')).body[0].actual_h).toBe(3);
  });

  it('業務区分別の工数（期間指定）は、予定を期間に割り振り、実績と雑務を足す', async () => {
    const { p, t } = await project(); // 日付なしのタスク A に、monday に管理者が 3h
    const cat = (await call('POST', '/categories', { name: '設計' })).body;
    const m = (await call('POST', `/projects/${p.id}/milestones`, { name: 'M2' })).body;
    const add = async (body: object) => (await call('POST', `/milestones/${m.id}/tasks`, body)).body;
    const g = (await call('POST', '/groups', { name: '開発課' })).body;
    const taro = (await call('POST', '/users', { login_id: 'taro', name: '太郎', password: 'password1', group_id: g.id })).body;
    // 月〜金の5稼働日で 20h → 月・火の分は 8h
    const b = await add({ name: 'B', category_id: cat.id, assignee_id: taro.id, start_date: monday, due_date: addDays(monday, 4), estimate_h: 20 });
    await add({ name: '期間外', category_id: cat.id, start_date: addDays(monday, 2), due_date: addDays(monday, 3), estimate_h: 5 });
    await add({ name: '待ち', kind: 'wait', start_date: monday, due_date: monday });
    await call('PUT', '/worklogs', { task_id: b.id, work_date: monday, hours: 2 }, 'taro:password1');
    await call('PUT', '/worklogs', { task_id: t.id, work_date: addDays(monday, 2), hours: 7 });
    await put(monday, 1);
    await put(monday, 0.5, 'taro:password1');
    await put(addDays(monday, -1), 8);
    const { version } = (await call('GET', `/projects/${p.id}`)).body;
    expect((await call('PUT', `/projects/${p.id}`, { version, status: 'closed' })).status).toBe(200);

    const load = async (query = '') => {
      const { status, body } = await call('GET', `/dashboard/category-hours?from=${monday}&to=${addDays(monday, 1)}${query}`);
      expect(status).toBe(200);
      return [...body.categories.map((c: { name: string | null; estimate_h: number; actual_h: number; task_count: number }) => [c.name, c.estimate_h, c.actual_h, c.task_count]), body.misc_h];
    };
    expect(await load()).toEqual([['設計', 8, 2, 1], [null, 0, 3, 1], 1.5]);
    expect(await load(`&group_id=${g.id}`)).toEqual([['設計', 8, 2, 1], 0.5]);
    expect(await load('&group_id=none')).toEqual([[null, 0, 3, 1], 1]);
  });

  it('負荷画面の実績は全員分を返す。プロジェクトか業務区分で絞り込んだら雑務を外す', async () => {
    const { p, t } = await project();
    await call('POST', '/users', { login_id: 'taro', name: '太郎', password: 'password1' });
    const other = (await call('POST', '/tasks', { name: 'プロジェクトなし' })).body;
    await call('PUT', '/worklogs', { task_id: other.id, work_date: monday, hours: 2 }, 'taro:password1');
    await call('PUT', '/worklogs', { task_id: t.id, work_date: addDays(monday, 7), hours: 9 });
    await put(monday, 1, 'taro:password1');
    const load = async (query = '') => (await call('GET', `/workload/actuals?from=${monday}&to=${addDays(monday, 6)}${query}`)).body;
    const all = await load();
    expect(all.logs).toEqual([
      { user_id: 1, task_id: t.id, work_date: monday, hours: 3 },
      { user_id: 2, task_id: other.id, work_date: monday, hours: 2 },
      { user_id: 2, task_id: null, work_date: monday, hours: 1 },
    ]);
    expect(all.tasks.map((x: { name: string; project_name: string | null }) => [x.name, x.project_name]).sort()).toEqual([['A', 'PJ'], ['プロジェクトなし', null]]);
    expect((await load(`&project_id=${p.id}`)).logs).toHaveLength(1);
    expect((await load('&category_id=none')).logs.map((l: { task_id: number }) => l.task_id)).toEqual([t.id, other.id]);
  });

  it('Excel の実績工数に、行と列を足す。プロジェクトで絞り込んだときは出さない', async () => {
    const { p } = await project();
    await put(monday, 1);
    await put(addDays(monday, 1), 2);
    const load = async (query: string) => {
      const res = await app.request(`/api/export/worklogs.xlsx?${query}`, { headers: { Authorization: auth('admin:adminpass') } });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await res.arrayBuffer());
      return { list: wb.getWorksheet('実績一覧')!, pivot: wb.getWorksheet('担当者×プロジェクト')! };
    };
    const x = await load(`from=${monday}&to=${monday}&user_id=1`);
    expect([2, 3].map((r) => [x.list.getRow(r).getCell(3).value, x.list.getRow(r).getCell(7).value])).toEqual([['PJ', 3], [MISC_LABEL, 1]]);
    expect(x.list.rowCount).toBe(3);
    expect(x.pivot.getRow(1).values).toEqual([undefined, '担当者', 'PJ', MISC_LABEL, '合計']);
    expect(x.pivot.getRow(2).values).toEqual([undefined, '管理者', 3, 1, 4]);
    expect((await load(`project_id=${p.id}`)).list.rowCount).toBe(2);
  });

  it('雑務の記録があるユーザーは削除できない', async () => {
    const u = (await call('POST', '/users', { login_id: 'taro', name: '太郎', password: 'password1' })).body;
    await put(monday, 1, 'taro:password1');
    expect((await call('DELETE', `/users/${u.id}`)).status).toBe(400);
  });
});

describe('タスクの実績のメモ', () => {
  it('メモを送らずに時間だけ直すと、メモは残る。空のメモを送ると消える', async () => {
    const { t } = await project();
    const save = async (body: object) => (await call('PUT', '/worklogs', { task_id: t.id, work_date: monday, ...body })).body;
    expect(await save({ hours: 4 })).toMatchObject({ hours: 4, note: 'メモ' });
    expect(await save({ hours: 4, note: '' })).toMatchObject({ note: '' });
    expect((await call('PUT', '/worklogs', { task_id: t.id, work_date: addDays(monday, 1), hours: 1 })).body.note).toBe('');
  });
});
