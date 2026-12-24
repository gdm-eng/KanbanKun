import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日付は YYYY-MM-DD 形式');
const optDate = date.nullable().optional();

export const TASK_STATUSES = ['todo', 'stalled', 'doing', 'hold', 'done'] as const;
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '未着手',
  stalled: '停滞中',
  doing: '進行中',
  hold: '待ち',
  done: '完了',
};
export type TaskStatus = (typeof TASK_STATUSES)[number];
/** 「未完了」で絞り込むときの status の値（完了以外のすべて） */
export const OPEN_TASK_STATUS_QUERY = TASK_STATUSES.filter((s) => s !== 'done').join(',');

export const PROJECT_STATUSES = ['active', 'on_hold', 'closed'] as const;
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: '進行中',
  on_hold: '保留',
  closed: '完了',
};
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const TASK_KINDS = ['work', 'wait'] as const;
export const TASK_KIND_LABELS = { work: '作業', wait: '待ち' } as const;

/** プロジェクトに属さないタスクの、プロジェクト欄の表示 */
export const NO_PROJECT_LABEL = 'プロジェクトなし';
/** タスクに結び付かない実績の表示名 */
export const MISC_LABEL = 'その他雑務';
export type TaskKind = (typeof TASK_KINDS)[number];

export const userCreateSchema = z.object({
  login_id: z.string().min(1).max(50).regex(/^[A-Za-z0-9._-]+$/, '半角英数字と . _ - のみ'),
  name: z.string().min(1).max(100),
  password: z.string().min(8, '8文字以上'),
  is_admin: z.boolean().default(false),
  daily_capacity_h: z.number().min(0).max(24).default(8),
  group_id: z.number().int().nullable().default(null),
});

export const userUpdateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  password: z.string().min(8, '8文字以上').optional(),
  is_admin: z.boolean().optional(),
  daily_capacity_h: z.number().min(0).max(24).optional(),
  active: z.boolean().optional(),
  group_id: z.number().int().nullable().optional(),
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

// グループ・プロジェクト区分は業務区分と同じ形
export const groupSchema = categorySchema;
export const groupUpdateSchema = categoryUpdateSchema;

/** プロジェクト区分が未設定のときの表示 */
export const NO_PROJECT_CATEGORY_LABEL = '区分なし';

/** グループに属さない人・担当者のいないタスクの表示 */
export const NO_GROUP_LABEL = 'グループなし';
export const UNASSIGNED_LABEL = '未割当';

export const projectCreateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(5000).default(''),
  start_date: optDate,
  end_date: optDate,
  status: z.enum(PROJECT_STATUSES).default('active'),
  category_id: z.number().int().nullable().optional(),
  status_note: z.string().max(5000).default(''),
});
export const projectUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(5000).optional(),
  start_date: optDate,
  end_date: optDate,
  status: z.enum(PROJECT_STATUSES).optional(),
  category_id: z.number().int().nullable().optional(),
  status_note: z.string().max(5000).optional(),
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
/** タスクのコピー。所属は元のタスクと同じで、並びは元の直後。copy_dependencies なら先行・後続も写す */
export const taskCopySchema = taskCreateSchema.omit({ sort_order: true }).extend({ copy_dependencies: z.boolean().default(true) });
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

/**
 * カンバンでの移動。prev_id（すぐ上のカード）と next_id（すぐ下のカード）の間に置く。
 * どちらも null なら並び順は変えない。version は状態が変わるときだけ照合する。
 */
export const kanbanMoveSchema = z.object({
  status: z.enum(TASK_STATUSES),
  prev_id: z.number().int().nullable(),
  next_id: z.number().int().nullable(),
  version: z.number().int(),
  /** 担当者のレーンをまたいで動かしたときだけ送る（null は未割当にする） */
  assignee_id: z.number().int().nullable().optional(),
});

/** プロジェクト内でのタスクの並べ替え。prev_id（すぐ上のタスク）の次に置く。null なら先頭。version はマイルストーンが変わるときだけ照合する */
export const taskMoveSchema = z.object({
  milestone_id: z.number().int(),
  prev_id: z.number().int().nullable(),
  version: z.number().int(),
});

/** マイルストーンの並べ替え。プロジェクトの全マイルストーンを並べたい順に送る */
export const milestoneOrderSchema = z.object({ ids: z.array(z.number().int()).max(1000) });

