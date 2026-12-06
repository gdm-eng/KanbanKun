import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { TASK_KIND_LABELS, TASK_KINDS, type TaskKind, type Template, type TemplateSummary } from '@kanbankun/shared';
import { api, get, numOrNull, useCategories, useTaskTemplates } from '../api.ts';
import { StructuredTemplateEditor } from './TemplateEditor.tsx';
import { CategoryChip, Field, fmtH, Loading, Modal } from '../components/ui.tsx';

type Tab = 'project' | 'task_set' | 'task';
const TABS: Record<Tab, string> = { project: 'プロジェクトテンプレート', task_set: 'タスクセット', task: 'タスク雛形' };

/** テンプレート画面。?tab= で種類、?edit=<ID>|new でプロジェクトテンプレート・タスクセットの編集を開く */
export function TemplatesPage() {
  const [params, setParams] = useSearchParams();
  const edit = params.get('edit');
  const tab = (params.get('tab') as Tab | null) ?? 'project';
  const setTab = (t: Tab) => setParams({ tab: t });

  if (edit) {
    return (
      <StructuredTemplateEditor
        id={edit === 'new' ? null : Number(edit)}
        kind={tab === 'task_set' ? 'task_set' : 'project'}
        onDone={(kind) => setParams({ tab: kind })}
      />
    );
  }

  return (
    <div>
      <h1 className="mb-3 text-lg font-bold">テンプレート</h1>
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button
            key={t}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === t ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
            onClick={() => setTab(t)}
          >
            {TABS[t]}
          </button>
        ))}
      </div>
      {tab === 'task' ? <TaskTemplatesTab /> : <StructuredTemplatesTab kind={tab} onEdit={(id) => setParams({ tab, edit: String(id) })} />}
    </div>
  );
}

function StructuredTemplatesTab({ kind, onEdit }: { kind: 'project' | 'task_set'; onEdit: (id: number | 'new') => void }) {
  const list = useQuery({ queryKey: ['templates', kind], queryFn: () => get<TemplateSummary[]>(`/templates?kind=${kind}`) });
  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <p className="text-sm text-slate-600">
          {kind === 'project'
            ? 'マイルストーン・タスク・依存関係と日程をまとめたものです。「プロジェクト」画面の「テンプレートから作成」で使います。既存プロジェクトの「テンプレートとして保存」からも作れます。'
            : '決まった手順のタスクのまとまりです。プロジェクト画面で各マイルストーンの「＋ タスクセット」から追加します。'}
        </p>
        <button className="btn btn-primary ml-auto whitespace-nowrap" onClick={() => onEdit('new')}>＋ 新規作成</button>
      </div>
      <Loading q={list} />
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">名前</th>
              {kind === 'project' && <th className="th text-right">マイルストーン</th>}
              <th className="th text-right">タスク</th>
              <th className="th text-right">期間（稼働日）</th>
              <th className="th">説明</th>
            </tr>
          </thead>
          <tbody>
            {list.data?.map((t) => (
              <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onEdit(t.id)}>
                <td className="td font-medium">{t.name}</td>
                {kind === 'project' && <td className="td text-right tabular-nums">{t.milestone_count}</td>}
                <td className="td text-right tabular-nums">{t.task_count}</td>
                <td className="td text-right tabular-nums">{t.span_days}</td>
                <td className="td max-w-md truncate text-slate-600">{t.description}</td>
              </tr>
            ))}
            {list.data?.length === 0 && <tr><td className="td text-center text-slate-400" colSpan={5}>まだありません</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 単体タスクの雛形。タスク追加画面の「雛形から入力」で使う */
function TaskTemplatesTab() {
  const templates = useTaskTemplates();
  const categories = useCategories();
  const [editing, setEditing] = useState<{ t?: Template } | null>(null);
  const cat = (id: number | null | undefined) => categories.data?.find((c) => c.id === id);

  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <p className="text-sm text-slate-600">よく使うタスクを1つずつ登録しておくと、タスク追加のときに「雛形から入力」で呼び出せます。</p>
        <button className="btn btn-primary ml-auto whitespace-nowrap" onClick={() => setEditing({})}>＋ 雛形</button>
      </div>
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
