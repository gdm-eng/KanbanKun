import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { dayOfWeek, eachDay, isWorkday, type CalendarOverride } from '@kanbankun/shared';
import { api, get, useMe } from '../../api.ts';
import { Field, Loading } from '../../components/ui.tsx';

const DOW = ['日', '月', '火', '水', '木', '金', '土'];

/** 休日・稼働日の設定。基本は土日休みで、ここで登録した日だけ上書きする */
export function CalendarPage() {
  const me = useMe();
  const [year, setYear] = useState(new Date().getFullYear());
  const list = useQuery({
    queryKey: ['calendar', year],
    queryFn: () => get<CalendarOverride[]>(`/calendar?from=${year}-01-01&to=${year}-12-31`),
  });
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [type, setType] = useState<'holiday' | 'workday'>('holiday');
  const [name, setName] = useState('');

  const add = useMutation({
    mutationFn: async () => {
      // 期間を指定したら、その間で「今の状態と違う日」だけを登録する（指定休日なら平日だけ、指定稼働日なら土日だけ）
      const single = !to || to === from;
      const dates = eachDay(from, to || from).filter((d) => {
        if (single) return true;
        const weekend = dayOfWeek(d) % 6 === 0;
        return type === 'holiday' ? !weekend : weekend;
      });
      for (const d of dates) await api('PUT', `/calendar/${d}`, { type, name });
    },
    onSuccess: () => {
      setFrom('');
      setTo('');
      setName('');
    },
  });
  if (me.data && !me.data.is_admin) return <p>管理者のみ利用できます</p>;

  return (
    <div className="max-w-3xl">
      <h1 className="mb-2 text-lg font-bold">休日・稼働日</h1>
      <p className="mb-4 text-sm text-slate-600">
        登録したものは、一覧の日付・種類・名前をそのまま書き換えると保存されます。
        土日は休み、平日は稼働日が基本です。祝日・年末年始・夏季休暇などは「指定休日」、休日出勤の土曜などは「指定稼働日」として登録してください。
        ガントの網掛けと、テンプレートの日程計算（稼働日数）に使われます。
      </p>

      <form className="card mb-4 flex flex-wrap items-end gap-3 p-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <Field label="種類">
          <select className="input" value={type} onChange={(e) => setType(e.target.value as 'holiday' | 'workday')}>
            <option value="holiday">指定休日</option>
            <option value="workday">指定稼働日</option>
          </select>
        </Field>
        <Field label="日付"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required /></Field>
        <Field label="〜（期間のとき）"><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="名前（例: 元日、夏季休暇）" className="min-w-40 flex-1"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <button className="btn btn-primary" disabled={add.isPending}>登録</button>
      </form>

      <div className="mb-2 flex items-center gap-2">
        <button className="btn btn-sm" onClick={() => setYear(year - 1)}>◀</button>
        <span className="font-semibold tabular-nums">{year}年</span>
        <button className="btn btn-sm" onClick={() => setYear(year + 1)}>▶</button>
      </div>
      <Loading q={list} />
      <div className="card">
        <table className="w-full">
          <thead><tr><th className="th">日付</th><th className="th">種類</th><th className="th">名前</th><th className="th" /></tr></thead>
          <tbody>
            {list.data?.map((o) => (
              // 保存した値が変わったら作り直して、入力欄を新しい値にそろえる
              <OverrideRow key={`${o.date}|${o.type}|${o.name}`} o={o} taken={(d) => !!list.data?.some((x) => x.date === d)} />
            ))}
            {list.data?.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={4}>{year}年の登録はありません</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 登録した1日分。日付・種類・名前をその場で書き換えて保存する（種類と日付は選んだとき、名前は欄の外を押すか Enter で） */
function OverrideRow({ o, taken }: { o: CalendarOverride; taken: (date: string) => boolean }) {
  const [name, setName] = useState(o.name);
  const save = useMutation({
    mutationFn: async (next: CalendarOverride) => {
      await api('PUT', `/calendar/${next.date}`, { type: next.type, name: next.name });
      // 日付は登録の目印なので、変えたら新しい日に登録してから、元の日の登録を消す
      if (next.date !== o.date) await api('DELETE', `/calendar/${o.date}`);
    },
  });
  const remove = useMutation({ mutationFn: () => api('DELETE', `/calendar/${o.date}`) });
  const changeDate = (date: string) => {
    if (!date || date === o.date) return;
    if (taken(date) && !confirm(`${date} はもう登録されています。上書きしますか？`)) return;
    save.mutate({ ...o, name, date });
  };
  const busy = save.isPending || remove.isPending;
  return (
    <tr>
      <td className="td py-1">
        <div className="flex items-center gap-1 whitespace-nowrap">
          <input className="input w-auto tabular-nums" type="date" defaultValue={o.date} disabled={busy} onBlur={(e) => changeDate(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} aria-label="日付" />
          <span className="text-sm text-slate-500">（{DOW[dayOfWeek(o.date)]}）</span>
        </div>
      </td>
      <td className="td py-1">
        <div className="flex items-center gap-2 whitespace-nowrap">
          <select
            className={`input w-auto font-medium ${o.type === 'holiday' ? 'text-red-600' : 'text-blue-700'}`}
            value={o.type}
            disabled={busy}
            onChange={(e) => save.mutate({ ...o, name, type: e.target.value as CalendarOverride['type'] })}
            aria-label="種類"
          >
            <option value="holiday">指定休日</option>
            <option value="workday">指定稼働日</option>
          </select>
          {/* 上書きしても結果が変わらない日（土日の指定休日など）は知らせる */}
          {isWorkday(o.date) === (o.type === 'workday') && <span className="text-xs text-slate-400">（もともと同じ）</span>}
        </div>
      </td>
      <td className="td py-1">
        <input
          className="input"
          value={name}
          maxLength={100}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name !== o.name && save.mutate({ ...o, name })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label="名前"
        />
      </td>
      <td className="td py-1 text-right"><button className="btn btn-sm" disabled={busy} onClick={() => remove.mutate()}>削除</button></td>
    </tr>
  );
}
