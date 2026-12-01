import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, useMe } from '../api.ts';
import { Field } from '../components/ui.tsx';

/** 自分のパスワード変更 */
export function AccountPage() {
  const me = useMe();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [done, setDone] = useState(false);
  const save = useMutation({
    mutationFn: () => api('PUT', `/users/${me.data!.id}`, { password: pw }),
    onSuccess: () => setDone(true),
  });
  if (!me.data) return null;

  return (
    <div className="max-w-md">
      <h1 className="mb-3 text-lg font-bold">アカウント</h1>
      <p className="mb-4 text-sm text-slate-600">{me.data.name}（{me.data.login_id}）{me.data.is_admin && '・管理者'}</p>
      {done ? (
        <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
          パスワードを変更しました。ブラウザを一度閉じて開き直し、新しいパスワードでログインしてください。
        </p>
      ) : (
        <form className="card space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); if (pw !== pw2) return alert('確認用のパスワードが一致しません'); save.mutate(); }}>
          <h2 className="font-semibold">パスワード変更</h2>
          <Field label="新しいパスワード（8文字以上）"><input className="input" type="password" autoComplete="new-password" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
          <Field label="確認のためもう一度"><input className="input" type="password" autoComplete="new-password" minLength={8} value={pw2} onChange={(e) => setPw2(e.target.value)} required /></Field>
          <button className="btn btn-primary" disabled={save.isPending}>変更する</button>
        </form>
      )}
    </div>
  );
}
