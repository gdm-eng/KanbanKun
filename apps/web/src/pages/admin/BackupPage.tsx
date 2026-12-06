import { apiUrl } from '../../basePath.ts';

/** DB のバックアップ（管理者のみ）。リンクからそのままダウンロードする（認証は画面と同じ） */
export function BackupPage() {
  return (
    <div className="max-w-2xl">
      <h1 className="mb-3 text-lg font-bold">バックアップ</h1>
      <div className="card space-y-3 p-4 text-sm">
        <p>
          今のデータベースを、1つのファイル（<code>kanbankun-backup-日付-時刻.db</code>）としてダウンロードします。
          アプリを動かしたまま取れます。ほかの人が編集中でも、その時点の一貫した内容になります。
        </p>
        <a className="btn btn-primary inline-block" href={apiUrl('/admin/backup')} download>
          バックアップをダウンロード
        </a>
        <p className="text-slate-600">
          ファイルにはすべてのプロジェクト・タスク・実績と、ユーザーの情報（パスワードはハッシュ化済み）が入っています。
          社外に出さず、安全な場所に保管してください。
        </p>
      </div>
      <div className="card mt-4 space-y-2 p-4 text-sm">
        <h2 className="font-semibold">戻すとき（サーバーで作業）</h2>
        <ol className="list-decimal space-y-1 pl-5">
          <li>アプリのサービスを止める（例: <code>nssm stop KanbanKun</code>）</li>
          <li>
            今の DB ファイル（既定は <code>data/app.db</code>）と、同じ場所の <code>app.db-wal</code>・<code>app.db-shm</code> を別の場所に退避する
          </li>
          <li>バックアップのファイルを <code>app.db</code> という名前でそこに置く</li>
          <li>サービスを起動する（例: <code>nssm start KanbanKun</code>）</li>
        </ol>
      </div>
    </div>
  );
}
