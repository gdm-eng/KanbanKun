import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addDays, todayString, type ProjectSummary } from '@kanbankun/shared';
import { get, useUsers } from '../api.ts';
import { apiUrl } from '../basePath.ts';
import { Field, Modal } from './ui.tsx';

/** API の Excel 出力の URL。ブラウザがそのままダウンロードする（認証は画面と同じ） */
export const exportUrl = (path: string, params: URLSearchParams | Record<string, string>) => {
  const q = new URLSearchParams(params);
  for (const [k, v] of [...q]) if (!v) q.delete(k);
  return apiUrl(`/export/${path}${q.size ? `?${q}` : ''}`);
};

/** ダッシュボードからの Excel 出力（タスク一覧 / 実績工数） */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const users = useUsers();
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') });
  const today = todayString();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [userId, setUserId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [includeClosed, setIncludeClosed] = useState(false);

  return (
    <Modal title="Excel出力" onClose={onClose}>
      <section className="mb-5">
        <h3 className="mb-2 text-sm font-semibold">タスク一覧</h3>
        <p className="mb-2 text-xs text-slate-500">担当者や業務区分で絞り込んで出したいときは、「タスク一覧」画面の「Excel出力」を使うと、画面の絞り込み条件のまま出力できます。</p>
        <div className="flex flex-wrap items-center gap-3">
          <select className="input w-auto" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">全プロジェクト</option>
            {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {!projectId && (
            <label className="flex items-center gap-1 text-sm text-slate-600">
              <input type="checkbox" checked={includeClosed} onChange={(e) => setIncludeClosed(e.target.checked)} /> 完了プロジェクトも含める
            </label>
          )}
          <a className="btn btn-primary ml-auto" href={exportUrl('tasks.xlsx', { project_id: projectId, include_closed: includeClosed ? '1' : '' })} download>
            ダウンロード
          </a>
        </div>
      </section>

      <section className="border-t border-slate-200 pt-4">
        <h3 className="mb-2 text-sm font-semibold">実績工数（明細＋担当者×プロジェクトの集計）</h3>
        <p className="mb-2 text-xs text-slate-500">「その他雑務」の時間も含みます。プロジェクトで絞り込んだときは含みません。</p>
        <div className="mb-2 grid grid-cols-2 gap-3">
          <Field label="期間（から）"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="期間（まで）"><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="担当者">
            <select className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">全員</option>
              {users.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </Field>
          <Field label="プロジェクト">
            <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">全プロジェクト</option>
              {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-sm" onClick={() => { setFrom(`${today.slice(0, 7)}-01`); setTo(today); }}>今月</button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const firstThis = `${today.slice(0, 7)}-01`;
              const lastPrev = addDays(firstThis, -1);
              setFrom(`${lastPrev.slice(0, 7)}-01`);
              setTo(lastPrev);
            }}
          >
            先月
          </button>
          <a className="btn btn-primary ml-auto" href={exportUrl('worklogs.xlsx', { from, to, user_id: userId, project_id: projectId })} download>
            ダウンロード
          </a>
        </div>
      </section>
    </Modal>
  );
}
