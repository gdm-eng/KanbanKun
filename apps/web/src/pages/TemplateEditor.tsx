import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  addWorkdays,
  resolveRelativeDates,
  TASK_KIND_LABELS,
  TASK_KINDS,
  todayString,
  wouldCreateCycle,
  type TaskKind,
  type TemplateDetail,
} from '@kanbankun/shared';
import { api, get, useCalendar, useCategories } from '../api.ts';
import { Field, fmtDate, Loading } from '../components/ui.tsx';
import { DateInput } from '../components/DateInput.tsx';

type Kind = 'project' | 'task_set';
type Draft = Omit<TemplateDetail, 'id'>;
type DraftTask = Draft['tasks'][number];

const empty = (kind: Kind): Draft => ({
  kind,
  name: '',
  description: '',
  milestones: kind === 'project' ? [{ key: 'n1', name: '', offset_days: 0 }] : [],
  tasks: [],
  dependencies: [],
});

/**
 * プロジェクトテンプレート・タスクセットの編集。
 * 日程は「基準日から何稼働日目に始めて、何稼働日かかるか」で入力する。
 */
export function StructuredTemplateEditor({ id, kind, onDone }: { id: number | null; kind: Kind; onDone: (kind: Kind) => void }) {
  const loaded = useQuery({ queryKey: ['template', id], queryFn: () => get<TemplateDetail>(`/templates/${id}`), enabled: id !== null });
  const [draft, setDraft] = useState<Draft | null>(id === null ? empty(kind) : null);
  const seq = useRef(1);
  const newKey = (p: string) => `${p}new${++seq.current}`;
  useEffect(() => {
    if (loaded.data && !draft) setDraft(loaded.data);
  }, [loaded.data, draft]);

  const categories = useCategories();
  const cal = useCalendar();
  const [previewBase, setPreviewBase] = useState(todayString());

  const save = useMutation({
    mutationFn: (d: Draft) => (id === null ? api('POST', '/templates', d) : api('PUT', `/templates/${id}`, d)),
    onSuccess: () => onDone(draft!.kind),
  });
  const remove = useMutation({ mutationFn: () => api('DELETE', `/templates/${id}`), onSuccess: () => onDone(draft!.kind) });

  if (!draft) return <Loading q={loaded} />;
  const isProject = draft.kind === 'project';
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const setTask = (key: string, patch: Partial<DraftTask>) => set({ tasks: draft.tasks.map((t) => (t.key === key ? { ...t, ...patch } : t)) });
  const removeTask = (key: string) =>
    set({ tasks: draft.tasks.filter((t) => t.key !== key), dependencies: draft.dependencies.filter((d) => d.from !== key && d.to !== key) });
  const addTask = (milestoneKey: string | null) => {
    // 新しいタスクは、同じマイルストーン内の最後のタスクの翌日から始める
    const siblings = draft.tasks.filter((t) => t.milestone_key === milestoneKey);
    const last = siblings[siblings.length - 1];
    set({
      tasks: [
        ...draft.tasks,
        {
          key: newKey('t'),
          milestone_key: milestoneKey,
          kind: 'work',
          name: '',
          description: '',
          category_id: null,
          estimate_h: null,
          offset_days: last ? last.offset_days + last.duration_days : 0,
          duration_days: 1,
        },
      ],
    });
  };
  const taskName = (key: string) => draft.tasks.find((t) => t.key === key)?.name || '（名前なし）';
  const preview = (t: DraftTask) => cal.data && resolveRelativeDates(previewBase, t.offset_days, t.duration_days, cal.data);

  const groups: { key: string | null; name: string; offset?: number; index?: number }[] = isProject
    ? draft.milestones.map((m, i) => ({ key: m.key, name: m.name, offset: m.offset_days, index: i }))
    : [{ key: null, name: '' }];

  return (
    <div className="max-w-6xl">
      <div className="mb-3 flex items-center gap-3">
        <button className="btn btn-sm" onClick={() => onDone(draft.kind)}>◀ 一覧へ</button>
        <h1 className="text-lg font-bold">{isProject ? 'プロジェクトテンプレート' : 'タスクセット'}の{id === null ? '作成' : '編集'}</h1>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(draft);
        }}
      >
        <div className="card mb-4 grid grid-cols-1 gap-3 p-4 md:grid-cols-3">
          <Field label="名前"><input className="input" value={draft.name} onChange={(e) => set({ name: e.target.value })} required /></Field>
          <Field label="説明" className="md:col-span-2"><input className="input" value={draft.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        </div>

        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>日程は「{isProject ? 'プロジェクト開始日' : '基準日'}から何稼働日目に始めるか（0＝初日）」と「所要稼働日数」で入れます。</span>
          <label className="ml-auto flex items-center gap-1">
            試しに
            <DateInput className="w-fit" value={previewBase} onChange={setPreviewBase} />
            に始めると →
          </label>
        </div>

        {groups.map((g) => {
          const tasks = draft.tasks.filter((t) => t.milestone_key === g.key);
          const m = g.index !== undefined ? draft.milestones[g.index]! : null;
          return (
            <section key={g.key ?? 'set'} className="card mb-4">
              {m && (
                <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-3">
                  <span className="pb-2 text-amber-500">◆</span>
                  <Field label="マイルストーン名" className="min-w-48 flex-1">
                    <input
                      className="input"
                      value={m.name}
                      required
                      onChange={(e) => set({ milestones: draft.milestones.map((x) => (x.key === m.key ? { ...x, name: e.target.value } : x)) })}
                    />
                  </Field>
                  <Field label="期限（開始から何稼働日目）">
                    <input
                      className="input w-28"
                      type="number"
                      min={0}
                      value={m.offset_days}
                      onChange={(e) => set({ milestones: draft.milestones.map((x) => (x.key === m.key ? { ...x, offset_days: Number(e.target.value) } : x)) })}
                    />
                  </Field>
                  <span className="pb-2 text-xs text-slate-500">→ {cal.data ? fmtDate(addWorkdays(previewBase, m.offset_days, cal.data)) : ''}</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger ml-auto"
                    disabled={draft.milestones.length === 1}
                    onClick={() => {
                      if (tasks.length && !confirm(`マイルストーン「${m.name}」と、その中のタスク${tasks.length}件を削除しますか？`)) return;
                      const removed = new Set(tasks.map((t) => t.key));
                      set({
                        milestones: draft.milestones.filter((x) => x.key !== m.key),
                        tasks: draft.tasks.filter((t) => !removed.has(t.key)),
                        dependencies: draft.dependencies.filter((d) => !removed.has(d.from) && !removed.has(d.to)),
                      });
                    }}
                  >
                    マイルストーン削除
                  </button>
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[960px]">
                  <thead>
                    <tr>
                      <th className="th w-24">種別</th>
                      <th className="th">タスク名</th>
                      <th className="th w-32">業務区分</th>
                      <th className="th w-24">予定工数(h)</th>
                      <th className="th w-24">開始(日目)</th>
                      <th className="th w-24">所要(日)</th>
                      <th className="th w-32">試算</th>
                      <th className="th w-16" />
                    </tr>
                  </thead>
                  <tbody>
                    {tasks.map((t) => {
                      const pv = preview(t);
                      return (
                        <tr key={t.key}>
                          <td className="td p-1">
                            <select className="input" value={t.kind} onChange={(e) => setTask(t.key, { kind: e.target.value as TaskKind })}>
                              {TASK_KINDS.map((k) => <option key={k} value={k}>{TASK_KIND_LABELS[k]}</option>)}
                            </select>
                          </td>
                          <td className="td p-1"><input className="input" value={t.name} required onChange={(e) => setTask(t.key, { name: e.target.value })} /></td>
                          <td className="td p-1">
                            <select className="input" value={t.category_id ?? ''} onChange={(e) => setTask(t.key, { category_id: e.target.value ? Number(e.target.value) : null })}>
                              <option value="">なし</option>
                              {categories.data?.filter((c) => c.active || c.id === t.category_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                          </td>
                          <td className="td p-1">
                            {t.kind === 'work' ? (
                              <input className="input" type="number" min={0} step={0.5} value={t.estimate_h ?? ''} onChange={(e) => setTask(t.key, { estimate_h: e.target.value === '' ? null : Number(e.target.value) })} />
                            ) : (
                              <span className="px-2 text-slate-400">—</span>
                            )}
                          </td>
                          <td className="td p-1"><input className="input" type="number" min={0} value={t.offset_days} onChange={(e) => setTask(t.key, { offset_days: Math.max(0, Number(e.target.value)) })} /></td>
                          <td className="td p-1"><input className="input" type="number" min={1} value={t.duration_days} onChange={(e) => setTask(t.key, { duration_days: Math.max(1, Number(e.target.value)) })} /></td>
                          <td className="td whitespace-nowrap text-xs text-slate-500 tabular-nums">{pv ? `${fmtDate(pv.start_date)}〜${fmtDate(pv.due_date)}` : ''}</td>
                          <td className="td p-1 text-right"><button type="button" className="btn btn-sm" onClick={() => removeTask(t.key)} aria-label="タスクを削除">✕</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="p-2">
                <button type="button" className="btn btn-sm" onClick={() => addTask(g.key)}>＋ タスク</button>
              </div>
            </section>
          );
        })}

        {isProject && (
          <button
            type="button"
            className="btn mb-4"
            onClick={() => {
              const lastOffset = Math.max(0, ...draft.milestones.map((m) => m.offset_days));
              set({ milestones: [...draft.milestones, { key: newKey('m'), name: '', offset_days: lastOffset + 5 }] });
            }}
          >
            ＋ マイルストーン
          </button>
        )}

        <DependencyEditor draft={draft} onChange={(dependencies) => set({ dependencies })} taskName={taskName} />

        <div className="sticky bottom-0 -mx-4 flex gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={() => onDone(draft.kind)}>キャンセル</button>
          {id !== null && (
            <button type="button" className="btn btn-danger ml-auto" onClick={() => confirm(`「${draft.name}」を削除しますか？（作成済みのプロジェクトやタスクには影響しません）`) && remove.mutate()}>
              削除
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

function DependencyEditor({ draft, onChange, taskName }: { draft: Draft; onChange: (d: Draft['dependencies']) => void; taskName: (k: string) => string }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // 循環チェックは数値 ID で行うので、key に番号を振る
  const num = new Map(draft.tasks.map((t, i) => [t.key, i + 1]));
  const add = () => {
    if (!from || !to) return;
    const deps = draft.dependencies.map((d) => ({ predecessor_id: num.get(d.from)!, successor_id: num.get(d.to)! }));
    if (wouldCreateCycle(deps, num.get(from)!, num.get(to)!)) {
      alert('この依存関係を追加すると、タスクの順番が循環してしまいます');
      return;
    }
    if (!draft.dependencies.some((d) => d.from === from && d.to === to)) onChange([...draft.dependencies, { from, to }]);
    setFrom('');
    setTo('');
  };
  const opts = draft.tasks.filter((t) => t.name);

  return (
    <section className="card mb-4 p-3">
      <h2 className="mb-2 text-sm font-semibold">依存関係（先行タスクが終わってから後続タスクを始める）</h2>
      <ul className="mb-2 space-y-1">
        {draft.dependencies.map((d) => (
          <li key={`${d.from}-${d.to}`} className="flex items-center gap-2 text-sm">
            <span>{taskName(d.from)}</span>
            <span className="text-slate-400">→</span>
            <span>{taskName(d.to)}</span>
            <button type="button" className="btn btn-sm ml-auto" onClick={() => onChange(draft.dependencies.filter((x) => x !== d))}>外す</button>
          </li>
        ))}
        {draft.dependencies.length === 0 && <li className="text-sm text-slate-400">なし</li>}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">先行タスク</option>
          {opts.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
        </select>
        <span className="text-slate-400">→</span>
        <select className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">後続タスク</option>
          {opts.filter((t) => t.key !== from).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
        </select>
        <button type="button" className="btn btn-sm" onClick={add} disabled={!from || !to}>追加</button>
      </div>
    </section>
  );
}
