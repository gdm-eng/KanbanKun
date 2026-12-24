import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { addDays, addMonths, MISC_LABEL, NO_PROJECT_LABEL, OPEN_TASK_STATUS_QUERY, todayString, type CategoryHours as CategoryHoursData, type DashboardData, type ProjectSummary } from '@kanbankun/shared';
import { get } from '../api.ts';
import { CategoryChip, fmtDate, fmtH, Loading, WaitBadge } from './ui.tsx';

// データ表示用の色（可視化ガイドの既定パレット）。系列: 1=青 2=橙。状態色は系列と別に固定。
export const VIZ = {
  series1: '#2a78d6',
  series2: '#eb6834',
  critical: '#d03b3b',
} as const;

/** 予定進捗より10ポイント以上遅れているか（ProgressBar と同じ基準） */
export const isBehind = (p: Pick<ProjectSummary, 'progress' | 'planned_progress'>) =>
  p.progress != null && p.planned_progress != null && p.progress + 10 < p.planned_progress;

function Tile({ label, value, sub, alert }: { label: string; value: string; sub?: string; alert?: boolean }) {
  return (
    <div className="card px-4 py-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums text-slate-900">{value}</span>
        {alert && (
          <span className="text-xs font-semibold" style={{ color: VIZ.critical }}>
            ▲ 要確認
          </span>
        )}
      </div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function KpiTiles({ projects, data, groupName }: { projects: ProjectSummary[]; data: DashboardData; groupName?: string | null }) {
  const active = projects.filter((p) => p.status === 'active');
  const behind = active.filter(isBehind);
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
      <Tile label="進行中のプロジェクト" value={`${active.length}`} sub={`保留 ${projects.filter((p) => p.status === 'on_hold').length}件`} />
      <Tile label="予定より遅れているプロジェクト" value={`${behind.length}`} sub="予定進捗より10ポイント以上遅れ" alert={behind.length > 0} />
      <Tile label="期限を過ぎた未完了タスク" value={`${data.overdue_tasks.length}`} sub="待ちタスクを含む" alert={data.overdue_tasks.length > 0} />
      <Tile label={`今週の実績工数（${groupName ?? '全員'}）`} value={fmtH(data.week_actual_h)} sub={data.week_misc_h > 0 ? `うち${MISC_LABEL} ${fmtH(data.week_misc_h)}` : undefined} />
    </div>
  );
}

/**
 * グループ別の状況。行をクリックするとそのグループで絞り込む（もう一度で解除）。
 * selected は絞り込み中の group_id（'none' はグループなし・未割当）
 */
export function GroupStatus({ data, selected, onSelect }: { data: DashboardData; selected: string; onSelect: (groupId: string) => void }) {
  return (
    <section className="card mt-4 overflow-x-auto p-4">
      <h2 className="mb-2 font-semibold">グループ別の状況</h2>
      <table className="w-full min-w-[700px]">
        <thead>
          <tr>
            <th className="th">グループ</th>
            <th className="th text-right">メンバー</th>
            <th className="th text-right">未完了タスク</th>
            <th className="th text-right">期限超過</th>
            <th className="th text-right">残りの予定工数</th>
            <th className="th">今週の実績 / 稼働上限</th>
          </tr>
        </thead>
        <tbody>
          {data.groups.map((g) => {
            // 未割当は「グループなし」の絞り込みに含まれる
            const id = g.group_id === null ? 'none' : String(g.group_id);
            const active = selected === id;
            const ratio = g.week_capacity_h > 0 ? g.week_actual_h / g.week_capacity_h : 0;
            return (
              <tr key={g.key} className={`cursor-pointer ${active ? 'bg-blue-50' : 'hover:bg-slate-50'}`} onClick={() => onSelect(id)}>
                <td className="td">
                  <span className="flex items-center gap-2 font-medium">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ background: g.color ?? '#cbd5e1' }} />
                    {g.name}
                  </span>
                </td>
                <td className="td text-right tabular-nums">{g.key === 'unassigned' ? '—' : `${g.member_count}人`}</td>
                <td className="td text-right tabular-nums">{g.open_count}</td>
                <td className="td text-right tabular-nums" style={g.overdue_count ? { color: VIZ.critical, fontWeight: 600 } : undefined}>
                  {g.overdue_count || <span className="text-slate-400">0</span>}
                </td>
                <td className="td text-right tabular-nums">{fmtH(g.open_estimate_h)}</td>
                <td className="td">
                  {g.week_capacity_h > 0 ? (
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-28 overflow-hidden rounded bg-slate-100" title={`${Math.round(ratio * 100)}%`}>
                        <div className="h-full rounded" style={{ width: `${Math.min(1, ratio) * 100}%`, background: VIZ.series2 }} />
                      </div>
                      <span className="whitespace-nowrap text-xs tabular-nums text-slate-600">
                        {fmtH(g.week_actual_h)} / {fmtH(g.week_capacity_h)}
                      </span>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">行をクリックすると、そのグループで絞り込みます（もう一度クリックで解除）。タスクのグループは担当者の今の所属で決まります。</p>
    </section>
  );
}

/** 予定進捗との差（ポイント）。遅れはアイコンと文字でも示す */
export function ScheduleDiff({ p }: { p: ProjectSummary }) {
  if (p.progress == null || p.planned_progress == null) return <span className="text-slate-400">—</span>;
  const diff = Math.round(p.progress - p.planned_progress);
  return (
    <span className="whitespace-nowrap tabular-nums">
      {diff > 0 ? `+${diff}` : diff}pt
      {isBehind(p) && (
        <span className="ml-1.5 text-xs font-semibold" style={{ color: VIZ.critical }}>
          ▼ 遅れ
        </span>
      )}
    </span>
  );
}

/** 業務区分別の工数の期間 */
type HoursPeriod = 'all' | 'this' | 'last';
const HOURS_PERIOD_LABELS: Record<HoursPeriod, string> = { all: '全期間', this: '今月', last: '先月' };
const HOURS_PERIOD_KEY = 'dashboardHoursPeriod';

/** 期間の選択。ブラウザに覚えておく */
function useHoursPeriod() {
  const [v, setV] = useState<HoursPeriod>(() => {
    try {
      const s = localStorage.getItem(HOURS_PERIOD_KEY);
      return s === 'this' || s === 'last' ? s : 'all';
    } catch {
      return 'all';
    }
  });
  const change = (x: HoursPeriod) => {
    setV(x);
    try {
      localStorage.setItem(HOURS_PERIOD_KEY, x);
    } catch {
      /* 保存できなくても動作に影響しない */
    }
  };
  return [v, change] as const;
}

/** 業務区分別の工数。groupId はダッシュボードの絞り込み（空なら全グループ） */
export function CategoryHours({ data, groupId }: { data: DashboardData; groupId: string }) {
  const [period, setPeriod] = useHoursPeriod();
  return (
    <section className="card p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">業務区分別の工数</h2>
        <div className="ml-auto inline-flex overflow-hidden rounded-md border border-slate-300">
          {(Object.keys(HOURS_PERIOD_LABELS) as HoursPeriod[]).map((x) => (
            <button
              key={x}
              className={`px-2 py-1 text-xs ${period === x ? 'bg-slate-700 text-white' : 'bg-white hover:bg-slate-100'}`}
              aria-pressed={period === x}
              onClick={() => setPeriod(x)}
            >
              {HOURS_PERIOD_LABELS[x]}
            </button>
          ))}
        </div>
      </div>
      {period === 'all' ? <HoursTable data={data} note={`完了以外のプロジェクトの作業タスクのみ。実績は記録された全期間の合計です。${MISC_LABEL}は「今月」「先月」に出ます。`} /> : <MonthHours from={addMonths(todayString(), period === 'this' ? 0 : -1)} groupId={groupId} />}
    </section>
  );
}

/** 1か月分の工数 */
function MonthHours({ from, groupId }: { from: string; groupId: string }) {
  const to = addDays(addMonths(from, 1), -1);
  const q = useQuery({
    queryKey: ['dashboard', 'category-hours', from, groupId],
    queryFn: () => get<CategoryHoursData>(`/dashboard/category-hours?from=${from}&to=${to}${groupId ? `&group_id=${groupId}` : ''}`),
  });
  if (!q.data) return <Loading q={q} />;
  return (
    <HoursTable
      data={q.data}
      note={`${fmtDate(from)}〜${fmtDate(to)} の分（完了したプロジェクトを含む）。予定は、予定工数を開始日〜期限の稼働日に割り振ったうちの、この月の分です。日付のないタスクの予定は入りません。`}
    />
  );
}

/** 業務区分別の予定・実績工数。表に横棒を添える（値は文字でも出す）。misc_h があれば、最後の行にその他雑務を出す（予定とタスクはない） */
function HoursTable({ data, note }: { data: Pick<CategoryHoursData, 'categories'> & Partial<CategoryHoursData>; note: string }) {
  const max = Math.max(1, data.misc_h ?? 0, ...data.categories.flatMap((c) => [c.estimate_h, c.actual_h]));
  const bar = (h: number, color: string, label: string) => (
    <div className="flex h-2.5 items-center" title={`${label} ${fmtH(h)}`}>
      <div className="h-1.5 rounded-r" style={{ width: `${(h / max) * 100}%`, minWidth: h > 0 ? 2 : 0, background: color }} />
    </div>
  );
  return (
    <>
      <div className="mb-2 flex items-center justify-end gap-3 text-xs text-slate-600">
        <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-4 rounded" style={{ background: VIZ.series1 }} />予定</span>
        <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-4 rounded" style={{ background: VIZ.series2 }} />実績</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th whitespace-nowrap">業務区分</th>
              <th className="th w-full" />
              <th className="th text-right whitespace-nowrap">予定</th>
              <th className="th text-right whitespace-nowrap">実績</th>
              <th className="th text-right whitespace-nowrap">タスク</th>
            </tr>
          </thead>
          <tbody>
            {data.categories.map((c) => (
              <tr key={c.category_id ?? 'none'}>
                <td className="td whitespace-nowrap">{c.name ? <CategoryChip name={c.name} color={c.color} /> : <span className="text-xs text-slate-500">区分なし</span>}</td>
                <td className="td py-1">
                  {bar(c.estimate_h, VIZ.series1, '予定')}
                  {bar(c.actual_h, VIZ.series2, '実績')}
                </td>
                <td className="td text-right tabular-nums">{fmtH(c.estimate_h)}</td>
                <td className="td text-right tabular-nums">{fmtH(c.actual_h)}</td>
                <td className="td text-right tabular-nums">{c.task_count}</td>
              </tr>
            ))}
            {data.misc_h !== undefined && (
              <tr>
                <td className="td text-xs whitespace-nowrap text-slate-600">{MISC_LABEL}</td>
                <td className="td py-1">{bar(data.misc_h, VIZ.series2, '実績')}</td>
                <td className="td text-right text-slate-400">—</td>
                <td className="td text-right tabular-nums">{fmtH(data.misc_h)}</td>
                <td className="td text-right text-slate-400">—</td>
              </tr>
            )}
            {data.misc_h === undefined && data.categories.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={5}>作業タスクがありません</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">{note}</p>
    </>
  );
}

export function UpcomingMilestones({ data }: { data: DashboardData }) {
  return (
    <section className="card p-4">
      <h2 className="mb-2 font-semibold">30日以内のマイルストーン</h2>
      <ul className="divide-y divide-slate-100">
        {data.upcoming_milestones.map((m) => (
          <li key={m.id} className="flex items-center gap-2 py-1.5 text-sm">
            <span className="text-amber-500">◆</span>
            <span className="w-12 tabular-nums text-slate-600">{fmtDate(m.due_date)}</span>
            <Link className="text-blue-700 hover:underline" to={`/projects/${m.project_id}`}>{m.project_name}</Link>
            <span className="text-slate-400">/</span>
            <span>{m.name}</span>
            <span className="ml-auto text-xs text-slate-500">未完了 {m.open_tasks}</span>
          </li>
        ))}
        {data.upcoming_milestones.length === 0 && <li className="py-1.5 text-sm text-slate-400">ありません</li>}
      </ul>
    </section>
  );
}

export function OverdueTasks({ data }: { data: DashboardData }) {
  return (
    <section className="card p-4">
      <h2 className="mb-2 font-semibold">期限を過ぎた未完了タスク</h2>
      <ul className="divide-y divide-slate-100">
        {data.overdue_tasks.slice(0, 15).map((t) => (
          <li key={t.id} className="flex items-center gap-2 py-1.5 text-sm">
            <span className="w-12 font-semibold tabular-nums" style={{ color: VIZ.critical }}>{fmtDate(t.due_date)}</span>
            {t.kind === 'wait' && <WaitBadge />}
            {t.project_id === null ? <span className="truncate">{t.name}</span> : <Link className="truncate hover:underline" to={`/projects/${t.project_id}`}>{t.name}</Link>}
            <span className="truncate text-xs text-slate-500">{t.project_name ?? NO_PROJECT_LABEL}</span>
            <span className="ml-auto shrink-0 text-xs text-slate-600">{t.assignee_name ?? '未割当'}</span>
          </li>
        ))}
        {data.overdue_tasks.length === 0 && <li className="py-1.5 text-sm text-slate-400">ありません</li>}
      </ul>
      {data.overdue_tasks.length > 15 && (
        <Link className="mt-2 inline-block text-sm text-blue-700 hover:underline" to={`/tasks?status=${OPEN_TASK_STATUS_QUERY}`}>
          ほか {data.overdue_tasks.length - 15}件をタスク一覧で見る
        </Link>
      )}
    </section>
  );
}
