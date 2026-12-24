import type { ProjectStatus, TaskKind, TaskStatus } from './schemas.ts';

export interface User {
  id: number;
  login_id: string;
  name: string;
  is_admin: boolean;
  daily_capacity_h: number;
  active: boolean;
  /** 所属グループ（未所属なら null） */
  group_id: number | null;
}

/** ユーザーのグループ（チーム・課など）。管理者がマスタで登録する */
export interface Group {
  id: number;
  name: string;
  color: string;
  sort_order: number;
  active: boolean;
}

export interface Category {
  id: number;
  name: string;
  color: string;
  sort_order: number;
  active: boolean;
}

/** プロジェクト区分（開発・改造など）。業務区分と同じ形の別マスタ */
export type ProjectCategory = Category;

export interface Audit {
  version: number;
  updated_by: number | null;
  updated_by_name?: string | null;
  updated_at: string;
}

export interface Project extends Audit {
  id: number;
  name: string;
  description: string;
  start_date: string | null;
  end_date: string | null;
  status: ProjectStatus;
  /** プロジェクト区分（開発・改造など）。未設定なら null */
  category_id: number | null;
  category_name?: string | null;
  category_color?: string | null;
  /** 今の進捗状況の説明（複数行。[[ ]] で囲んだところは青字で表示する） */
  status_note: string;
  /** status_note を最後に変えた日時。一度も書いていなければ null */
  status_note_updated_at: string | null;
}

export interface ProjectSummary extends Project {
  /** 次のマイルストーン（今いるところ）。マイルストーンがない、またはすべて済んでいれば null */
  next_milestone: NextMilestone | null;
  milestone_count: number;
  progress: number | null;
  planned_progress: number | null;
  task_count: number;
  done_count: number;
  overdue_count: number;
  estimate_h: number;
  actual_h: number;
}

export interface NextMilestone {
  id: number;
  name: string;
  due_date: string | null;
  /** 何番目か（1始まり） */
  index: number;
  progress: number | null;
}

export interface Milestone extends Audit {
  id: number;
  project_id: number;
  name: string;
  due_date: string | null;
  sort_order: number;
}

export interface Task extends Audit {
  id: number;
  /** null ならプロジェクトに属さないタスク */
  milestone_id: number | null;
  kind: TaskKind;
  waiting_for: string;
  name: string;
  description: string;
  category_id: number | null;
  status: TaskStatus;
  assignee_id: number | null;
  start_date: string | null;
  due_date: string | null;
  progress: number;
  estimate_h: number | null;
  sort_order: number;
  /** カンバンの列内の並び順（プロジェクト横断。小さいほど上） */
  kanban_rank: number;
  /** 完了にした日時（'YYYY-MM-DD HH:MM:SS'、サーバーの現地時刻）。完了でなければ null */
  completed_at: string | null;
  actual_h: number;
}

/** 一覧・カンバン用（プロジェクト名などを含む） */
export interface TaskRow extends Task {
  /** プロジェクトに属さないタスクでは null */
  project_id: number | null;
  project_name: string | null;
  milestone_name: string | null;
  assignee_name: string | null;
  /** 担当者の所属グループ */
  assignee_group_id: number | null;
  category_name: string | null;
  category_color: string | null;
  /** 最後に書かれた実績メモ（だれが書いたものでも）。with_note=1 で取ったときだけ入る。メモがなければ null */
  last_note?: string | null;
  last_note_date?: string | null;
  last_note_user_id?: number | null;
  last_note_user_name?: string | null;
}

export interface MilestoneWithTasks extends Milestone {
  progress: number | null;
  tasks: Task[];
}

export interface ProjectDetail extends Project {
  progress: number | null;
  milestones: MilestoneWithTasks[];
  dependencies: { predecessor_id: number; successor_id: number }[];
  /** 実績が入力された日（タスク×日で、全員分の時間を合計したもの）。ガントのヒートマップ用 */
  work_days: TaskWorkDay[];
}

/** マイガント用: プロジェクトに属さないタスクと、その実績 */
export interface NoProjectGantt {
  tasks: Task[];
  work_days: TaskWorkDay[];
}

export interface TaskWorkDay {
  task_id: number;
  work_date: string;
  hours: number;
}

export interface CalendarOverride {
  date: string;
  type: 'holiday' | 'workday';
  name: string;
}

/** 節目ごとに保存した計画（その時点の日程の控え） */
export interface Baseline {
  id: number;
  project_id: number;
  name: string;
  created_by_name: string | null;
  created_at: string;
}
export interface BaselineDetail extends Baseline {
  tasks: { task_id: number; start_date: string | null; due_date: string | null }[];
  milestones: { milestone_id: number; due_date: string | null }[];
}

/** 日程の一括変更の結果（元に戻すときに使う、更新後の version） */
export interface RescheduleResult {
  tasks: { id: number; version: number }[];
  milestones: { id: number; version: number }[];
}

