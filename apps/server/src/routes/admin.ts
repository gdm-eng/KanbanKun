import { Hono } from 'hono';
import { categorySchema, categoryUpdateSchema, groupSchema, groupUpdateSchema, userCreateSchema, userUpdateSchema, type Category, type Group, type User } from '@kanbankun/shared';
import { clearAuthCache, hashPassword, toUser, type AuthEnv } from '../auth.ts';
import { all, get, run, type DB } from '../db.ts';
import { forbidden, HttpError, notFound, parse } from '../errors.ts';
import { insert } from '../repo.ts';

const SQLITE_CONSTRAINT_FOREIGNKEY = 787;

type UserRow = Parameters<typeof toUser>[0];

function listUsers(db: DB): User[] {
  return all<UserRow>(
    db,
    'SELECT id, login_id, name, is_admin, daily_capacity_h, active, group_id FROM users ORDER BY active DESC, login_id',
  ).map(toUser);
}

function toCategory(r: Category & { active: unknown }): Category {
  return { ...r, active: !!r.active };
}

const toGroup = (r: Group & { active: unknown }): Group => ({ ...r, active: !!r.active });

/** 存在しないグループを指定されたら 400 */
function checkGroup(db: DB, groupId: number | null | undefined) {
  if (groupId != null && !get(db, 'SELECT 1 FROM user_groups WHERE id = ?', groupId)) {
    throw new HttpError(400, { error: 'グループが見つかりません', code: 'validation' });
  }
}

/** ユーザー・グループ・業務区分・プロジェクト区分（参照は全員、変更は管理者のみ） */
export function adminRoutes(db: DB) {
  const app = new Hono<AuthEnv>();

  const requireAdmin = (u: User) => {
    if (!u.is_admin) throw forbidden();
  };

  app.get('/me', (c) => c.json(c.get('user')));

  app.get('/users', (c) => c.json(listUsers(db)));

  app.post('/users', async (c) => {
    requireAdmin(c.get('user'));
    const input = parse(userCreateSchema, await c.req.json());
    checkGroup(db, input.group_id);
    if (get(db, 'SELECT 1 FROM users WHERE login_id = ?', input.login_id)) {
      throw new HttpError(400, { error: `ログインID「${input.login_id}」は使われています`, code: 'validation' });
    }
    const id = insert(db, 'users', {
      login_id: input.login_id,
      name: input.name,
      password_hash: hashPassword(input.password),
      is_admin: input.is_admin,
      daily_capacity_h: input.daily_capacity_h,
      group_id: input.group_id,
    });
    return c.json(listUsers(db).find((u) => u.id === id), 201);
  });

  app.put('/users/:id', async (c) => {
    const me = c.get('user');
    const id = Number(c.req.param('id'));
    const input = parse(userUpdateSchema, await c.req.json());
    // 自分のパスワードと名前だけは管理者でなくても変更できる
    const selfOnly = id === me.id && input.is_admin === undefined && input.active === undefined && input.daily_capacity_h === undefined && input.group_id === undefined;
    if (!selfOnly) requireAdmin(me);
    if (id === me.id && (input.active === false || input.is_admin === false)) {
      throw new HttpError(400, { error: '自分自身を無効化・管理者解除することはできません', code: 'validation' });
    }
    if (!get(db, 'SELECT 1 FROM users WHERE id = ?', id)) throw notFound('ユーザー');
    checkGroup(db, input.group_id);

    const { password, ...rest } = input;
    const patch: Record<string, unknown> = { ...rest };
    if (password) patch.password_hash = hashPassword(password);
    const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
    if (keys.length) {
      run(db, `UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => patch[k]), id);
    }
    clearAuthCache();
    return c.json(listUsers(db).find((u) => u.id === id));
  });

  /** 記録（担当・実績・更新者など）のあるユーザーは消さない。users を参照する外部キーに判定を任せる */
  app.delete('/users/:id', (c) => {
    const me = c.get('user');
    requireAdmin(me);
    const id = Number(c.req.param('id'));
    if (id === me.id) throw new HttpError(400, { error: '自分自身を削除することはできません', code: 'validation' });
    if (!get(db, 'SELECT 1 FROM users WHERE id = ?', id)) throw notFound('ユーザー');
    try {
      run(db, 'DELETE FROM users WHERE id = ?', id);
    } catch (e) {
      if ((e as { errcode?: number }).errcode !== SQLITE_CONSTRAINT_FOREIGNKEY) throw e;
      throw new HttpError(400, {
        error: '担当しているタスクや、実績工数・更新などの記録があるため、削除できません。代わりに「有効」のチェックを外して保存してください。',
        code: 'validation',
      });
    }
    clearAuthCache();
    return c.body(null, 204);
  });

  app.get('/groups', (c) =>
    c.json(all<Group & { active: unknown }>(db, 'SELECT * FROM user_groups ORDER BY sort_order, id').map(toGroup)),
  );

  app.post('/groups', async (c) => {
    requireAdmin(c.get('user'));
    const input = parse(groupSchema, await c.req.json());
    const id = insert(db, 'user_groups', input);
    return c.json(toGroup(get(db, 'SELECT * FROM user_groups WHERE id = ?', id)!), 201);
  });

  app.put('/groups/:id', async (c) => {
    requireAdmin(c.get('user'));
    const id = Number(c.req.param('id'));
    const input = parse(groupUpdateSchema, await c.req.json());
    if (!get(db, 'SELECT 1 FROM user_groups WHERE id = ?', id)) throw notFound('グループ');
    const keys = Object.keys(input).filter((k) => input[k as keyof typeof input] !== undefined);
    if (keys.length) {
      run(
        db,
        `UPDATE user_groups SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
        ...keys.map((k) => input[k as keyof typeof input]),
        id,
      );
    }
    return c.json(toGroup(get(db, 'SELECT * FROM user_groups WHERE id = ?', id)!));
  });

  /** 名前・色・並び順・有効の4項目だけのマスタ（業務区分・プロジェクト区分） */
  const masterRoutes = (path: string, table: 'categories' | 'project_categories', label: string) => {
    app.get(path, (c) => c.json(all<Category & { active: unknown }>(db, `SELECT * FROM ${table} ORDER BY sort_order, id`).map(toCategory)));

    app.post(path, async (c) => {
      requireAdmin(c.get('user'));
      const input = parse(categorySchema, await c.req.json());
      const id = insert(db, table, input);
      return c.json(toCategory(get(db, `SELECT * FROM ${table} WHERE id = ?`, id)!), 201);
    });

    app.put(`${path}/:id`, async (c) => {
      requireAdmin(c.get('user'));
      const id = Number(c.req.param('id'));
      const input = parse(categoryUpdateSchema, await c.req.json());
      if (!get(db, `SELECT 1 FROM ${table} WHERE id = ?`, id)) throw notFound(label);
      const keys = Object.keys(input).filter((k) => input[k as keyof typeof input] !== undefined);
      if (keys.length) {
        run(
          db,
          `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
          ...keys.map((k) => input[k as keyof typeof input]),
          id,
        );
      }
      return c.json(toCategory(get(db, `SELECT * FROM ${table} WHERE id = ?`, id)!));
    });
  };
  masterRoutes('/categories', 'categories', '業務区分');
  masterRoutes('/project-categories', 'project_categories', 'プロジェクト区分');

  return app;
}
