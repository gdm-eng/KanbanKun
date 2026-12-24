import { useEffect, useRef, useState, type RefObject } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { addDays, MISC_LABEL, NO_PROJECT_LABEL, dayOfWeek, startOfWeek, TASK_STATUS_LABELS, TASK_STATUSES, todayString, type LastWorkNote, type MiscLog, type TaskRow, type TaskStatus, type WorkLog } from '@kanbankun/shared';
import { api, get, useMe } from '../api.ts';
import { fmtDate, fmtH, Loading, STATUS_COLORS } from '../components/ui.tsx';

/**
 * タスクごとの tbody（時間の行と、その下のメモの行）に付ける。
 * 入力中の行を青くして、どのタスクの欄か分かるようにする。
 * マウスを置いた行の灰色は、どの行にも入力していないときだけ出す（入力中の行の青を消さないように）。
 */
const ROW = 'focus-within:bg-blue-100 group-[:not(:focus-within)]:hover:bg-slate-100';
/** 土日の列。行の色が透けるように、半透明にする */
const WEEKEND = 'bg-slate-500/5';

const DOW = ['日', '月', '火', '水', '木', '金', '土'];

interface Row {
  task_id: number;
  task_name: string;
  project_name: string;
  status: TaskStatus;
  /** 完了は 100 とする */
  progress: number;
  version: number;
}

