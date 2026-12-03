# 複数プロジェクト進捗管理Webアプリ 仕様・実装計画

## Context
社内チーム（メンバー10〜50人、プロジェクト10〜30件）の進捗管理を、いま使っているExcel/スプレッドシートからWebアプリに移す。ガントチャート・カンバン・担当者の負荷・全体の進捗率をひとつのアプリで見られるようにする。リポジトリはまだ空なので、ゼロから作る。

## 決まった仕様
| 項目 | 内容 |
|---|---|
| 階層 | プロジェクト → マイルストーン → タスク |
| プロジェクトなしのタスク | どのプロジェクトにも属さないタスク（`tasks.milestone_id` が NULL）も持てる。カンバンの「タスクを追加」から作り、あとからマイルストーンに入れられる（逆にプロジェクトから外すことはしない）。依存関係は設定できない。一覧・カンバン・負荷・実績・ダッシュボード・Excel には「プロジェクトなし」として出る。ガントには出ない |
| タスク項目 | 名前、説明、状態、担当者、**業務区分**、開始日、期限、進捗率(%)、予定工数(h)、依存関係(終了→開始) |
| 待ちタスク | タスク種別 `work`/`wait`。wait（納入待ちなど）は工数を持たず、期間と依存関係だけを持つ。担当者（フォローする人）は任意で、待ち相手のメモ欄がある。進捗率の集計と負荷ヒートマップには含めない。ガントでは点線のバーで区別する。テンプレートにも含められる |
| 業務区分 | 管理者がマスタで登録する（例: 設計/開発/営業/事務）。一覧・カンバン・ガント・負荷でフィルタでき、ダッシュボードで区分別の予定/実績工数を集計する |
| プロジェクトテンプレート | マイルストーン・タスクの構成、相対日程（PJ開始日からの稼働日オフセットと所要稼働日数）、依存関係を保存する。作成時に開始日を入れると、休日を考慮して日付を自動で計算する。既存プロジェクトから保存することもできる |
| タスクテンプレート | ①単体の雛形（名前・説明・業務区分・予定工数）②タスクセット（複数タスク＋依存＋相対日程）。既存のマイルストーンに、基準日を指定して追加する |
| 実績工数 | 日付ごとに時間を記録（日報形式）。タスクの実績＝合計 |
| 進捗率の集計 | マイルストーン/プロジェクトは予定工数で加重平均（工数が未入力なら単純平均） |
| 権限 | 全員が閲覧・編集できる。管理者だけがユーザー管理・休日設定をできる |
| 認証 | Basic認証で一人ずつ別のID。ユーザーはDBで管理（bcryptでハッシュ化）。更新者を記録する |
| 同期 | リロードで反映。同時編集は楽観ロック（versionカラム）で検知 |
| 休日 | 土日は休みが基本。管理画面で「指定休日」（祝日・年末年始など）と「指定稼働日」（休日出勤の土曜など）を登録する。祝日は内蔵しない |
| 負荷表示 | メンバー×期間のヒートマップ。粒度を週/月で切替え、長期でも見られるようにする。予定工数を期間内の稼働日に按分し、稼働上限（ユーザーごと、初期値8h/日）を超えたら赤 |
| 通知 | 当面なし |
| Excel | エクスポートだけ（タスク一覧・実績工数） |
| 稼働環境 | 社内のWindows PC/サーバー、Dockerなし。Node.jsを常駐させ、必要ならIIS/Apacheをリバースプロキシにする |

## 技術構成
- **言語**: TypeScriptのモノレポ（npm workspaces）: `apps/web`、`apps/server`、`packages/shared`
- **フロント**: React + Vite、TanStack Query、React Router、Tailwind CSS
  - カンバン: `@dnd-kit`
  - ガント: SVGで自作（休日の網掛け・依存矢印・マイルストーン◆を自由に描くため）
- **サーバー**: Hono（@hono/node-server）。ビルド済みのフロントも同じプロセスで配信し、ポート1つで動かす
- **DB**: SQLite（better-sqlite3）＋ Drizzle ORM。DBサーバーのインストールが不要で、この規模なら十分。バックアップはファイルをコピーするだけ
- **Excel出力**: `exceljs`
- **共通型・検証**: `zod`のスキーマを `packages/shared` に置き、フロントとサーバーで共有する
- **常駐化**: NSSM（または node-windows）でWindowsサービスとして登録する。IISを使うならARRでリバースプロキシする
- 注意: Basic認証はHTTPだとパスワードが平文で流れる。社内LANでも、IIS側でHTTPSにする構成を推奨し、手順書に書く

