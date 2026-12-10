import { Hono, type Context } from 'hono';
import ExcelJS from 'exceljs';
import { MISC_LABEL, NO_PROJECT_LABEL as NO_PROJECT, TASK_KIND_LABELS, TASK_STATUS_LABELS, todayString, type TaskStatus } from '@kanbankun/shared';
import type { AuthEnv } from '../auth.ts';
import { all, type DB } from '../db.ts';
import { queryTasks } from '../repo.ts';

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };

/** 実績工数の1行。その他雑務は project_name だけを持つ */
interface ExportLog {
  work_date: string;
  user_name: string;
  user_login: string;
  project_name: string;
  milestone_name: string;
  task_name: string;
  category_name: string | null;
  hours: number;
  note: string;
}

/** 見出し行の装飾・列幅・フィルタ・先頭行固定をまとめて設定する */
function setupSheet(ws: ExcelJS.Worksheet, columns: { header: string; key: string; width: number; numFmt?: string }[]) {
  ws.columns = columns.map(({ header, key, width }) => ({ header, key, width }));
  columns.forEach((c, i) => {
    if (c.numFmt) ws.getColumn(i + 1).numFmt = c.numFmt;
  });
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.fill = HEADER_FILL;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
}

async function send(c: Context, wb: ExcelJS.Workbook, name: string) {
  const buf = await wb.xlsx.writeBuffer();
  const filename = `${name}_${todayString()}.xlsx`;
  return c.body(new Uint8Array(buf as ArrayBuffer), 200, {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    // 日本語のファイル名は filename* で渡す（filename は古いブラウザ向けの英字名）
    'Content-Disposition': `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  });
}

/** Excel 出力。認証は画面と同じ Basic 認証（ブラウザのリンクからそのままダウンロードできる） */
export function exportRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  /** タスク一覧。絞り込み条件はタスク一覧 API と同じクエリ */
  app.get('/export/tasks.xlsx', async (c) => {
    const tasks = queryTasks(db, c.req.query());
    const wb = new ExcelJS.Workbook();
    wb.creator = c.get('user').name;
    const ws = wb.addWorksheet('タスク一覧');
    setupSheet(ws, [
      { header: 'プロジェクト', key: 'project', width: 24 },
      { header: 'マイルストーン', key: 'milestone', width: 18 },
      { header: 'タスク', key: 'name', width: 32 },
      { header: '種別', key: 'kind', width: 7 },
      { header: '待ち相手', key: 'waiting_for', width: 16 },
      { header: '状態', key: 'status', width: 8 },
      { header: '担当者', key: 'assignee', width: 12 },
      { header: '業務区分', key: 'category', width: 12 },
      { header: '開始日', key: 'start', width: 12 },
      { header: '期限', key: 'due', width: 12 },
      { header: '進捗(%)', key: 'progress', width: 9 },
      { header: '予定工数(h)', key: 'estimate', width: 11, numFmt: '0.0' },
      { header: '実績工数(h)', key: 'actual', width: 11, numFmt: '0.0' },
      { header: '最終更新者', key: 'updated_by', width: 12 },
      { header: '最終更新日時', key: 'updated_at', width: 18 },
    ]);
    for (const t of tasks) {
      ws.addRow({
        project: t.project_name ?? NO_PROJECT,
        milestone: t.milestone_name ?? '',
        name: t.name,
        kind: TASK_KIND_LABELS[t.kind],
        waiting_for: t.waiting_for,
        status: TASK_STATUS_LABELS[t.status as TaskStatus],
        assignee: t.assignee_name ?? '',
        category: t.category_name ?? '',
        start: t.start_date ?? '',
        due: t.due_date ?? '',
        progress: t.kind === 'wait' ? null : t.status === 'done' ? 100 : t.progress,
        estimate: t.estimate_h,
        actual: t.kind === 'wait' ? null : t.actual_h,
        updated_by: t.updated_by_name ?? '',
        updated_at: t.updated_at,
      });
    }
    return send(c, wb, 'タスク一覧');
  });

  /** 実績工数。?from=&to=（必須ではない）&user_id=&project_id= */
  app.get('/export/worklogs.xlsx', async (c) => {
    const q = c.req.query();
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.from) {
      where.push('w.work_date >= ?');
      params.push(q.from);
    }
    if (q.to) {
      where.push('w.work_date <= ?');
      params.push(q.to);
    }
    if (q.user_id) {
      where.push('w.user_id = ?');
      params.push(Number(q.user_id));
    }
    // その他雑務はプロジェクトに結び付かないので、プロジェクトで絞り込んだときは出さない
    const misc = q.project_id
      ? []
      : all<{ work_date: string; user_name: string; user_login: string; hours: number }>(
          db,
          `SELECT w.work_date, u.name AS user_name, u.login_id AS user_login, w.hours FROM misc_logs w JOIN users u ON u.id = w.user_id
           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
          ...params,
        );
    if (q.project_id === 'none') where.push('t.milestone_id IS NULL');
    else if (q.project_id) {
      where.push('p.id = ?');
      params.push(Number(q.project_id));
    }
    const taskLogs = all<ExportLog>(
      db,
      `SELECT w.*, u.name AS user_name, u.login_id AS user_login, t.name AS task_name, COALESCE(m.name, '') AS milestone_name, p.id AS project_id, COALESCE(p.name, '${NO_PROJECT}') AS project_name,
         c.name AS category_name
       FROM work_logs w
       JOIN users u ON u.id = w.user_id
       JOIN tasks t ON t.id = w.task_id
       LEFT JOIN milestones m ON m.id = t.milestone_id
       LEFT JOIN projects p ON p.id = m.project_id
       LEFT JOIN categories c ON c.id = t.category_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY w.work_date, u.login_id, p.id, t.id`,
      ...params,
    );
    // 日付・担当者の順に、その人のその日のタスクの後ろへその他雑務を並べる（sort は同順位の並びを保つ）
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    const logs: ExportLog[] = [
      ...taskLogs,
      ...misc.map((m) => ({ ...m, project_name: MISC_LABEL, milestone_name: '', task_name: '', category_name: null, note: '' })),
    ].sort((a, b) => cmp(a.work_date, b.work_date) || cmp(a.user_login, b.user_login));

    const wb = new ExcelJS.Workbook();
    wb.creator = c.get('user').name;

    const ws = wb.addWorksheet('実績一覧');
    setupSheet(ws, [
      { header: '日付', key: 'date', width: 12 },
      { header: '担当者', key: 'user', width: 12 },
      { header: 'プロジェクト', key: 'project', width: 24 },
      { header: 'マイルストーン', key: 'milestone', width: 18 },
      { header: 'タスク', key: 'task', width: 32 },
      { header: '業務区分', key: 'category', width: 12 },
      { header: '時間(h)', key: 'hours', width: 9, numFmt: '0.00' },
      { header: 'メモ', key: 'note', width: 30 },
    ]);
    for (const l of logs) {
      ws.addRow({
        date: l.work_date,
        user: l.user_name,
        project: l.project_name,
        milestone: l.milestone_name,
        task: l.task_name,
        category: l.category_name ?? '',
        hours: l.hours,
        note: l.note,
      });
    }

    // 集計: 担当者 × プロジェクトの合計時間
    const users = [...new Set([...logs].sort((a, b) => cmp(a.user_login, b.user_login)).map((l) => l.user_name))];
    const projects = [...new Set([...taskLogs.map((l) => l.project_name), ...(misc.length ? [MISC_LABEL] : [])])];
    const sum = new Map<string, number>();
    for (const l of logs) sum.set(`${l.user_name}\t${l.project_name}`, (sum.get(`${l.user_name}\t${l.project_name}`) ?? 0) + l.hours);
    const ps = wb.addWorksheet('担当者×プロジェクト');
    setupSheet(ps, [
      { header: '担当者', key: 'user', width: 12 },
      ...projects.map((p, i) => ({ header: p, key: `p${i}`, width: Math.max(10, Math.min(24, p.length * 2)), numFmt: '0.0' })),
      { header: '合計', key: 'total', width: 10, numFmt: '0.0' },
    ]);
    for (const u of users) {
      const row: Record<string, unknown> = { user: u };
      let total = 0;
      projects.forEach((p, i) => {
        const h = sum.get(`${u}\t${p}`) ?? 0;
        row[`p${i}`] = h || null;
        total += h;
      });
      row.total = total;
      ps.addRow(row);
    }
    if (users.length) {
      const last = ps.addRow({ user: '合計' });
      last.font = { bold: true };
      projects.forEach((p, i) => {
        last.getCell(`p${i}`).value = logs.filter((l) => l.project_name === p).reduce((s, l) => s + l.hours, 0);
      });
      last.getCell('total').value = logs.reduce((s, l) => s + l.hours, 0);
    }

    return send(c, wb, '実績工数');
  });

  return app;
}
