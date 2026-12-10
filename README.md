# Kanban君

Kanban君（リポジトリ名・配布名は KanbanKun）は、複数のプロジェクトを社内チームで進捗管理する Web アプリです。
プロジェクト → マイルストーン → タスク の3階層で、次のことができます。

- ガントチャート（プロジェクト別・全体、日/週/月表示、ドラッグで日程変更、依存関係の矢印と日程の矛盾チェック）
- カンバン、タスク一覧（担当者・業務区分などで絞り込み）、日ごとの実績工数入力
- テンプレート: プロジェクトテンプレート（既存プロジェクトから保存可）、タスクセット、単体のタスク雛形。
  日程は稼働日数で持ち、使うときに休日を考慮して日付を決めます
- 休日設定（土日休み＋指定休日・指定稼働日）
- ダッシュボード（進捗と予定との差、期限超過、業務区分別の予定/実績工数、直近のマイルストーン）
- 担当者の負荷ヒートマップ（週/月、予定工数を稼働日に按分し、稼働上限を超えたら警告。実績と並べて見られる）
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

本番サーバーでは `npm install` もビルドもしません。必要なものを全部まとめた zip を置いて、Node.js で起動するだけです。

### 配布用 zip を作る（開発機で）

```powershell
npm run pack
```

ビルドしてから `release/kanbankun-<日付>-<コミット>.zip` を作ります。
中身はビルド済みの `apps/server/dist`・`apps/web/dist` と、実行に必要な `node_modules`（Excel 出力に使う exceljs とその依存）です。
ほかに、このソフトの `LICENSE` と、同梱するライブラリの著作権表示とライセンス本文をまとめた `THIRD-PARTY-NOTICES.txt` も入れます。
作った zip は GitHub の [Releases](https://github.com/gdm-eng/KanbanKun/releases) にも置いています。

### サーバーに置いて起動する

zip を好きな場所（例: `C:\apps\`）に展開します。zip の中は `kanbankun-<日付>-<コミット>` というフォルダ1つにまとまっているので、`C:\apps\kanbankun-20261210-09eaa36\` のようなフォルダができます。そのフォルダで:

```powershell
node apps/server/dist/index.js
```

`http://<サーバー名>:3000` で開けます。画面と API は同じポートで配信されます。
DB は既定でそのフォルダの中の `data/app.db`（上の例なら `C:\apps\kanbankun-20261210-09eaa36\data\app.db`）に作られます。

**更新するとき:** サービスを止め、新しい zip を展開して `data` フォルダ（`DB_PATH` を別の場所にしている場合は不要）を新しいフォルダへコピーし、サービスの `AppDirectory` を新しいフォルダに向けて起動します。DB のマイグレーションは起動時に自動で適用されます。
フォルダ名はリリースごとに変わるので、既定のままだと DB も新しいフォルダへ移すことになります。`DB_PATH` をアプリのフォルダの外（例: `C:\apps\data\app.db`。バージョンごとのフォルダと並ぶ場所）にしておくと、更新のたびに DB を移さずに済みます。

| 環境変数 | 既定値 | 内容 |
|---|---|---|
| `PORT` | `3000` | 待ち受けポート |
| `HOST` | `0.0.0.0` | 待ち受けアドレス |
| `DB_PATH` | `data/app.db` | SQLite ファイルの場所 |
| `ADMIN_PASSWORD` | （ランダム） | 初回起動時に作る `admin` のパスワード |
| `BASE_PATH` | （なし） | `http://サーバー/kanbankun/` のようにフォルダの形で公開するときのパス（例: `/kanbankun`）。画面も API もこの下に置く |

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
nssm install KanbanKun "C:\Program Files\nodejs\node.exe" "apps\server\dist\index.js"
```

```powershell
nssm set KanbanKun AppDirectory "<このフォルダのフルパス>"
```

```powershell
nssm set KanbanKun AppEnvironmentExtra PORT=3000 DB_PATH=C:\apps\data\app.db
```

```powershell
nssm start KanbanKun
```

`DB_PATH` のフォルダ（例の `C:\apps\data`）がなければ、起動時に作られます。すでに既定の場所（アプリのフォルダの `data`）で使っていた場合は、サービスを止めてから `app.db` をそこへ移してください。

### HTTPS について（推奨）

Basic 認証は、HTTP のままだとパスワードが暗号化されずにネットワークを流れます。社内 LAN でも、IIS（URL Rewrite + ARR）や Apache をリバースプロキシにして HTTPS で公開し、Node は `HOST=127.0.0.1` でそのマシンの中からだけ受け付ける構成をおすすめします。

### Apache の下に `/kanbankun` として置く

PHP のサイトなどを公開している Apache に、`http://<サーバー名>/kanbankun/` として追加できます。Apache が `/kanbankun` へのアクセスを Node に中継します（既存のサイトはそのまま動きます）。

1. Node 側は `BASE_PATH=/kanbankun` を付けて、そのマシンの中からだけ受け付けるようにします。

```powershell
nssm set KanbanKun AppEnvironmentExtra HOST=127.0.0.1 PORT=3000 BASE_PATH=/kanbankun DB_PATH=C:\apps\data\app.db
```

2. `httpd.conf` で `mod_proxy` と `mod_proxy_http` の `LoadModule` の行を有効にし、既存のサイトの設定（`<VirtualHost>` があればその中）に次を足して、Apache を再起動します。

```apache
ProxyPass        /kanbankun http://127.0.0.1:3000/kanbankun
ProxyPassReverse /kanbankun http://127.0.0.1:3000/kanbankun
```

- パスの頭を外さずにそのまま転送します（`BASE_PATH` と同じ `/kanbankun` を両側に書く）。
- ログイン（Basic 認証）はアプリ側で行うので、Apache 側でこのパスに認証をかけないでください。
- `BASE_PATH` を付けると、`/kanbankun` の外（`http://<サーバー名>:3000/` を含む）では何も表示しません（404）。

### バックアップ

管理者は、画面右上の「バックアップ」から、動かしたままの DB をファイル（`kanbankun-backup-日付-時刻.db`）としてダウンロードできます。戻し方も同じ画面に書いてあります。

サーバー上で取る場合は、次の方法もあります。

アプリを止めていれば、DB のファイル（既定は `data/app.db`、`DB_PATH` を設定していればその場所）と、同じ場所の `app.db-wal` をコピーするだけです。止めずにコピーする場合は、次のコマンドで一貫したコピーが取れます。

```powershell
node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('data/app.db').exec(\"VACUUM INTO 'backup.db'\")"
```

## 構成

```
packages/shared   画面とサーバーで共有する型・入力チェック・計算（進捗率、稼働日）
apps/server       API サーバー（Hono + node:sqlite）。Basic 認証、楽観ロック
apps/web          画面（React + Vite + Tailwind CSS）
```

## ライセンス

Copyright (C) 2026 Shu Wakabayashi

[GNU Affero General Public License v3.0](LICENSE) またはそれ以降のバージョン（AGPL-3.0-or-later）で公開しています。

- 社内で使う・改造するのは自由です。改造したものをネットワーク越しに使ってもらうときは、使う人がその改造版のソースコードを入手できるようにする必要があります（AGPL 第13条）。画面の「使い方」のいちばん下にソースコードへのリンクがあるので、改造版を置くときは `apps/web/src/pages/HelpPage.tsx` の `SOURCE_URL` を、改造版のソースの置き場所に書き換えてください。
