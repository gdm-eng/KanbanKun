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
}

export interface ProjectSummary extends Project {
  progress: number | null;
  planned_progress: number | null;
  task_count: number;
  done_count: number;
  overdue_count: number;
  estimate_h: number;
  actual_h: number;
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
  project_id?: number | null;
  project_name?: string | null;
  work_date: string;
  hours: number;
  note: string;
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

export interface DashboardData {
  categories: {
    category_id: number | null;
    name: string | null;
    color: string | null;
    task_count: number;
    estimate_h: number;
    actual_h: number;
  }[];
  upcoming_milestones: {
    id: number;
    name: string;
    due_date: string;
    project_id: number;
    project_name: string;
    open_tasks: number;
  }[];
  overdue_tasks: TaskRow[];
  /** 今週（月〜日）の実績工数の合計 */
  week_actual_h: number;
}

export interface ApiError {
  error: string;
  code?: 'conflict' | 'not_found' | 'validation' | 'forbidden';
  details?: unknown;
}
