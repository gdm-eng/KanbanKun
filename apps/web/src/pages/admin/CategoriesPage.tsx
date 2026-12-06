import { useState } from 'react';
import { useMutation, type UseQueryResult } from '@tanstack/react-query';
import type { Category } from '@kanbankun/shared';
import { api, useCategories, useMe, useProjectCategories } from '../../api.ts';
import { Loading } from '../../components/ui.tsx';

export function CategoriesPage() {
  return (
    <MasterPage
      title="業務区分"
      path="/categories"
      list={useCategories()}
      placeholder="区分名（例: 設計）"
      description="タスクの分類です。一覧・カンバンでの絞り込みや、工数の集計に使います。使わなくなった区分は「無効」にすると選択肢から消えます（既存タスクの区分は残ります）。"
    />
  );
}

export function ProjectCategoriesPage() {
  return (
    <MasterPage
      title="プロジェクト区分"
      path="/project-categories"
      list={useProjectCategories()}
      placeholder="区分名（例: 開発）"
      description="プロジェクトの分類です（開発・改造など）。プロジェクト一覧での絞り込みに使います。使わなくなった区分は「無効」にすると選択肢から消えます（既存プロジェクトの区分は残ります）。"
    />
  );
}

/** 名前・色・有効だけのマスタの登録画面（業務区分・プロジェクト区分） */
function MasterPage({
  title,
  path,
  list,
  placeholder,
  description,
}: {
  title: string;
  path: string;
  list: UseQueryResult<Category[]>;
  placeholder: string;
  description: string;
}) {
  const me = useMe();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#3b82f6');
  const add = useMutation({
    mutationFn: () => api('POST', path, { name, color, sort_order: (list.data?.length ?? 0) + 1 }),
    onSuccess: () => setName(''),
  });
  if (me.data && !me.data.is_admin) return <p>管理者のみ利用できます</p>;

  return (
    <div className="max-w-2xl">
      <h1 className="mb-3 text-lg font-bold">{title}</h1>
      <p className="mb-3 text-sm text-slate-600">{description}</p>
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <input type="color" className="h-9 w-12 rounded border border-slate-300" value={color} onChange={(e) => setColor(e.target.value)} aria-label="色" />
        <input className="input" placeholder={placeholder} value={name} onChange={(e) => setName(e.target.value)} required />
        <button className="btn btn-primary whitespace-nowrap" disabled={add.isPending}>追加</button>
      </form>
      <Loading q={list} />
      <div className="card divide-y divide-slate-100">
        {list.data?.map((c) => <MasterRow key={c.id} path={path} c={c} />)}
        {list.data?.length === 0 && <p className="p-3 text-sm text-slate-400">まだありません</p>}
      </div>
    </div>
  );
}

function MasterRow({ path, c }: { path: string; c: Category }) {
  const [name, setName] = useState(c.name);
  const update = useMutation({ mutationFn: (patch: Partial<Category>) => api('PUT', `${path}/${c.id}`, patch) });
  return (
    <div className={`flex items-center gap-2 p-2 ${c.active ? '' : 'opacity-50'}`}>
      <input type="color" className="h-8 w-10 rounded border border-slate-300" defaultValue={c.color} onBlur={(e) => e.target.value !== c.color && update.mutate({ color: e.target.value })} aria-label="色" />
      <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== c.name && name.trim() && update.mutate({ name })} />
      <button className="btn btn-sm whitespace-nowrap" onClick={() => update.mutate({ active: !c.active })}>{c.active ? '無効にする' : '有効にする'}</button>
    </div>
  );
}
