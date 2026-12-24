# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 概要

アプリ名は「Kanban君」（リポジトリ名・パッケージ名・配布 zip などの英字表記は `KanbanKun`／`kanbankun`）。複数のプロジェクト（プロジェクト → マイルストーン → タスク）を社内チームで進捗管理する Web アプリ。Docker なしの Windows サーバーに置く前提。画面の文言・ドキュメント・コミットメッセージは日本語で書く。ライセンスは AGPL-3.0-or-later で、「使い方」ページの最後にソースコードへのリンク（`SOURCE_URL`）を出している。決まった仕様は `docs/spec.md`、本番への配置手順（NSSM でのサービス化、IIS/HTTPS、バックアップ）は `README.md` にある。

## コマンド

```powershell
npm install
npm run dev          # サーバー（tsx watch, :3000）と Vite（:5173、/api は :3000 に転送）を concurrently で同時起動
npm test             # vitest: packages/*/src/**/*.test.ts と apps/server/src/**/*.test.ts
npx vitest run apps/server/src/phase2.test.ts          # ファイルを1つだけ
npx vitest run -t "循環"                                # テスト名で絞る
npm run typecheck    # shared・server・web の tsc（すべて noEmit）
npm run build        # vite build（apps/web/dist）→ tsup（apps/server/dist/index.js）
npm start            # node apps/server/dist/index.js（API とビルド済み画面を同じポートで配信）
npm run pack         # build してから release/ に本番用 zip（dist＋exceljs の node_modules＋LICENSE＋THIRD-PARTY-NOTICES.txt。NOTICES は本番用依存のライセンス本文から自動生成）を作る。本番サーバーでは npm install できない
node apps/server/dist/index.js user <ログインID> <名前> <パスワード> [--admin]   # ユーザー作成
node apps/server/dist/index.js passwd <ログインID> <パスワード>                  # パスワード再設定
```

環境変数: `PORT`（3000）、`HOST`（0.0.0.0）、`DB_PATH`（`data/app.db`）、`BASE_PATH`（なし。`/kanbankun` で `http://サーバー/kanbankun/` に置く）、`ADMIN_PASSWORD`（ユーザーが1人もいないときだけ使う。未指定なら初回起動時にランダムなパスワードをコンソールに表示）。`.claude/launch.json` は本番ビルドを `data/dev.db` と開発専用の管理者パスワードで起動する設定。リンターは入れていない。

DB に Node 組み込みの `node:sqlite` を使うので、Node 22.13 以上が必要（開発は Node 26）。

## アーキテクチャ

npm workspaces のモノレポで、すべて TypeScript。

- `packages/shared`: server と web の両方が **TS ソースのまま** 読み込む（`main: src/index.ts`、import は `.ts` 拡張子付き）。zod の入力スキーマ、API の型、業務ロジックの計算（稼働日カレンダー、進捗率の集計、依存関係の循環・違反判定、テンプレートの相対日程の解決、負荷の按分）をここに置く。新しい業務ルールもここに書き、両側とテストで共有する。
- `apps/server`: `@hono/node-server` 上の Hono。DB は `node:sqlite` を `db.ts` の薄いヘルパー（`all/get/run/tx`）経由で使い、SQL を直接書く（ORM なし）。`app.ts` の `createApp(db)` が `routes/*.ts` をすべて `/api` に載せ、そのあと `apps/web/dist` を SPA として配信する。テストは `createApp(openDb(':memory:'))` を作り、Basic 認証ヘッダー付きで `app.request()` を呼ぶ。
- `apps/web`: React 19 + Vite + TanStack Query + React Router 7 + Tailwind v4。`.btn`・`.input`・`.th`・`.td` などの共通クラスは `src/index.css` で定義している。ガントチャートは SVG の手書き（`components/GanttChart.tsx`）。

### 全体にかかわる約束ごと（データの流れを変える前に読む）

