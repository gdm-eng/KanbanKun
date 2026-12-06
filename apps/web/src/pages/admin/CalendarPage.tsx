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
  const remove = useMutation({ mutationFn: (date: string) => api('DELETE', `/calendar/${date}`) });

  if (me.data && !me.data.is_admin) return <p>管理者のみ利用できます</p>;

  return (
    <div className="max-w-3xl">
      <h1 className="mb-2 text-lg font-bold">休日・稼働日</h1>
      <p className="mb-4 text-sm text-slate-600">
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
              <tr key={o.date}>
                <td className="td tabular-nums">{o.date}（{DOW[dayOfWeek(o.date)]}）</td>
                <td className="td">
                  {o.type === 'holiday' ? <span className="text-red-600">指定休日</span> : <span className="text-blue-700">指定稼働日</span>}
                  {/* 上書きしても結果が変わらない日（土日の指定休日など）は知らせる */}
                  {isWorkday(o.date) === (o.type === 'workday') && <span className="ml-2 text-xs text-slate-400">（もともと同じ）</span>}
                </td>
                <td className="td">{o.name}</td>
                <td className="td text-right"><button className="btn btn-sm" onClick={() => remove.mutate(o.date)}>削除</button></td>
              </tr>
            ))}
            {list.data?.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={4}>{year}年の登録はありません</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
