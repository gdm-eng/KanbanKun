import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { Group } from '@kanbankun/shared';
import { api, useGroups, useMe, useUsers } from '../../api.ts';
import { Loading } from '../../components/ui.tsx';

export function GroupsPage() {
  const me = useMe();
  const groups = useGroups();
  const users = useUsers();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#3b82f6');
  const add = useMutation({
    mutationFn: () => api('POST', '/groups', { name, color, sort_order: (groups.data?.length ?? 0) + 1 }),
    onSuccess: () => setName(''),
  });
  if (me.data && !me.data.is_admin) return <p>管理者のみ利用できます</p>;

  const members = (id: number) => users.data?.filter((u) => u.active && u.group_id === id) ?? [];

  return (
    <div className="max-w-2xl">
      <h1 className="mb-3 text-lg font-bold">グループ</h1>
      <p className="mb-3 text-sm text-slate-600">
        メンバーの所属（課・チームなど）です。1人が1つのグループに入ります。所属は「ユーザー」画面で設定します。カンバン・ガント一覧でグループごとに分けて表示したり、絞り込んだりできます。使わなくなったグループは「無効」にすると選択肢から消えます。
      </p>
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <input type="color" className="h-9 w-12 rounded border border-slate-300" value={color} onChange={(e) => setColor(e.target.value)} aria-label="色" />
        <input className="input" placeholder="グループ名（例: 開発課）" value={name} onChange={(e) => setName(e.target.value)} required />
        <button className="btn btn-primary whitespace-nowrap" disabled={add.isPending}>追加</button>
      </form>
      <Loading q={groups} />
      <div className="card divide-y divide-slate-100">
        {groups.data?.map((g) => <GroupRow key={g.id} g={g} memberNames={members(g.id).map((u) => u.name)} />)}
        {groups.data?.length === 0 && <p className="p-3 text-sm text-slate-400">まだありません</p>}
      </div>
    </div>
  );
}

function GroupRow({ g, memberNames }: { g: Group; memberNames: string[] }) {
  const [name, setName] = useState(g.name);
  const update = useMutation({ mutationFn: (patch: Partial<Group>) => api('PUT', `/groups/${g.id}`, patch) });
  return (
    <div className={`p-2 ${g.active ? '' : 'opacity-50'}`}>
      <div className="flex items-center gap-2">
        <input type="color" className="h-8 w-10 rounded border border-slate-300" defaultValue={g.color} onBlur={(e) => e.target.value !== g.color && update.mutate({ color: e.target.value })} aria-label="色" />
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== g.name && name.trim() && update.mutate({ name })} />
        <button className="btn btn-sm whitespace-nowrap" onClick={() => update.mutate({ active: !g.active })}>{g.active ? '無効にする' : '有効にする'}</button>
      </div>
      <p className="mt-1 pl-12 text-xs text-slate-500">
        {memberNames.length ? `${memberNames.length}人: ${memberNames.join('、')}` : 'メンバーなし'}
      </p>
    </div>
  );
}