- **認証:** 静的ファイルも含めて、**すべて** をユーザーごとの HTTP Basic 認証の内側に置く（`auth.ts`）。パスワードは scrypt でハッシュ化する。検証済みのヘッダーは5分間キャッシュするので、ユーザー情報を変えたら `clearAuthCache()` を呼ぶ。画面側は URL を `location.origin` から組み立てる。`http://user:pass@host/` の形で開くと、相対パスの `fetch` が失敗するため。ログアウト（`routes/logout.ts`）は、正しい認証情報にも一度だけ 401 を返して、ブラウザに忘れさせる方式。realm はふだんの 401 と同じにする。
- **BASE_PATH（サブパスでの公開）:** サーバーは `createApp` の `basePath` の下に画面も API もまとめて載せ、index.html に `<base href="<basePath>/">` を入れて返す。画面は Vite の `base: './'`（アセットは相対パス）でビルドし、`basePath.ts` の `BASE_PATH`（`<base>` から読む）を API の URL（`apiUrl()`）と React Router の `basename` に使う。画面で URL を組み立てるときは `location.origin + '/api'` と直接書かず `apiUrl()` を使い、`<a href="/...">` も書かない（ルーターの `Link`・`navigate` を使う）。
- **楽観ロック:** `projects`・`milestones`・`tasks` には `version`・`updated_by`・`updated_at` がある。更新は `repo.ts` の `updateVersioned()` を通し、クライアントは読み込んだときの `version` を送る。一致しなければ 409（`code: 'conflict'`）を返す。画面側は `main.tsx` の `MutationCache` がまとめて処理する。保存に失敗したら alert を出し、衝突なら全データを取り直し、保存に成功したら全クエリを無効化する。各画面で個別に無効化を書く必要はない。
- **Zod 4 の落とし穴:** 更新用スキーマは、デフォルト値なしで項目を1つずつ書く。作成用スキーマから `.partial()` で作ってはいけない。zod 4 は optional の中でも `.default()` を適用するため、送られていない項目がデフォルト値で上書きされてしまう。
- **日付:** どこでも `'YYYY-MM-DD'` の文字列で扱い、計算は `calendar.ts` が UTC で行う。稼働日は「土日休み」を基本とし、`calendar_overrides` テーブル（`holiday` / `workday`）で上書きする。祝日は内蔵しない。
- **日付の入力欄:** 画面では `<input type="date">` を直接書かず、`components/DateInput.tsx` を使う（年・月・日を自動で移る。値は同じ `'YYYY-MM-DD'`、未入力・途中なら `''`）。打ち方の決まりは shared の `dateEntry.ts`。
- **マイグレーション:** `db.ts` の `MIGRATIONS` 配列に追記していく方式で、適用済みの番号は `PRAGMA user_version` に持つ。新しい要素を末尾に足すだけにし、既存の要素は変更しない。マイグレーション中は外部キーを止めている（テーブルを作り直すときに `DROP TABLE` で参照元が消えないように）。適用後に `foreign_key_check` で確かめる。`tasks` にはトリガーがある（`kanban_rank` の割り当て、`completed_at` の記録）。`tasks` を作り直すマイグレーションでは、`DROP TABLE` で消えるのでトリガーも作り直す。
- **完了日時:** `tasks.completed_at` は、状態が `done` になったときにトリガーが記録し、`done` 以外に戻したら NULL にする。アプリ側で書く必要はない。カンバンは `queryTasks` の `done_since` で、古い完了タスクを隠す。同じように `todo_start_to` で、開始日（なければ期限）が先の未着手タスクを隠す（日付のないタスクと未着手以外は残す）。どちらも期間は画面で選び、ブラウザに保存する。
- **タスクの状態:** `todo`・`doing`・`hold`（表示は「待ち」）・`stalled`（停滞中）・`done`。種別の `wait`（これも表示は「待ち」）とは別のもの。「未完了」で絞り込むときは、値を並べて書かず shared の `OPEN_TASK_STATUS_QUERY` を使う。
- **タスク種別:** `work`（作業）と `wait`（納入待ちなどの待ち）。待ちタスクは `estimate_h` を持たず、進捗率の集計と負荷からは除外する。ただし期限超過には数え、依存関係も設定できる。
- **進捗率:** マイルストーン・プロジェクトの進捗率は、作業タスクの予定工数による加重平均（工数がなければ単純平均）。`done` は100%として扱う。「予定より遅れ」は 進捗率 + 10 < 予定進捗 のとき。予定進捗 ＝ 経過した稼働日 ÷ 全稼働日。
- **次のマイルストーンと進捗状況:** プロジェクト一覧の「次のマイルストーン」は、shared の `nextMilestone` で決める（並び順で最初の、済んでいないもの。タスクがすべて完了、またはタスクがなく期日が過ぎていれば済んだとみなす）。「進捗状況」は `projects.status_note`（複数行）で、`[[ ]]` で囲んだところを青字で表示する（shared の `statusNote.ts`、画面は `components/StatusNote.tsx`）。内容が変わったときだけ、サーバーが `status_note_updated_at` を記録する。
- **並び順:** マイルストーンとタスクの `sort_order` は、プロジェクト詳細の一覧（`components/MilestoneList.tsx`）で変える。`PUT /api/projects/:id/milestone-order` と `POST /api/tasks/:id/move` が、1 から振り直す。並び順だけの変更では `version` を進めない（カンバンの `kanban_rank` と同じ）。別のマイルストーンへ移すときは進める。
- **依存関係:** 終了→開始。同じプロジェクト内のタスク同士だけで、循環はサーバー側で拒否する（`wouldCreateCycle`）。日程が依存に反する場合（後続の開始日が先行の期限以前）は警告を出すだけで、保存は止めない。
- **マイルストーンの期日超え:** マイルストーンは期日（`due_date`）だけを持ち、開始日はない。前のマイルストーンの時期から始まるタスクは問題にしない。未完了のタスクの期限（なければ開始日）が、属するマイルストーンの期日より後なら警告する（shared の `exceedsMilestone` / `milestoneOverruns`）。依存関係と同じく、警告だけで保存は止めない。警告はガント画面とプロジェクト詳細の `ScheduleWarnings` と、一覧の「期日超え」の印で出す。
- **日程の連動:** ガントの日付変更は `components/GanttSection.tsx` が受け持つ（`GanttChart` は描画とドラッグだけ）。変更案（`SchedulePlan`）は shared の `reschedule.ts` で作る。後続は同じ **稼働日数** だけずらし、休日には置かず、完了したタスクは動かさない。後続の計算には絞り込み前の `allProjects` を使う（見えていない後続も動かすため）。保存は `POST /api/projects/:id/reschedule` で一括し、1件でも version が合わなければ全部やめる。元に戻すのも同じ API。
- **マイガント:** `pages/MyGanttPage.tsx`（`/my-gantt`）。全体ガントと同じ `GanttSection` を使う。プロジェクトなしのタスクは `GET /api/gantt/no-project` で取り、仮のプロジェクト（`NO_PROJECT_ID` = 0、DB にはない）の形にして渡す。その日程の保存だけは `reschedule` ではなく `PUT /api/tasks/:id`。
- **計画の保存（ベースライン）:** `schedule_baselines` と、その時点の日付の控え `schedule_baseline_tasks` / `schedule_baseline_milestones`。今の日程との比較は、画面側で shared の `compareBaseline` を使って計算する。
- **テンプレート:** `templates` テーブルを共有する、別々の2つの仕組みがある。
  - `kind='task'`（単体のタスク雛形）: `routes/templates.ts`、`/api/templates/tasks`。
  - `kind='project' | 'task_set'`: `routes/structuredTemplates.ts`。マイルストーンとタスクを、基準日からの **稼働日** 数（`offset_days`/`duration_days`）で保存する。API 上は key で識別する（保存済みは `m<ID>` / `t<ID>`、新規は任意の文字列）。保存するたびに中身を丸ごと書き直す。テンプレートを使うときは `resolveRelativeDates` で休日を避けて日付を決める。
