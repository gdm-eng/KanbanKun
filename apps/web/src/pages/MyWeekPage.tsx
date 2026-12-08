import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { addDays, MISC_LABEL, NO_PROJECT_LABEL, dayOfWeek, startOfWeek, todayString, type MiscLog, type TaskRow, type WorkLog } from '@kanbankun/shared';
import { api, get, useMe } from '../api.ts';
import { fmtDate, fmtH, Loading } from '../components/ui.tsx';

const DOW = ['日', '月', '火', '水', '木', '金', '土'];

interface Row {
  task_id: number;
  task_name: string;
  project_name: string;
}

/** 自分の1週間の実績工数を、タスク×日の表で入力する。最後の行は、タスクに結び付かないその他雑務 */
export function MyWeekPage() {
  const me = useMe();
  const [week, setWeek] = useState(startOfWeek(todayString()));
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const to = days[6]!;

  const myTasks = useQuery({
    queryKey: ['tasks', 'mine-open', me.data?.id],
    queryFn: () => get<TaskRow[]>(`/tasks?assignee_id=${me.data!.id}&kind=work&status=todo,doing,hold`),
    enabled: !!me.data,
  });
  const logs = useQuery({
    queryKey: ['worklogs', 'me', week],
    queryFn: () => get<WorkLog[]>(`/worklogs?user_id=me&from=${week}&to=${to}`),
  });

  const misc = useQuery({
    queryKey: ['misc-logs', 'me', week],
    queryFn: () => get<MiscLog[]>(`/misc-logs?from=${week}&to=${to}`),
  });
  const miscMap = new Map((misc.data ?? []).map((l) => [l.work_date, l.hours]));

  // 行: 自分の未完了タスク ＋ この週に記録があるタスク（他人のタスクや完了済みも含む）
  const rows = new Map<number, Row>();
  for (const t of myTasks.data ?? []) rows.set(t.id, { task_id: t.id, task_name: t.name, project_name: t.project_name ?? NO_PROJECT_LABEL });
  for (const l of logs.data ?? []) {
    if (!rows.has(l.task_id)) rows.set(l.task_id, { task_id: l.task_id, task_name: l.task_name ?? '', project_name: l.project_name ?? NO_PROJECT_LABEL });
  }
  const logMap = new Map((logs.data ?? []).map((l) => [`${l.task_id}|${l.work_date}`, l.hours]));
  const dayTotal = (d: string) => (logs.data ?? []).filter((l) => l.work_date === d).reduce((s, l) => s + l.hours, 0) + (miscMap.get(d) ?? 0);
  const capacity = me.data?.daily_capacity_h ?? 8;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="mr-4 text-lg font-bold">実績入力（自分）</h1>
        <button className="btn btn-sm" onClick={() => setWeek(addDays(week, -7))}>◀ 前週</button>
        <span className="text-sm font-medium tabular-nums">{week} 〜 {to}</span>
        <button className="btn btn-sm" onClick={() => setWeek(addDays(week, 7))}>次週 ▶</button>
        <button className="btn btn-sm" onClick={() => setWeek(startOfWeek(todayString()))}>今週</button>
      </div>
      <p className="mb-3 text-sm text-slate-600">セルに時間を入れて、欄の外をクリックすると保存されます。空にすると削除されます。セルを選んでホイールを回すと{WHEEL_STEP_H}時間ずつ増減します。会議や事務など、タスクにない仕事の時間は「{MISC_LABEL}」に入れます。</p>
      <Loading q={logs} />
      <Loading q={misc} />
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[900px]">
          <thead>
            <tr>
              <th className="th">タスク</th>
              {days.map((d) => (
                <th key={d} className={`th w-20 text-center ${dayOfWeek(d) % 6 === 0 ? 'bg-slate-100 text-slate-400' : ''}`}>
                  {fmtDate(d)}({DOW[dayOfWeek(d)]})
                </th>
              ))}
              <th className="th w-20 text-right">計</th>
            </tr>
          </thead>
          <tbody>
            {[...rows.values()].map((r) => (
              <tr key={r.task_id}>
                <td className="td">
                  <div className="text-xs text-slate-500">{r.project_name}</div>
                  {r.task_name}
                </td>
                {days.map((d) => (
                  <td key={d} className={`td p-1 ${dayOfWeek(d) % 6 === 0 ? 'bg-slate-50' : ''}`}>
                    <HourCell key={`${r.task_id}|${d}|${logMap.get(`${r.task_id}|${d}`) ?? ''}`} path="/worklogs" body={{ task_id: r.task_id }} label={r.task_name} date={d} saved={logMap.get(`${r.task_id}|${d}`)} />
                  </td>
                ))}
                <td className="td text-right tabular-nums">{fmtH(days.reduce((s, d) => s + (logMap.get(`${r.task_id}|${d}`) ?? 0), 0))}</td>
              </tr>
            ))}
            {rows.size === 0 && (
              <tr><td className="td text-center text-slate-400" colSpan={9}>担当している未完了の作業タスクがありません</td></tr>
            )}
            <tr>
              <td className="td">{MISC_LABEL}</td>
              {days.map((d) => (
                <td key={d} className={`td p-1 ${dayOfWeek(d) % 6 === 0 ? 'bg-slate-50' : ''}`}>
                  <HourCell key={`${d}|${miscMap.get(d) ?? ''}`} path="/misc-logs" label={MISC_LABEL} date={d} saved={miscMap.get(d)} />
                </td>
              ))}
              <td className="td text-right tabular-nums">{fmtH(days.reduce((s, d) => s + (miscMap.get(d) ?? 0), 0))}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td className="td font-semibold">日計</td>
              {days.map((d) => {
                const total = dayTotal(d);
                return (
                  <td key={d} className={`td text-center font-semibold tabular-nums ${total > capacity ? 'text-red-600' : ''}`}>
                    {total ? fmtH(total) : ''}
                  </td>
                );
              })}
              <td className="td text-right font-semibold tabular-nums">{fmtH(days.reduce((s, d) => s + dayTotal(d), 0))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

/** ホイール1目盛りで増減する時間 */
const WHEEL_STEP_H = 0.25;

/** 1日分の時間の入力欄。path へ body・日付・時間を PUT する */
function HourCell({ path, body, label, date, saved }: { path: string; body?: object; label: string; date: string; saved: number | undefined }) {
  const [v, setV] = useState(saved?.toString() ?? '');
  // 選択中のセルの上でホイールを回すと、WHEEL_STEP_H 時間ずつ増減する（上で増、下で減）。
  // 選択していないセルではふつうにページがスクロールする。
  // React の onWheel は preventDefault できない（passive）ので、直接登録する。
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // タッチパッドは細かい量で何度も届くので、ためてから1目盛りとして扱う
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      if (document.activeElement !== el || e.deltaY === 0) return;
      e.preventDefault();
      acc += e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * 100;
      if (Math.abs(acc) < 50) return;
      // ふつうのマウスは1目盛り約100。まとめて届いたときはその分だけ動かす
      const delta = Math.sign(-acc) * Math.max(1, Math.round(Math.abs(acc) / 100)) * WHEEL_STEP_H;
      acc = 0;
      setV((cur) => {
        const n = cur.trim() === '' ? 0 : Number(cur);
        const base = Number.isNaN(n) ? 0 : n;
        const next = Math.min(24, Math.max(0, Math.round((base + delta) / WHEEL_STEP_H) * WHEEL_STEP_H));
        return next === 0 ? '' : String(next);
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const save = useMutation({ mutationFn: (hours: number) => api('PUT', path, { ...body, work_date: date, hours }) });
  const commit = () => {
    const hours = v.trim() === '' ? 0 : Number(v);
    if (Number.isNaN(hours) || hours < 0 || hours > 24) {
      alert('0〜24 の数値を入れてください');
      setV(saved?.toString() ?? '');
      return;
    }
    if (hours !== (saved ?? 0)) save.mutate(hours);
  };
  return (
    <input
      ref={ref}
      className={`input text-center tabular-nums ${save.isPending ? 'bg-blue-50' : ''}`}
      inputMode="decimal"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      aria-label={`${label} ${date} の実績時間`}
    />
  );
}
