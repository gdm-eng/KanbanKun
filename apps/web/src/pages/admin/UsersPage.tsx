import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { NO_GROUP_LABEL, type User } from '@kanbankun/shared';
import { api, useGroups, useMe, useUsers } from '../../api.ts';
import { Field, fmtH, Loading, Modal } from '../../components/ui.tsx';

export function UsersPage() {
  const me = useMe();
  const users = useUsers();
  const groups = useGroups();
  const groupName = (id: number | null) => groups.data?.find((g) => g.id === id)?.name;
  const [editing, setEditing] = useState<{ u?: User } | null>(null);
  if (me.data && !me.data.is_admin) return <p>管理者のみ利用できます</p>;

  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <h1 className="text-lg font-bold">ユーザー管理</h1>
        <button className="btn btn-primary ml-auto" onClick={() => setEditing({})}>＋ ユーザー</button>
      </div>
      <Loading q={users} />
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">ログインID</th><th className="th">名前</th><th className="th">グループ</th><th className="th">権限</th><th className="th text-right">稼働上限/日</th><th className="th">状態</th></tr></thead>
          <tbody>
            {users.data?.map((u) => (
              <tr key={u.id} className={`cursor-pointer hover:bg-slate-50 ${u.active ? '' : 'text-slate-400'}`} onClick={() => setEditing({ u })}>
                <td className="td font-mono">{u.login_id}</td>
                <td className="td">{u.name}</td>
                <td className="td">{groupName(u.group_id) ?? <span className="text-slate-400">{NO_GROUP_LABEL}</span>}</td>
                <td className="td">{u.is_admin ? '管理者' : '一般'}</td>
                <td className="td text-right tabular-nums">{fmtH(u.daily_capacity_h)}</td>
                <td className="td">{u.active ? '有効' : '無効'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <UserDialog u={editing.u} isSelf={editing.u?.id === me.data?.id} onClose={() => setEditing(null)} />}
    </div>
  );
}

function UserDialog({ u, isSelf, onClose }: { u?: User; isSelf: boolean; onClose: () => void }) {
  const groups = useGroups();
  const [f, setF] = useState({
    group_id: u?.group_id?.toString() ?? '',
    login_id: u?.login_id ?? '',
    name: u?.name ?? '',
    password: '',
    is_admin: u?.is_admin ?? false,
    daily_capacity_h: u?.daily_capacity_h?.toString() ?? '8',
    active: u?.active ?? true,
  });
  const save = useMutation({
    mutationFn: () => {
      const common = { name: f.name, is_admin: f.is_admin, daily_capacity_h: Number(f.daily_capacity_h), group_id: f.group_id ? Number(f.group_id) : null };
      if (!u) return api('POST', '/users', { ...common, login_id: f.login_id, password: f.password });
      return api('PUT', `/users/${u.id}`, { ...common, active: f.active, ...(f.password ? { password: f.password } : {}) });
    },
    onSuccess: onClose,
  });
  const remove = useMutation({ mutationFn: () => api('DELETE', `/users/${u!.id}`), onSuccess: onClose });

  return (
    <Modal title={u ? 'ユーザーを編集' : 'ユーザーを追加'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="ログインID（半角英数字）">
            <input className="input font-mono" value={f.login_id} onChange={(e) => setF({ ...f, login_id: e.target.value })} required disabled={!!u} autoFocus={!u} />
          </Field>
          <Field label="名前"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
          <Field label={u ? '新しいパスワード（変更するときだけ）' : 'パスワード（8文字以上）'}>
            <input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required={!u} minLength={8} />
          </Field>
          <Field label="稼働上限（時間/日）">
            <input className="input" type="number" min={0} max={24} step={0.5} value={f.daily_capacity_h} onChange={(e) => setF({ ...f, daily_capacity_h: e.target.value })} />
          </Field>
          <Field label="グループ">
            <select className="input" value={f.group_id} onChange={(e) => setF({ ...f, group_id: e.target.value })}>
              <option value="">{NO_GROUP_LABEL}</option>
              {groups.data
                ?.filter((g) => g.active || g.id === u?.group_id)
                .map((g) => <option key={g.id} value={g.id}>{g.name}{g.active ? '' : '（無効）'}</option>)}
            </select>
          </Field>
        </div>
        <div className="flex gap-6 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={f.is_admin} disabled={isSelf} onChange={(e) => setF({ ...f, is_admin: e.target.checked })} /> 管理者
          </label>
          {u && (
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={f.active} disabled={isSelf} onChange={(e) => setF({ ...f, active: e.target.checked })} /> 有効（外すとログインできなくなります）
            </label>
          )}
        </div>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={save.isPending}>保存</button>
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          {u && !isSelf && (
            <button
              type="button"
              className="btn btn-danger ml-auto"
              disabled={remove.isPending}
              title="担当タスクや実績などの記録がないユーザーだけ削除できます"
              onClick={() => confirm(`ユーザー「${u.name}」を削除します。元に戻せません。よろしいですか？`) && remove.mutate()}
            >
              削除
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
