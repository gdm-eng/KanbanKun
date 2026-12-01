import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { Category } from '@sps/shared';
import { api, useCategories, useMe } from '../../api.ts';
import { Loading } from '../../components/ui.tsx';

export function CategoriesPage() {
  const me = useMe();
  const categories = useCategories();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#3b82f6');
  const add = useMutation({
    mutationFn: () => api('POST', '/categories', { name, color, sort_order: (categories.data?.length ?? 0) + 1 }),
    onSuccess: () => setName(''),
  });
  if (me.data && !me.data.is_admin) return <p>管理者のみ利用できます</p>;

  return (
    <div className="max-w-2xl">
      <h1 className="mb-3 text-lg font-bold">業務区分</h1>
      <p className="mb-3 text-sm text-slate-600">タスクの分類です。一覧・カンバンでの絞り込みや、工数の集計に使います。使わなくなった区分は「無効」にすると選択肢から消えます（既存タスクの区分は残ります）。</p>
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <input type="color" className="h-9 w-12 rounded border border-slate-300" value={color} onChange={(e) => setColor(e.target.value)} aria-label="色" />
        <input className="input" placeholder="区分名（例: 設計）" value={name} onChange={(e) => setName(e.target.value)} required />
        <button className="btn btn-primary whitespace-nowrap" disabled={add.isPending}>追加</button>
      </form>
      <Loading q={categories} />
      <div className="card divide-y divide-slate-100">
        {categories.data?.map((c) => <CategoryRow key={c.id} c={c} />)}
        {categories.data?.length === 0 && <p className="p-3 text-sm text-slate-400">まだありません</p>}
      </div>
    </div>
  );
}

function CategoryRow({ c }: { c: Category }) {
  const [name, setName] = useState(c.name);
  const update = useMutation({ mutationFn: (patch: Partial<Category>) => api('PUT', `/categories/${c.id}`, patch) });
  return (
    <div className={`flex items-center gap-2 p-2 ${c.active ? '' : 'opacity-50'}`}>
      <input type="color" className="h-8 w-10 rounded border border-slate-300" defaultValue={c.color} onBlur={(e) => e.target.value !== c.color && update.mutate({ color: e.target.value })} aria-label="色" />
      <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== c.name && name.trim() && update.mutate({ name })} />
      <button className="btn btn-sm whitespace-nowrap" onClick={() => update.mutate({ active: !c.active })}>{c.active ? '無効にする' : '有効にする'}</button>
    </div>
  );
}
