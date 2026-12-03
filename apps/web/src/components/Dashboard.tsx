import { Link } from 'react-router';
import { NO_PROJECT_LABEL, type DashboardData, type ProjectSummary } from '@sps/shared';
import { CategoryChip, fmtDate, fmtH, WaitBadge } from './ui.tsx';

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

export function KpiTiles({ projects, data }: { projects: ProjectSummary[]; data: DashboardData }) {
  const active = projects.filter((p) => p.status === 'active');
  const behind = active.filter(isBehind);
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
      <Tile label="進行中のプロジェクト" value={`${active.length}`} sub={`保留 ${projects.filter((p) => p.status === 'on_hold').length}件`} />
      <Tile label="予定より遅れているプロジェクト" value={`${behind.length}`} sub="予定進捗より10ポイント以上遅れ" alert={behind.length > 0} />
      <Tile label="期限を過ぎた未完了タスク" value={`${data.overdue_tasks.length}`} sub="待ちタスクを含む" alert={data.overdue_tasks.length > 0} />
      <Tile label="今週の実績工数（全員）" value={fmtH(data.week_actual_h)} />
    </div>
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

/** 業務区分別の予定・実績工数。表に横棒を添える（値は文字でも出す） */
export function CategoryHours({ data }: { data: DashboardData }) {
  const max = Math.max(1, ...data.categories.flatMap((c) => [c.estimate_h, c.actual_h]));
  const bar = (h: number, color: string, label: string) => (
    <div className="flex h-2.5 items-center" title={`${label} ${fmtH(h)}`}>
      <div className="h-1.5 rounded-r" style={{ width: `${(h / max) * 100}%`, minWidth: h > 0 ? 2 : 0, background: color }} />
    </div>
  );
  return (
    <section className="card p-4">
      <div className="mb-2 flex items-center gap-4">
        <h2 className="font-semibold">業務区分別の工数</h2>
        <span className="ml-auto flex items-center gap-3 text-xs text-slate-600">
          <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-4 rounded" style={{ background: VIZ.series1 }} />予定</span>
          <span className="flex items-center gap-1"><span className="inline-block h-1.5 w-4 rounded" style={{ background: VIZ.series2 }} />実績</span>
        </span>
      </div>
      <table className="w-full">
        <thead>
          <tr>
            <th className="th">業務区分</th>
            <th className="th w-1/2" />
            <th className="th text-right">予定</th>
            <th className="th text-right">実績</th>
            <th className="th text-right">タスク</th>
          </tr>
        </thead>
        <tbody>
          {data.categories.map((c) => (
            <tr key={c.category_id ?? 'none'}>
              <td className="td">{c.name ? <CategoryChip name={c.name} color={c.color} /> : <span className="text-xs text-slate-500">区分なし</span>}</td>
              <td className="td py-1">
                {bar(c.estimate_h, VIZ.series1, '予定')}
                {bar(c.actual_h, VIZ.series2, '実績')}
              </td>
              <td className="td text-right tabular-nums">{fmtH(c.estimate_h)}</td>
              <td className="td text-right tabular-nums">{fmtH(c.actual_h)}</td>
              <td className="td text-right tabular-nums">{c.task_count}</td>
            </tr>
          ))}
          {data.categories.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={5}>作業タスクがありません</td></tr>}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">作業タスクのみ。実績は記録された全期間の合計です。</p>
    </section>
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
        <Link className="mt-2 inline-block text-sm text-blue-700 hover:underline" to="/tasks?status=todo,doing,hold">
          ほか {data.overdue_tasks.length - 15}件をタスク一覧で見る
        </Link>
      )}
    </section>
  );
}
