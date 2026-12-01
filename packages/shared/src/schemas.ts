import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日付は YYYY-MM-DD 形式');
const optDate = date.nullable().optional();

export const TASK_STATUSES = ['todo', 'doing', 'hold', 'done'] as const;
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '未着手',
  doing: '進行中',
  hold: '保留',
  done: '完了',
};
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const PROJECT_STATUSES = ['active', 'on_hold', 'closed'] as const;
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: '進行中',
  on_hold: '保留',
  closed: '完了',
};
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const TASK_KINDS = ['work', 'wait'] as const;
export const TASK_KIND_LABELS = { work: '作業', wait: '待ち' } as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const userCreateSchema = z.object({
  login_id: z.string().min(1).max(50).regex(/^[A-Za-z0-9._-]+$/, '半角英数字と . _ - のみ'),
  name: z.string().min(1).max(100),
  password: z.string().min(8, '8文字以上'),
  is_admin: z.boolean().default(false),
  daily_capacity_h: z.number().min(0).max(24).default(8),
});

export const userUpdateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  password: z.string().min(8, '8文字以上').optional(),
  is_admin: z.boolean().optional(),
  daily_capacity_h: z.number().min(0).max(24).optional(),
  active: z.boolean().optional(),
});

// 注意: 更新用スキーマは .partial() で作らない。zod 4 は optional の中でも default を適用するため、
// 送っていない項目がデフォルト値で上書きされてしまう。

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const categorySchema = z.object({
  name: z.string().min(1).max(50),
  color: color.default('#64748b'),
  sort_order: z.number().int().default(0),
  active: z.boolean().default(true),
});
export const categoryUpdateSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  color: color.optional(),
  sort_order: z.number().int().optional(),
  active: z.boolean().optional(),
});

export const projectCreateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(5000).default(''),
  start_date: optDate,
  end_date: optDate,
  status: z.enum(PROJECT_STATUSES).default('active'),
});
export const projectUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(5000).optional(),
  start_date: optDate,
  end_date: optDate,
  status: z.enum(PROJECT_STATUSES).optional(),
  version: z.number().int(),
});

export const milestoneCreateSchema = z.object({
  name: z.string().min(1).max(200),
  due_date: optDate,
  sort_order: z.number().int().optional(),
});
export const milestoneUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  due_date: optDate,
  sort_order: z.number().int().optional(),
  version: z.number().int(),
});

const taskFields = {
  name: z.string().min(1).max(200),
  description: z.string().max(5000).default(''),
  kind: z.enum(TASK_KINDS).default('work'),
  waiting_for: z.string().max(200).default(''),
  category_id: z.number().int().nullable().optional(),
  status: z.enum(TASK_STATUSES).default('todo'),
  assignee_id: z.number().int().nullable().optional(),
  start_date: optDate,
  due_date: optDate,
  progress: z.number().int().min(0).max(100).default(0),
  estimate_h: z.number().min(0).nullable().optional(),
  sort_order: z.number().int().optional(),
};
export const taskCreateSchema = z.object(taskFields);
// 更新は送られた項目だけ変える（デフォルト値で上書きしない）
export const taskUpdateSchema = z.object({
  name: taskFields.name.optional(),
  description: z.string().max(5000).optional(),
  kind: z.enum(TASK_KINDS).optional(),
  waiting_for: z.string().max(200).optional(),
  category_id: taskFields.category_id,
  status: z.enum(TASK_STATUSES).optional(),
  assignee_id: taskFields.assignee_id,
  start_date: optDate,
  due_date: optDate,
  progress: z.number().int().min(0).max(100).optional(),
  estimate_h: taskFields.estimate_h,
  sort_order: z.number().int().optional(),
  milestone_id: z.number().int().optional(),
  version: z.number().int(),
});

export const workLogUpsertSchema = z.object({
  task_id: z.number().int(),
  work_date: date,
  hours: z.number().min(0).max(24),
  note: z.string().max(1000).default(''),
});

export const taskTemplateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(5000).default(''),
  task: z.object({
    name: z.string().min(1).max(200),
    description: z.string().max(5000).default(''),
    kind: z.enum(TASK_KINDS).default('work'),
    category_id: z.number().int().nullable().optional(),
    estimate_h: z.number().min(0).nullable().optional(),
  }),
});

export type UserCreate = z.infer<typeof userCreateSchema>;
export type ProjectCreate = z.infer<typeof projectCreateSchema>;
export type TaskCreate = z.infer<typeof taskCreateSchema>;
export type TaskTemplateInput = z.infer<typeof taskTemplateSchema>;