## データモデル（主要テーブル）
- `users`(id, login_id, name, password_hash, is_admin, daily_capacity_h, active)
- `projects`(id, name, description, start_date, end_date, status, version, updated_by, updated_at)
- `milestones`(id, project_id, name, due_date, sort_order, version, …)
- `categories`(id, name, color, sort_order, active) ※業務区分
- `templates`(id, kind[project/task_set/task], name, description, created_by)
- `template_milestones`(id, template_id, name, offset_days, sort_order)
- `template_tasks`(id, template_id, template_milestone_id?, kind, name, description, category_id, estimate_h, offset_days, duration_days, sort_order)
- `template_task_dependencies`(predecessor_id, successor_id)
- `tasks`(id, milestone_id, kind[work/wait], waiting_for, name, description, category_id, status[todo/doing/done/hold], assignee_id, start_date, due_date, progress, estimate_h, sort_order, kanban_rank, version, updated_by, updated_at)
- `task_dependencies`(predecessor_id, successor_id)
- `work_logs`(id, task_id, user_id, work_date, hours, note)
- `calendar_overrides`(date, type[holiday/workday], name) ※稼働日の判定: 指定があればその種別、なければ土日だけ休み

## 段階的リリース
**フェーズ1: 基盤＋カンバン**
- モノレポの雛形、DBスキーマ・マイグレーション、Basic認証のミドルウェア、初期管理者を作るシードスクリプト
- ユーザー管理画面・業務区分マスタ（管理者だけ）
- プロジェクト/マイルストーン/タスクのCRUDと一覧（フィルタ: 担当者・状態・期限・業務区分）
- 単体タスクの雛形（作成・呼び出し）
- カンバン（状態の列をドラッグで移動。列内の上下の並びもドラッグで自由に変えられ、全員で共有する（`tasks.kanban_rank`）。新しいタスクは一番下。プロジェクトを横断して見られる）
- 実績工数の入力（タスク詳細から追記＋「自分の今週」入力画面）
- 楽観ロック（version不一致なら409を返し、画面で再読込を促す）

**フェーズ2: ガント＋依存関係**
- プロジェクト別ガントと全プロジェクトの俯瞰ガント（日/週/月ズーム）。「休日を詰めて表示」で非稼働日の列を隠せる（設定はブラウザに保存）。詰めているときのドラッグは稼働日単位で動く
- 休日（土日・指定休日。指定稼働日は除く）の網掛け、休日/稼働日の管理画面
- 依存関係の登録と矢印表示。先行タスクより前に始まるタスクを警告
- バーのドラッグで日付を変更
- 実績を入力した日は、タスクの行のその日の列を緑で塗る（全員分の時間の合計で4段階: 2h未満/4h未満/6h未満/6h以上）。バーの予定期間の外の日も塗る。休日を詰めているときは、隠れた日の実績は出さない
- プロジェクトテンプレート・タスクセット（相対日程と依存を含む。稼働日計算と依存がそろうこのフェーズで作る）

**フェーズ3: ダッシュボード＋負荷＋Excel**
- プロジェクト一覧ダッシュボード（加重進捗率、予定進捗との差、遅延タスク数、予定/実績工数、業務区分別の工数集計）
- 負荷ヒートマップ（週/月を切替え、期間を指定、セルをクリックすると内訳のタスク）
- Excelエクスポート

## 進捗率計算の定義（shared に関数として置く）
- タスク: 入力された progress（done にしたら100%）
- 集計: work タスクだけで Σ(progress × estimate_h) / Σ(estimate_h)。estimate_hの合計が0なら単純平均（waitは除く）
- 予定進捗（遅れ判定用）: 今日までに経過した稼働日数 ÷ 全稼働日数

## 検証方法
- `packages/shared` の計算ロジック（進捗率、稼働日の按分、休日判定、テンプレートの相対日程→実日付の変換）はVitestで単体テスト
- サーバーAPIはVitestとHonoの `app.request()` で結合テスト（認証、409の衝突、CRUD）
- フェーズごとに `npm run build && npm start` で本番相当の起動をし、ブラウザペインで操作確認（ログイン→プロジェクト作成→カンバン移動→ガント表示→ヒートマップ→Excel出力）
- 最後にWindowsサービス登録の手順をREADMEに書き、実際に登録して再起動後も動くか確認する