/** タスクの依存関係編集用 */
export interface TaskDependencyInfo {
  predecessors: { id: number; name: string; due_date: string | null }[];
  successors: { id: number; name: string; start_date: string | null }[];
  candidates: { id: number; name: string; milestone_name: string }[];
}

export interface WorkLog {
  id: number;
  task_id: number;
  user_id: number;
  user_name?: string;
  task_name?: string;
  task_status?: TaskStatus;
  task_progress?: number;
  task_version?: number;
  project_id?: number | null;
  project_name?: string | null;
  work_date: string;
  hours: number;
  note: string;
}

/** タスクごとの、自分が最後に書いたメモ（実績入力の「前回」） */
export type LastWorkNote = Pick<WorkLog, 'task_id' | 'work_date' | 'note'>;

/** その他雑務の時間（人×日で1行。タスクには結び付かない） */
export interface MiscLog {
  user_id: number;
  work_date: string;
  hours: number;
}

/** 負荷画面に出す実績（全員分） */
export interface WorkloadActuals {
  /** 人×日×タスク。task_id が null はその他雑務 */
  logs: { user_id: number; task_id: number | null; work_date: string; hours: number }[];
  /** logs に出てくるタスク */
  tasks: Pick<TaskRow, 'id' | 'name' | 'start_date' | 'due_date' | 'project_id' | 'project_name'>[];
}

export interface Template {
  id: number;
  kind: 'project' | 'task_set' | 'task';
  name: string;
  description: string;
  created_by: number | null;
  /** kind=task の場合の中身 */
  task?: {
    name: string;
    description: string;
    kind: TaskKind;
    category_id: number | null;
    estimate_h: number | null;
  };
}

/** プロジェクトテンプレート・タスクセットの一覧用 */
export interface TemplateSummary {
  id: number;
  kind: 'project' | 'task_set';
  name: string;
  description: string;
  milestone_count: number;
  task_count: number;
  /** 全体の稼働日数（最後のタスク・マイルストーンまで） */
  span_days: number;
}

/** テンプレートの中身（key は保存済みのものは 'm<ID>' / 't<ID>'） */
export interface TemplateDetail {
  id: number;
  kind: 'project' | 'task_set';
  name: string;
  description: string;
  milestones: { key: string; name: string; offset_days: number }[];
  tasks: {
    key: string;
    milestone_key: string | null;
    kind: TaskKind;
    name: string;
    description: string;
    category_id: number | null;
    estimate_h: number | null;
    offset_days: number;
    duration_days: number;
  }[];
  dependencies: { from: string; to: string }[];
}

/** 期間を区切った業務区分別の工数 */
export interface CategoryHours {
  /** category_id が null は区分なし */
  categories: {
    category_id: number | null;
    name: string | null;
    color: string | null;
    task_count: number;
    estimate_h: number;
    actual_h: number;
  }[];
  /** その他雑務の実績（予定とタスクはない） */
  misc_h: number;
}

export interface DashboardData {
  /** 業務区分別の工数（全期間。完了したプロジェクトは含まない）。月ごとは /dashboard/category-hours */
  categories: CategoryHours['categories'];
  upcoming_milestones: {
    id: number;
    name: string;
    due_date: string;
    project_id: number;
    project_name: string;
    open_tasks: number;
  }[];
  overdue_tasks: TaskRow[];
  /** 今週（月〜日）の実績工数の合計。その他雑務を含む（グループで絞り込んだときは、そのグループの人が記録した分） */
  week_actual_h: number;
  /** week_actual_h のうち、その他雑務の分（プロジェクトで絞り込んだときは 0） */
  week_misc_h: number;
  /** グループ別の状況（絞り込みに関係なく全グループ分。グループなし・未割当を含む） */
  groups: DashboardGroup[];
  /** グループで絞り込んだとき、そのグループの人が担当するタスクのあるプロジェクト。絞り込んでいなければ null */
  project_ids: number[] | null;
}

export interface DashboardGroup {
  /** 'g<ID>' / 'none'（グループなしの人）/ 'unassigned'（担当者なし） */
  key: string;
  group_id: number | null;
  name: string;
  color: string | null;
  /** 有効なメンバーの数（未割当は 0） */
  member_count: number;
  /** 未完了のタスク（作業＋待ち） */
  open_count: number;
  overdue_count: number;
  /** 未完了の作業タスクの予定工数 */
  open_estimate_h: number;
  /** 今週の実績工数（メンバーが記録した分。その他雑務を含む） */
  week_actual_h: number;
  /** 今週の稼働上限（メンバーの稼働上限/日 × 今週の稼働日数） */
  week_capacity_h: number;
}

export interface ApiError {
  error: string;
  code?: 'conflict' | 'not_found' | 'validation' | 'forbidden';
  details?: unknown;
}
