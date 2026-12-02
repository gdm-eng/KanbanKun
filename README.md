# プロジェクト進捗管理

複数のプロジェクトを社内チームで進捗管理する Web アプリです。
プロジェクト → マイルストーン → タスク の3階層で、次のことができます。

- ガントチャート（プロジェクト別・全体、日/週/月表示、ドラッグで日程変更、依存関係の矢印と日程の矛盾チェック）
- カンバン、タスク一覧（担当者・業務区分などで絞り込み）、日ごとの実績工数入力
- テンプレート: プロジェクトテンプレート（既存プロジェクトから保存可）、タスクセット、単体のタスク雛形。
  日程は稼働日数で持ち、使うときに休日を考慮して日付を決めます
- 休日設定（土日休み＋指定休日・指定稼働日）
- ダッシュボード（進捗と予定との差、期限超過、業務区分別の予定/実績工数、直近のマイルストーン）
- 担当者の負荷ヒートマップ（週/月、予定工数を稼働日に按分し、稼働上限を超えたら警告）
- Excel 出力（タスク一覧、実績工数の明細＋担当者×プロジェクト集計）

仕様は [docs/spec.md](docs/spec.md) を見てください。

## 必要なもの

- Node.js 22.13 以上（推奨: 最新の LTS）。DB は Node に組み込みの SQLite を使うので、DB サーバーのインストールは不要です。

## 開発

```powershell
npm install
npm run dev
```

- 画面: http://localhost:5173 （API は 3000 番のサーバーに転送されます）
- 初回起動時に管理者 `admin` が作られ、パスワードがコンソールに表示されます（環境変数 `ADMIN_PASSWORD` で指定もできます）
- テスト: `npm test`、型チェック: `npm run typecheck`

## 本番（社内の Windows サーバー）

```powershell
npm install
npm run build
npm start
```

`http://<サーバー名>:3000` で開けます。画面と API は同じポートで配信されます。
サーバーは `apps/server/dist` のほかに `node_modules`（Excel 出力に使う exceljs）も使うので、サーバー上でも `npm install` してください。

| 環境変数 | 既定値 | 内容 |
|---|---|---|
| `PORT` | `3000` | 待ち受けポート |
| `HOST` | `0.0.0.0` | 待ち受けアドレス |
| `DB_PATH` | `data/app.db` | SQLite ファイルの場所 |
| `ADMIN_PASSWORD` | （ランダム） | 初回起動時に作る `admin` のパスワード |

### ユーザーの追加・パスワードの再設定（コマンドから）

通常は画面の「ユーザー」メニューから行います。管理者のパスワードを忘れたときなどは、次のコマンドを使います。

```powershell
node apps/server/dist/index.js user yamada 山田 初期パスワード --admin
```

```powershell
node apps/server/dist/index.js passwd admin 新しいパスワード
```

### Windows サービスとして常駐させる（NSSM）

[NSSM](https://nssm.cc/) を使うと、PC を再起動しても自動で起動します。管理者権限の PowerShell で:

```powershell
nssm install ProjectScheduling "C:\Program Files\nodejs\node.exe" "apps\server\dist\index.js"
```

```powershell
nssm set ProjectScheduling AppDirectory "<このフォルダのフルパス>"
```

```powershell
nssm set ProjectScheduling AppEnvironmentExtra PORT=3000 DB_PATH=<このフォルダのフルパス>\data\app.db
```

```powershell
nssm start ProjectScheduling
```

### HTTPS について（推奨）

Basic 認証は、HTTP のままだとパスワードが暗号化されずにネットワークを流れます。社内 LAN でも、IIS（URL Rewrite + ARR）や Apache をリバースプロキシにして HTTPS で公開し、Node は `HOST=127.0.0.1` でそのマシンの中からだけ受け付ける構成をおすすめします。

### バックアップ

`data/app.db`（と同じ場所の `app.db-wal`）をコピーするだけです。止めずにコピーする場合は、次のコマンドで一貫したコピーが取れます。

```powershell
node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('data/app.db').exec(\"VACUUM INTO 'backup.db'\")"
```

## 構成

```
packages/shared   画面とサーバーで共有する型・入力チェック・計算（進捗率、稼働日）
apps/server       API サーバー（Hono + node:sqlite）。Basic 認証、楽観ロック
apps/web          画面（React + Vite + Tailwind CSS）
```