- **タスク一覧の絞り込み:** `repo.ts` の `queryTasks` を、`GET /api/tasks` と Excel 出力の両方で使う。画面側は絞り込み条件を URL のクエリに持つ（`useTaskFilters`）。`project_id` か `include_closed=1` を指定しない限り、完了したプロジェクトは除外する。
- **プロジェクトなしのタスク:** `tasks.milestone_id` は NULL を許す（カンバンから `POST /api/tasks` で作る）。タスクから milestones・projects へは必ず `LEFT JOIN` し、`TaskRow.project_id` などが null になる前提で書く。`project_id=none` で絞り込める。依存関係は設定できない。
- **ユーザーの並び順:** どの画面でもログイン ID の順（`GET /api/users` は有効な人を先にして `login_id` 順。画面で並べ直すときは shared の `compareLoginId`）。カンバンの担当者レーンだけは自分を先頭にする。
- **グループ:** `user_groups`（SQLite の予約語を避けた名前）と `users.group_id`（1人1グループ）。タスクのグループは担当者の今の所属で決まり、`TaskRow.assignee_group_id` に入る。`queryTasks` は `group_id`（`none` でグループなし・未割当）で絞り込める。カンバンの担当者レーンをまたぐ移動は `kanban-move` に `assignee_id` を送る。
- **区分のマスタ:** 「業務区分」（`categories`、タスクの分類）と「プロジェクト区分」（`project_categories`、`projects.category_id`。開発・改造など）は別のテーブル。どちらも名前・色・並び順・有効の4項目で、API は `admin.ts` の `masterRoutes` で共通化し、登録画面も `CategoriesPage.tsx` の `MasterPage` を共有する。
- **負荷ヒートマップ:** 画面側で shared の `computeWorkload` を使って計算する。予定工数を開始日〜期限の稼働日に均等に割り振り、週または月ごとに集計して、`daily_capacity_h × 稼働日数` と比べる。完了したタスク・プロジェクトも含める。実績は `GET /api/workload/actuals`（その他雑務は `task_id` が null）を `computeActuals` で同じ期間にまとめる。予定は担当者、実績は記録した人で数える。
- **その他雑務:** タスクに結び付かない実績は `misc_logs`（人×日で1行）に持ち、`work_logs` とは別にする（`/api/misc-logs`、表示名は shared の `MISC_LABEL`）。今週の実績（`dashboard.ts`）と Excel の実績工数では足し合わせ、プロジェクトで絞り込んだときは含めない。業務区分別の工数では、月ごとの表（`/api/dashboard/category-hours`）の最後の行にだけ出す。全期間の表は完了したプロジェクトが抜けるので、増え続ける雑務は並べない。月ごとの予定は、負荷と同じ `spreadEstimate` で割り振る。
- **プロジェクトを開く:** 詳細は `/projects/:id`。`?view=list|gantt` で表示を指定でき、なければ前に使った表示（ブラウザに保存）。上のメニューの ▾（`components/ProjectMenu.tsx`）で詳細から別の詳細へ直接移れるので、詳細の中身は `key={id}` で作り直す。最近開いたものは `recentProjects.ts`。
- **使い方ページ:** `pages/HelpPage.tsx`（`/help`）に、画面の操作をボタン名とともに書いている。操作やボタン名を変えたら、ここも直す。ページ内の目次は `<a href="#...">` ではなく `Link` を使う（`<base>` があるとトップへ移ってしまうため）。

### ビルドの注意点

- `tsup` はサーバーと依存パッケージを1ファイルにまとめるが、`node:sqlite` と `exceljs` だけは外す（exceljs はまとめると動かない）。そのため実行時に `node_modules` が必要で、`scripts/pack.mjs` が exceljs だけを入れた `node_modules` を zip に同梱する（本番サーバーでは npm install できない）。
- `removeNodeProtocol: false` が必要。ないと esbuild が `node:sqlite` を `sqlite` に書き換えてしまい、読み込めなくなる。