export const workLogUpsertSchema = z.object({
  task_id: z.number().int(),
  work_date: date,
  hours: z.number().min(0).max(24),
  /** 省略すると、すでにあるメモを残す */
  note: z.string().max(1000).optional(),
});

/** 自分の実績のメモだけを書き換える（時間は変えない）。空文字ならメモを消す */
export const workLogNoteSchema = z.object({ task_id: z.number().int(), work_date: date, note: z.string().trim().max(1000) });

/** 自分のその他雑務の時間。hours=0 なら削除 */
export const miscLogUpsertSchema = z.object({ work_date: date, hours: z.number().min(0).max(24) });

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

/**
 * プロジェクトテンプレート・タスクセット。
 * key は画面上でマイルストーン・タスク・依存をつなぐための仮の識別子（保存時に ID に置き換わる）。
 * offset_days は基準日（プロジェクト開始日／タスクセットの適用日）からの稼働日数。
 */
export const templateStructureSchema = z
  .object({
    kind: z.enum(['project', 'task_set']),
    name: z.string().min(1).max(200),
    description: z.string().max(5000).default(''),
    milestones: z
      .array(
        z.object({
          key: z.string().min(1),
          name: z.string().min(1).max(200),
          offset_days: z.number().int().min(0).default(0),
        }),
      )
      .default([]),
    tasks: z
      .array(
        z.object({
          key: z.string().min(1),
          milestone_key: z.string().nullable().optional(),
          kind: z.enum(TASK_KINDS).default('work'),
          name: z.string().min(1).max(200),
          description: z.string().max(5000).default(''),
          category_id: z.number().int().nullable().optional(),
          estimate_h: z.number().min(0).nullable().optional(),
          offset_days: z.number().int().min(0).default(0),
          duration_days: z.number().int().min(1).default(1),
        }),
      )
      .default([]),
    dependencies: z.array(z.object({ from: z.string(), to: z.string() })).default([]),
  })
  .superRefine((v, ctx) => {
    const ms = new Set(v.milestones.map((m) => m.key));
    const ts = new Set(v.tasks.map((t) => t.key));
    if (v.kind === 'project') {
      if (v.milestones.length === 0) ctx.addIssue({ code: 'custom', message: 'マイルストーンを1つ以上入れてください', path: ['milestones'] });
      v.tasks.forEach((t, i) => {
        if (!t.milestone_key || !ms.has(t.milestone_key)) {
          ctx.addIssue({ code: 'custom', message: `タスク「${t.name}」のマイルストーンを選んでください`, path: ['tasks', i] });
        }
      });
    }
    v.dependencies.forEach((d, i) => {
      if (!ts.has(d.from) || !ts.has(d.to) || d.from === d.to) {
        ctx.addIssue({ code: 'custom', message: '依存関係の指定が正しくありません', path: ['dependencies', i] });
      }
    });
  });
export type TemplateStructure = z.infer<typeof templateStructureSchema>;

export const dependencySchema = z.object({
  predecessor_id: z.number().int(),
  successor_id: z.number().int(),
});

/** 日程の一括変更（連動ドラッグ・まとめてずらす・元に戻す）。1件でも衝突したら全部やめる */
export const rescheduleSchema = z.object({
  tasks: z
    .array(
      z
        .object({ id: z.number().int(), version: z.number().int(), start_date: date.nullable(), due_date: date.nullable() })
        .refine((t) => !t.start_date || !t.due_date || t.start_date <= t.due_date, '開始日が期限より後になっています'),
    )
    .max(5000),
  milestones: z.array(z.object({ id: z.number().int(), version: z.number().int(), due_date: date.nullable() })).max(1000),
});
export type RescheduleInput = z.infer<typeof rescheduleSchema>;

export const baselineCreateSchema = z.object({ name: z.string().trim().min(1).max(100) });

export const calendarOverrideSchema = z.object({
  type: z.enum(['holiday', 'workday']),
  name: z.string().max(100).default(''),
});

export const instantiateProjectSchema = z.object({
  name: z.string().min(1).max(200),
  start_date: date,
  category_id: z.number().int().nullable().optional(),
});

export const applyTaskSetSchema = z.object({
  milestone_id: z.number().int(),
  base_date: date,
});

export const saveAsTemplateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(5000).default(''),
});

export type UserCreate = z.infer<typeof userCreateSchema>;
export type ProjectCreate = z.infer<typeof projectCreateSchema>;
export type TaskCreate = z.infer<typeof taskCreateSchema>;
export type TaskTemplateInput = z.infer<typeof taskTemplateSchema>;