/** 自分の1週間の実績工数を、タスク×日の表で入力する。最後の行は、タスクに結び付かないその他雑務 */
export function MyWeekPage() {
  const me = useMe();
  const [week, setWeek] = useState(startOfWeek(todayString()));
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const to = days[6]!;

  const myTasks = useQuery({
    queryKey: ['tasks', 'mine', me.data?.id, week],
    queryFn: () => get<TaskRow[]>(`/tasks?assignee_id=${me.data!.id}&kind=work&done_since=${week}`),
    enabled: !!me.data,
    placeholderData: keepPreviousData,
  });
  const logs = useQuery({
    queryKey: ['worklogs', 'me', week],
    queryFn: () => get<WorkLog[]>(`/worklogs?user_id=me&from=${week}&to=${to}`),
  });

  const misc = useQuery({
    queryKey: ['misc-logs', 'me', week],
    queryFn: () => get<MiscLog[]>(`/misc-logs?from=${week}&to=${to}`),
  });
  // 前回のメモ: 今日より前（過ぎた週を見ているときは、その週より前）に書いた最後のもの
  const before = to < todayString() ? week : todayString();
  const lastNotes = useQuery({
    queryKey: ['worklogs', 'last-notes', before],
    queryFn: () => get<LastWorkNote[]>(`/worklogs/last-notes?before=${before}`),
  });
  const lastNoteMap = new Map((lastNotes.data ?? []).map((n) => [n.task_id, n]));
  // メモ欄を開いているところ。時間とメモの欄（data-note-zone）からフォーカスが外れたら閉じる
  const [active, setActive] = useState<{ taskId: number; date: string } | null>(null);
  const afterRelease = useAfterRelease();
  const closeIfLeft = () =>
    afterRelease(() => {
      if (!document.activeElement?.closest('[data-note-zone]')) setActive(null);
    });
  const noteRef = useRef<HTMLInputElement>(null);
  const miscMap = new Map((misc.data ?? []).map((l) => [l.work_date, l.hours]));

  // 行: 自分の未完了タスク ＋ この週に記録があるタスク（他人のタスクや完了済みも含む）。
  // 表示中の週か今日に完了したタスクも残す（ここで完了にしたとたんに、行が消えて時間を入れられなくならないように）
  const showDone = (t: TaskRow) => {
    const d = t.completed_at?.slice(0, 10);
    return !!d && ((d >= week && d <= to) || d === todayString());
  };
  const rows = new Map<number, Row>();
  const addRow = (id: number, name: string, project: string | null | undefined, status: TaskStatus, progress: number, version: number) =>
    rows.set(id, { task_id: id, task_name: name, project_name: project ?? NO_PROJECT_LABEL, status, progress: status === 'done' ? 100 : progress, version });
  for (const t of myTasks.data ?? []) if (t.status !== 'done' || showDone(t)) addRow(t.id, t.name, t.project_name, t.status, t.progress, t.version);
  for (const l of logs.data ?? []) {
    if (!rows.has(l.task_id)) addRow(l.task_id, l.task_name ?? '', l.project_name, l.task_status ?? 'todo', l.task_progress ?? 0, l.task_version ?? 0);
  }
  const logMap = new Map((logs.data ?? []).map((l) => [`${l.task_id}|${l.work_date}`, l.hours]));
  const noteMap = new Map((logs.data ?? []).map((l) => [`${l.task_id}|${l.work_date}`, l.note]));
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
      <p className="mb-3 text-sm text-slate-600">セルに時間を入れて、欄の外をクリックすると保存されます。空にすると削除されます。セルを選んでホイールを回すと{WHEEL_STEP_H}時間ずつ増減します。会議や事務など、タスクにない仕事の時間は「{MISC_LABEL}」に入れます。状態と進捗もここで変えられます。時間の欄を選ぶと、その日にどこまでやったかのメモを書けます。</p>
      <Loading q={logs} />
      <Loading q={misc} />
      {/* 日の列は、数字が入るだけの幅にそろえて詰める（広げると、枠が大きく離れて見える）。余った幅は、計の右の空の列に取らせる（タスク名と入力欄を離さないため） */}
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[36rem] table-fixed group">
          <thead>
            <tr>
              {/* 狭い画面では、プロジェクト・状態・進捗を列にせず、タスク名と同じ欄に出す */}
              <th className="th w-[13%] max-xl:hidden">プロジェクト</th>
              <th className="th xl:w-[16%]">タスク</th>
              <th className="th w-24 px-1 text-center max-lg:hidden">状態</th>
              {/* 進捗と工数を取り違えないように、右をあける */}
              <th className="th w-28 pl-1 pr-8 text-center max-lg:hidden">進捗</th>
              {days.map((d) => (
                <th key={d} className={`th w-14 px-0.5 text-center leading-tight lg:w-12 xl:w-14 ${dayOfWeek(d) % 6 === 0 ? 'bg-slate-100 text-slate-400' : ''}`}>
                  <div>{DOW[dayOfWeek(d)]}</div>
                  <div className="font-normal tabular-nums">{fmtDate(d)}</div>
                </th>
              ))}
              <th className="th w-20 text-right">計</th>
              <th className="th max-xl:hidden" aria-hidden />
            </tr>
          </thead>
          {[...rows.values()].map((r) => {
            const last = lastNoteMap.get(r.task_id);
            const noteDate = active?.taskId === r.task_id && days.includes(active.date) ? active.date : null;
            const hasNoteRow = !!last || !!noteDate;
            return (
            <tbody key={r.task_id} className={ROW}>
              <tr className={hasNoteRow ? '[&>td]:border-b-0' : ''}>
                <td className="td break-words py-1 text-slate-600 max-xl:hidden">{r.project_name}</td>
                <td className="td break-words py-1 font-medium">
                  <div className="text-xs font-normal text-slate-500 xl:hidden">{r.project_name}</div>
                  {r.task_name}
                  <div className="mt-1 space-y-1 font-normal lg:hidden">
                    <StatusCell r={r} />
                    <ProgressCell key={`${r.progress}|${r.version}`} r={r} />
                  </div>
                </td>
                <td className="td px-1 py-1 max-lg:hidden"><StatusCell r={r} /></td>
                <td className="td py-1 pl-1 pr-8 max-lg:hidden"><ProgressCell key={`${r.progress}|${r.version}`} r={r} /></td>
                {days.map((d) => (
                  <td key={d} data-note-zone onBlur={closeIfLeft} className={`td px-0.5 py-1 ${dayOfWeek(d) % 6 === 0 ? WEEKEND : ''}`}>
                    <HourCell
                      key={`${r.task_id}|${d}|${logMap.get(`${r.task_id}|${d}`) ?? ''}`}
                      path="/worklogs"
                      body={{ task_id: r.task_id }}
                      label={r.task_name}
                      date={d}
                      saved={logMap.get(`${r.task_id}|${d}`)}
                      note={noteMap.get(`${r.task_id}|${d}`)}
                      onFocus={() => setActive({ taskId: r.task_id, date: d })}
                      onEnter={() => noteRef.current?.focus()}
                    />
                  </td>
                ))}
                <td className="td text-right tabular-nums">{fmtH(days.reduce((s, d) => s + (logMap.get(`${r.task_id}|${d}`) ?? 0), 0))}</td>
                <td className="td max-xl:hidden" aria-hidden />
              </tr>
              {hasNoteRow && (
                <tr>
                  <td className="td max-xl:hidden" />
                  <td className="td space-y-1 pt-0" colSpan={9}>
                    {last && (
                      <p className="line-clamp-2 break-words text-slate-600" title={last.note}>
                        <span className="mr-1 text-xs text-slate-500 tabular-nums">前回 {fmtDate(last.work_date)}</span>
                        {last.note}
                      </p>
                    )}
                    {noteDate && (
                      <NoteInput
                        key={`${noteDate}|${noteMap.get(`${r.task_id}|${noteDate}`) ?? ''}`}
                        inputRef={noteRef}
                        taskId={r.task_id}
                        taskName={r.task_name}
                        date={noteDate}
                        saved={noteMap.get(`${r.task_id}|${noteDate}`) ?? ''}
                        canWrite={logMap.has(`${r.task_id}|${noteDate}`)}
                        onCancel={() => setActive(null)}
                        onLeave={closeIfLeft}
                      />
                    )}
                  </td>
                  <td className="td max-lg:hidden" colSpan={2} />
                  <td className="td max-xl:hidden" aria-hidden />
                </tr>
              )}
            </tbody>
            );
          })}
          <tbody className={ROW}>
            {rows.size === 0 && (
              <tr><td className="td text-center text-slate-400" colSpan={13}>担当している未完了の作業タスクがありません</td></tr>
            )}
            <tr>
              <td className="td max-xl:hidden" />
              <td className="td font-medium">{MISC_LABEL}</td>
              <td className="td max-lg:hidden" colSpan={2} />
              {days.map((d) => (
                <td key={d} className={`td px-0.5 py-1 ${dayOfWeek(d) % 6 === 0 ? WEEKEND : ''}`}>
                  <HourCell key={`${d}|${miscMap.get(d) ?? ''}`} path="/misc-logs" label={MISC_LABEL} date={d} saved={miscMap.get(d)} />
                </td>
              ))}
              <td className="td text-right tabular-nums">{fmtH(days.reduce((s, d) => s + (miscMap.get(d) ?? 0), 0))}</td>
              <td className="td max-xl:hidden" aria-hidden />
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td className="td max-xl:hidden" />
              <td className="td font-semibold">日計</td>
              <td className="td max-lg:hidden" colSpan={2} />
              {days.map((d) => {
                const total = dayTotal(d);
                return (
                  <td key={d} className={`td px-0.5 text-center font-semibold tabular-nums ${total > capacity ? 'text-red-600' : ''}`}>
                    {total ? fmtH(total) : ''}
                  </td>
                );
              })}
              <td className="td text-right font-semibold tabular-nums">{fmtH(days.reduce((s, d) => s + dayTotal(d), 0))}</td>
              <td className="td max-xl:hidden" aria-hidden />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

/**
 * マウスのボタンを離したあと（押していなければすぐあと）に実行する。
 * 押している間に行を閉じると、下の行が動いて、押そうとしたものからずれるため。
 */
function useAfterRelease() {
  const down = useRef(false);
  const waiting = useRef<(() => void)[]>([]);
  useEffect(() => {
    const press = () => {
      down.current = true;
    };
    const release = () => {
      down.current = false;
      for (const fn of waiting.current.splice(0)) setTimeout(fn);
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, []);
  return (fn: () => void) => {
    if (down.current) waiting.current.push(fn);
    else setTimeout(fn);
  };
}

/** ホイール1目盛りで増減する時間 */
const WHEEL_STEP_H = 0.25;

interface HourCellProps {
  path: string;
  body?: object;
  label: string;
  date: string;
  saved: number | undefined;
  /** その日のメモ。あれば右上に印を付ける */
  note?: string;
  onFocus?: () => void;
  /** Enter で保存したあとの移り先 */
  onEnter?: () => void;
}

/** 1日分の時間の入力欄。path へ body・日付・時間を PUT する */
function HourCell({ path, body, label, date, saved, note, onFocus, onEnter }: HourCellProps) {
  const save = useMutation({ mutationFn: (hours: number) => api('PUT', path, { ...body, work_date: date, hours }) });
  // 時間を消すと実績ごと消えるので、メモがあるときは確かめる
  const onSave = (hours: number) => {
    if (hours === 0 && note && !confirm(`時間を消すと、この日のメモも消えます。よろしいですか？\n\n${note}`)) return false;
    save.mutate(hours);
  };
  return (
    <div className="relative" title={note || undefined}>
      <NumberCell label={`${label} ${date} の実績時間${note ? '（メモあり）' : ''}`} saved={saved} max={24} step={WHEEL_STEP_H} pending={save.isPending} onSave={onSave} onFocus={onFocus} onEnter={onEnter} />
      {note && <span className="pointer-events-none absolute right-px top-px h-2 w-2 rounded-tr bg-blue-500 [clip-path:polygon(0_0,100%_0,100%_100%)]" aria-hidden />}
    </div>
  );
}

interface NoteInputProps {
  inputRef: RefObject<HTMLInputElement | null>;
  taskId: number;
  taskName: string;
  date: string;
  saved: string;
  /** 時間が入っているか。入れるまでは書けない（メモは実績の行に持つため） */
  canWrite: boolean;
  /** Esc でやめた */
  onCancel: () => void;
  /** 欄を離れた。変更があれば保存できたあとに呼ぶ（保存に失敗したら、書いたものが消えないよう開いたままにする） */
  onLeave: () => void;
}

/** その日にどこまでやったかのメモ。欄の外を押すか Enter で保存し、Esc でやめる */
function NoteInput({ inputRef, taskId, taskName, date, saved, canWrite, onCancel, onLeave }: NoteInputProps) {
  const [v, setV] = useState(saved);
  const save = useMutation({
    mutationFn: (note: string) => api('PUT', '/worklogs/note', { task_id: taskId, work_date: date, note }),
    onSuccess: onLeave,
  });
  const canceled = useRef(false);
  const commit = () => {
    if (canceled.current) return;
    if (canWrite && v.trim() !== saved) save.mutate(v.trim());
    else onLeave();
  };
  return (
    <label data-note-zone className="flex items-center gap-2">
      <span className="shrink-0 text-xs text-slate-500 tabular-nums">{fmtDate(date)} のメモ</span>
      <input
        ref={inputRef}
        className={`input min-w-0 flex-1 py-1 read-only:bg-slate-100 ${save.isPending ? 'bg-blue-50' : ''}`}
        value={v}
        // disabled にすると、時間を保存している間に押しても入れない
        readOnly={!canWrite}
        maxLength={1000}
        placeholder={canWrite ? 'どこまでやったか、次は何からか' : '時間を入れると書けます'}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // 日本語の変換を確定する Enter では保存しない
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            canceled.current = true;
            onCancel();
          }
        }}
        aria-label={`${taskName} ${date} のメモ`}
      />
    </label>
  );
}

