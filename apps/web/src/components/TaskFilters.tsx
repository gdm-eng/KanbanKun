import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { NO_GROUP_LABEL, NO_PROJECT_LABEL, OPEN_TASK_STATUS_QUERY, TASK_KIND_LABELS, TASK_STATUS_LABELS, TASK_STATUSES, type ProjectSummary } from '@kanbankun/shared';
import { get, useCategories, useGroups, useMe, useUsers } from '../api.ts';
import { DateInput } from './DateInput.tsx';
import { SearchInput } from './SearchInput.tsx';

/** タスクの絞り込み条件。URL のクエリに持たせるので、絞り込んだ画面をそのままブックマーク・共有できる */
export function useTaskFilters() {
  const [params, setParams] = useSearchParams();
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  return { params, set, query: params.toString() };
}

export function TaskFilterBar({ showStatus = true }: { showStatus?: boolean }) {
  const { params, set } = useTaskFilters();
  const me = useMe();
  const users = useUsers();
  const categories = useCategories();
  const groups = useGroups();
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <select className="input w-auto" value={params.get('project_id') ?? ''} onChange={(e) => set('project_id', e.target.value)}>
        <option value="">全プロジェクト（完了以外）</option>
        <option value="none">{NO_PROJECT_LABEL}</option>
        {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select className="input w-auto" value={params.get('assignee_id') ?? ''} onChange={(e) => set('assignee_id', e.target.value)}>
        <option value="">全担当者</option>
        {me.data && <option value={me.data.id}>自分</option>}
        <option value="none">未割当</option>
        {users.data?.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
      <select className="input w-auto" value={params.get('group_id') ?? ''} onChange={(e) => set('group_id', e.target.value)}>
        <option value="">全グループ</option>
        <option value="none">{NO_GROUP_LABEL}（未割当を含む）</option>
        {groups.data?.filter((g) => g.active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      <select className="input w-auto" value={params.get('category_id') ?? ''} onChange={(e) => set('category_id', e.target.value)}>
        <option value="">全業務区分</option>
        <option value="none">区分なし</option>
        {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <select className="input w-auto" value={params.get('kind') ?? ''} onChange={(e) => set('kind', e.target.value)}>
        <option value="">作業＋待ち</option>
        <option value="work">{TASK_KIND_LABELS.work}のみ</option>
        <option value="wait">{TASK_KIND_LABELS.wait}のみ</option>
      </select>
      {showStatus && (
        <select className="input w-auto" value={params.get('status') ?? ''} onChange={(e) => set('status', e.target.value)}>
          <option value="">全状態</option>
          <option value={OPEN_TASK_STATUS_QUERY}>未完了</option>
          {TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>)}
        </select>
      )}
      <label className="flex items-center gap-1 text-sm text-slate-600">
        期限
        <DateInput className="w-fit" value={params.get('due_to') ?? ''} onChange={(v) => set('due_to', v)} />
        まで
      </label>
      <SearchInput className="w-48" placeholder="タスク名で検索" value={params.get('q') ?? ''} onChange={(v) => set('q', v)} />
    </div>
  );
}
