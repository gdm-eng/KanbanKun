import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { Baseline } from '@kanbankun/shared';
import { api, get } from '../api.ts';
import { Field, fmtDate, Modal } from './ui.tsx';

/** 計画（今の日程の控え）の保存と、比べる計画の選択。重ねて出すのは1つだけ */
export function BaselineControls({
  projectId,
  value,
  onChange,
  onlyChanged,
  onOnlyChanged,
}: {
  projectId: number;
  value: number | null;
  onChange: (id: number | null) => void;
  onlyChanged: boolean;
  onOnlyChanged: (v: boolean) => void;
}) {
  const list = useQuery({ queryKey: ['baselines', projectId], queryFn: () => get<Baseline[]>(`/projects/${projectId}/baselines`) });
  const [saving, setSaving] = useState(false);
  const current = list.data?.find((b) => b.id === value);
  const remove = useMutation({
    mutationFn: (id: number) => api('DELETE', `/baselines/${id}`),
    // 消した計画を取り直しに行かないよう、先に選択を外す
    onMutate: () => onChange(null),
  });

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button className="btn btn-sm" onClick={() => setSaving(true)}>計画を保存</button>
      <label className="flex items-center gap-1 text-slate-600">
        比較:
        <select className="input w-auto" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
          <option value="">なし</option>
          {list.data?.map((b) => (
            <option key={b.id} value={b.id}>{b.name}（{fmtDate(b.created_at.slice(0, 10))} 保存）</option>
          ))}
        </select>
      </label>
      {current && (
        <>
          <label className="flex items-center gap-1 text-slate-600">
            <input type="checkbox" checked={onlyChanged} onChange={(e) => onOnlyChanged(e.target.checked)} /> ずれたタスクだけ表示
          </label>
          <button
            className="btn btn-sm btn-danger"
            onClick={() => confirm(`保存した計画「${current.name}」を削除します。今の日程は変わりません。よろしいですか？`) && remove.mutate(current.id)}
          >
            この計画を削除
          </button>
          <span className="text-xs text-slate-500">
            <span className="mr-1 inline-block h-1 w-5 rounded-sm bg-slate-400 align-middle" />計画の日程　◇ 計画の期日　+○日 は稼働日
          </span>
        </>
      )}
      {saving && <SaveDialog projectId={projectId} first={list.data?.length === 0} onClose={() => setSaving(false)} />}
    </div>
  );
}

function SaveDialog({ projectId, first, onClose }: { projectId: number; first: boolean; onClose: () => void }) {
  const [name, setName] = useState(first ? '当初計画' : '');
  const save = useMutation({ mutationFn: () => api('POST', `/projects/${projectId}/baselines`, { name }), onSuccess: onClose });
  return (
    <Modal title="今の日程を計画として保存" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p className="text-sm text-slate-600">
          今のタスクの開始日・期限と、マイルストーンの期日を控えておきます。あとから「比較」で選ぶと、どれだけずれたかが分かります。
        </p>
        <Field label="名前（例: 当初計画、12月見直し）">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus />
        </Field>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
        </div>
      </form>
    </Modal>
  );
}