/** タスクの状態。選ぶとすぐ保存する */
function StatusCell({ r }: { r: Row }) {
  const save = useMutation({ mutationFn: (status: TaskStatus) => api('PUT', `/tasks/${r.task_id}`, { status, version: r.version }) });
  const status = save.isPending ? save.variables : r.status;
  return (
    <select
      className={`input px-1 font-medium ${STATUS_COLORS[status]}`}
      value={status}
      disabled={save.isPending}
      onChange={(e) => save.mutate(e.target.value as TaskStatus)}
      aria-label={`${r.task_name} の状態`}
    >
      {TASK_STATUSES.map((s) => <option key={s} value={s} className="bg-white text-slate-800">{TASK_STATUS_LABELS[s]}</option>)}
    </select>
  );
}

/** タスクの進捗率。完了は 100% で固定 */
function ProgressCell({ r }: { r: Row }) {
  const save = useMutation({ mutationFn: (progress: number) => api('PUT', `/tasks/${r.task_id}`, { progress, version: r.version }) });
  return (
    <div className="relative">
      <NumberCell label={`${r.task_name} の進捗率`} saved={r.progress} max={100} step={5} integer disabled={r.status === 'done'} pending={save.isPending} onSave={save.mutate} />
      <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-slate-500">%</span>
    </div>
  );
}

