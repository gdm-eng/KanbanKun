import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { TASK_KIND_LABELS, TASK_KINDS, type TaskKind, type Template } from '@sps/shared';
import { api, numOrNull, useCategories, useTaskTemplates } from '../api.ts';
import { CategoryChip, Field, fmtH, Loading, Modal } from '../components/ui.tsx';

/** 単体タスクの雛形。タスク追加画面の「雛形から入力」で使う */
export function TemplatesPage() {
  const templates = useTaskTemplates();
  const categories = useCategories();
  const [editing, setEditing] = useState<{ t?: Template } | null>(null);
  const cat = (id: number | null | undefined) => categories.data?.find((c) => c.id === id);

  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <h1 className="text-lg font-bold">タスク雛形</h1>
        <button className="btn btn-primary ml-auto" onClick={() => setEditing({})}>＋ 雛形</button>
      </div>
      <p className="mb-3 text-sm text-slate-600">よく使うタスクを登録しておくと、タスク追加のときに呼び出せます。（プロジェクトテンプレート・タスクセットは次のフェーズで追加します）</p>
      <Loading q={templates} />
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">雛形名</th><th className="th">タスク名</th><th className="th">種別</th><th className="th">業務区分</th><th className="th text-right">予定工数</th></tr></thead>
          <tbody>
            {templates.data?.map((t) => {
              const c = cat(t.task?.category_id);
              return (
                <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setEditing({ t })}>
                  <td className="td font-medium">{t.name}</td>
                  <td className="td">{t.task?.name}</td>
                  <td className="td">{TASK_KIND_LABELS[t.task?.kind ?? 'work']}</td>
                  <td className="td"><CategoryChip name={c?.name} color={c?.color} /></td>
                  <td className="td text-right tabular-nums">{t.task?.kind === 'wait' ? '—' : fmtH(t.task?.estimate_h)}</td>
                </tr>
              );
            })}
            {templates.data?.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={5}>雛形がありません</td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <TemplateDialog t={editing.t} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TemplateDialog({ t, onClose }: { t?: Template; onClose: () => void }) {
  const categories = useCategories();
  const [f, setF] = useState({
    name: t?.name ?? '',
    task_name: t?.task?.name ?? '',
    description: t?.task?.description ?? '',
    kind: (t?.task?.kind ?? 'work') as TaskKind,
    category_id: t?.task?.category_id?.toString() ?? '',
    estimate_h: t?.task?.estimate_h?.toString() ?? '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const body = () => ({
    name: f.name,
    task: {
      name: f.task_name || f.name,
      description: f.description,
      kind: f.kind,
      category_id: numOrNull(f.category_id),
      estimate_h: f.kind === 'wait' ? null : numOrNull(f.estimate_h),
    },
  });
  const save = useMutation({
    mutationFn: () => (t ? api('PUT', `/templates/tasks/${t.id}`, body()) : api('POST', '/templates/tasks', body())),
    onSuccess: onClose,
  });
  const remove = useMutation({ mutationFn: () => api('DELETE', `/templates/tasks/${t!.id}`), onSuccess: onClose });

  return (
    <Modal title={t ? '雛形を編集' : '雛形を追加'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="雛形名（選択肢に表示される名前）"><input className="input" value={f.name} onChange={set('name')} required autoFocus /></Field>
        <Field label="タスク名（空なら雛形名と同じ）"><input className="input" value={f.task_name} onChange={set('task_name')} /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="種別">
            <select className="input" value={f.kind} onChange={set('kind')}>
              {TASK_KINDS.map((k) => <option key={k} value={k}>{TASK_KIND_LABELS[k]}</option>)}
            </select>
          </Field>
          <Field label="業務区分">
            <select className="input" value={f.category_id} onChange={set('category_id')}>
              <option value="">なし</option>
              {categories.data?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          {f.kind === 'work' && (
            <Field label="予定工数(h)"><input className="input" type="number" min={0} step={0.5} value={f.estimate_h} onChange={set('estimate_h')} /></Field>
          )}
        </div>
        <Field label="説明"><textarea className="input min-h-20" value={f.description} onChange={set('description')} /></Field>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          {t && <button type="button" className="btn btn-danger ml-auto" onClick={() => confirm(`雛形「${t.name}」を削除しますか？（作成済みのタスクには影響しません）`) && remove.mutate()}>削除</button>}
        </div>
      </form>
    </Modal>
  );
}