interface NumberCellProps {
  label: string;
  saved: number | undefined;
  max: number;
  /** ホイール1目盛りで増減する量 */
  step: number;
  /** 整数だけを受け付け、0 も表示する（進捗率）。false なら 0 は空欄で表す（時間） */
  integer?: boolean;
  disabled?: boolean;
  pending: boolean;
  /** false を返したら、保存せずに元の値へ戻す */
  onSave: (n: number) => boolean | void;
  onFocus?: () => void;
  onEnter?: () => void;
}

/** 数字の入力欄。欄の外を押すか Enter で保存する */
function NumberCell({ label, saved, max, step, integer = false, disabled, pending, onSave, onFocus, onEnter }: NumberCellProps) {
  const [v, setV] = useState(saved?.toString() ?? '');
  // 選択中のセルの上でホイールを回すと、step ずつ増減する（上で増、下で減）。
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
      const delta = Math.sign(-acc) * Math.max(1, Math.round(Math.abs(acc) / 100)) * step;
      acc = 0;
      setV((cur) => {
        const n = cur.trim() === '' ? 0 : Number(cur);
        const base = Number.isNaN(n) ? 0 : n;
        const next = Math.min(max, Math.max(0, Math.round((base + delta) / step) * step));
        return next === 0 && !integer ? '' : String(next);
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [max, step, integer]);
  const commit = () => {
    const reset = () => setV(saved?.toString() ?? '');
    // 進捗率を空にしたら、元の値に戻す
    if (integer && v.trim() === '') return reset();
    const n = v.trim() === '' ? 0 : Number(v);
    if (Number.isNaN(n) || n < 0 || n > max || (integer && !Number.isInteger(n))) {
      alert(`0〜${max} の${integer ? '整数' : '数値'}を入れてください`);
      return reset();
    }
    if (n !== (saved ?? 0) && onSave(n) === false) reset();
  };
  return (
    <input
      ref={ref}
      className={`input text-center tabular-nums disabled:bg-slate-100 disabled:text-slate-500 ${integer ? 'pr-5' : 'px-1'} ${pending ? 'bg-blue-50' : ''}`}
      inputMode={integer ? 'numeric' : 'decimal'}
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onFocus={onFocus}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.currentTarget.blur();
        if (Number(v) > 0) onEnter?.();
      }}
      aria-label={label}
    />
  );
}
