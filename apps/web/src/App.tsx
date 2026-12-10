import { useLayoutEffect, useRef, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router';
import { useMe } from './api.ts';
import { apiUrl } from './basePath.ts';
import { MoreMenu } from './components/MoreMenu.tsx';
import { ProjectMenu } from './components/ProjectMenu.tsx';
import { SettingsMenu, type MenuItem } from './components/SettingsMenu.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { ProjectDetailPage } from './pages/ProjectDetailPage.tsx';
import { ProjectListPage } from './pages/ProjectListPage.tsx';
import { TasksPage } from './pages/TasksPage.tsx';
import { KanbanPage } from './pages/KanbanPage.tsx';
import { MyWeekPage } from './pages/MyWeekPage.tsx';
import { TemplatesPage } from './pages/TemplatesPage.tsx';
import { UsersPage } from './pages/admin/UsersPage.tsx';
import { CategoriesPage, ProjectCategoriesPage } from './pages/admin/CategoriesPage.tsx';
import { GroupsPage } from './pages/admin/GroupsPage.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import { HelpPage } from './pages/HelpPage.tsx';
import { GanttPage } from './pages/GanttPage.tsx';
import { MyGanttPage } from './pages/MyGanttPage.tsx';
import { WorkloadPage } from './pages/WorkloadPage.tsx';
import { CalendarPage } from './pages/admin/CalendarPage.tsx';
import { BackupPage } from './pages/admin/BackupPage.tsx';

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2.5 py-1.5 text-sm font-medium ${isActive ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-700/60 hover:text-white'}`;

/** 設定・管理系のタブ（少し小さく、控えめに） */
const subNavClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2 py-1 text-xs font-medium ${isActive ? 'bg-slate-600 text-white' : 'text-slate-400 hover:bg-slate-700/60 hover:text-white'}`;

/** 設定・管理系のタブ。テンプレート以外は管理者だけ */
const SETTINGS: (MenuItem & { admin?: boolean })[] = [
  { to: '/templates', label: 'テンプレート' },
  { to: '/admin/project-categories', label: 'プロジェクト区分', admin: true },
  { to: '/admin/categories', label: '業務区分', admin: true },
  { to: '/admin/users', label: 'ユーザー', admin: true },
  { to: '/admin/groups', label: 'グループ', admin: true },
  { to: '/admin/calendar', label: '休日', admin: true },
  { to: '/admin/backup', label: 'バックアップ', admin: true },
];

/** 左のメニュー（全員がふだん使う画面）。幅が足りないときは、右のものから順に「その他 ▾」へ移す */
const MAIN: (MenuItem & { end?: boolean })[] = [
  { to: '/', label: 'ダッシュボード', end: true },
  { to: '/projects', label: 'プロジェクト' },
  { to: '/my-gantt', label: 'マイガント' },
  { to: '/kanban', label: 'カンバン' },
  { to: '/my-week', label: '実績入力' },
];

interface Layout {
  /** 設定・管理系を「設定 ▾」にまとめる */
  compact: boolean;
  /** 左のメニューのうち、右から何個を「その他 ▾」へ移すか */
  fold: number;
}

/** 上のメニューの中身 */
function MenuItems({ layout, settings, userName }: { layout: Layout; settings: MenuItem[]; userName: string }) {
  const shown = MAIN.slice(0, MAIN.length - layout.fold);
  const folded = MAIN.slice(MAIN.length - layout.fold);
  return (
    <>
      <span className="mr-2 font-bold whitespace-nowrap text-white">Kanban君</span>
      {/* 最初に出るダッシュボードと、全員がふだん使う画面 */}
      <div className="flex items-center gap-1">
        {shown.map((x) =>
          // data-fold は、幅を測るときの目印
          x.to === '/projects' ? (
            <div key={x.to} data-fold className="flex items-center">
              <NavLink to={x.to} className={navClass}>{x.label}</NavLink>
              <ProjectMenu />
            </div>
          ) : (
            <NavLink key={x.to} data-fold to={x.to} end={x.end} className={navClass}>{x.label}</NavLink>
          ),
        )}
        {/* リーダーが全体を見る画面は、まとめて開く。入りきらなかった画面も、ここの上に入れる */}
        <MoreMenu className={navClass} extra={folded} />
      </div>
      {/* 設定・管理系は右側にまとめ、ふだん使う画面と分ける */}
      {/* 見出し文字は置かない（タブと間違えて押してしまうため）。枠の色で区別する */}
      <div className="ml-auto flex items-center gap-1">
        {layout.compact ? (
          <SettingsMenu items={settings} className={subNavClass} />
        ) : (
          <div className="flex items-center gap-1 rounded-lg bg-slate-900/50 px-1 py-1">
            {settings.map((x) => <NavLink key={x.to} to={x.to} className={subNavClass}>{x.label}</NavLink>)}
          </div>
        )}
        <span className="mx-1 h-5 w-px bg-slate-600" aria-hidden />
        <NavLink to="/help" className={subNavClass}>使い方</NavLink>
        <NavLink to="/account" className={navClass}>
          {userName}
        </NavLink>
        <button className={subNavClass({ isActive: false })} onClick={() => location.assign(apiUrl('/logout'))}>ログアウト</button>
      </div>
    </>
  );
}

const NO_FOLD: Layout = { compact: false, fold: 0 };
const COMPACT: Layout = { compact: true, fold: 0 };

/**
 * 上のメニューを1段に収める。入りきらないときは、まず設定・管理系を「設定 ▾」にまとめ、
 * それでも入らなければ、左のメニューを右から順に「その他 ▾」へ移す。
 * 見えないところに省略しない形を置いて幅を測る（管理者かどうかや文字の大きさで、必要な幅が変わるため）
 */
function useMenuLayout() {
  const row = useRef<HTMLDivElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const compactFull = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout>(NO_FOLD);
  useLayoutEffect(() => {
    const check = () => {
      const r = row.current;
      const f = full.current;
      const cf = compactFull.current;
      if (!r || !f || !cf) return;
      const style = getComputedStyle(r);
      const room = r.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      let next: Layout;
      if (f.scrollWidth <= room) next = NO_FOLD;
      else {
        const items = [...cf.querySelectorAll<HTMLElement>('[data-fold]')];
        const gap = parseFloat(getComputedStyle(items[0]!.parentElement!).columnGap) || 0;
        let width = cf.scrollWidth;
        let fold = 0;
        while (width > room && fold < items.length) {
          width -= items[items.length - 1 - fold]!.getBoundingClientRect().width + gap;
          fold++;
        }
        next = { compact: true, fold };
      }
      setLayout((cur) => (cur.compact === next.compact && cur.fold === next.fold ? cur : next));
    };
    check();
    const ro = new ResizeObserver(check);
    for (const el of [row.current, full.current, compactFull.current]) if (el) ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { row, full, compactFull, layout };
}

export function App() {
  const me = useMe();
  const settings = SETTINGS.filter((x) => !x.admin || me.data?.is_admin);
  const userName = me.data?.name ?? '';
  const { row, full, compactFull, layout } = useMenuLayout();
  // 幅を測るための、省略しない形（見えない・押せない）
  const measure = 'pointer-events-none invisible absolute top-0 left-0 flex w-max items-center gap-1 whitespace-nowrap';
  return (
    <div className="min-h-screen">
      <header className="keep-scrollbar-space relative overflow-x-clip bg-slate-800 print:hidden">
        {/* 全部を「その他」へ移しても入りきらない（スマホなど）ときだけ、折り返す */}
        <div ref={row} className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-1 px-4 py-2">
          <MenuItems layout={layout} settings={settings} userName={userName} />
        </div>
        <div ref={full} className={measure} aria-hidden inert>
          <MenuItems layout={NO_FOLD} settings={settings} userName={userName} />
        </div>
        <div ref={compactFull} className={measure} aria-hidden inert>
          <MenuItems layout={COMPACT} settings={settings} userName={userName} />
        </div>
      </header>
      <div className="keep-scrollbar-space">
        <main className="mx-auto max-w-[1400px] p-4 print:max-w-none print:p-0">
          <Routes>
            <Route path="/" element={<ProjectsPage />} />
            <Route path="/projects" element={<ProjectListPage />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/gantt" element={<GanttPage />} />
            <Route path="/my-gantt" element={<MyGanttPage />} />
            <Route path="/kanban" element={<KanbanPage />} />
            <Route path="/workload" element={<WorkloadPage />} />
            <Route path="/my-week" element={<MyWeekPage />} />
            <Route path="/templates" element={<TemplatesPage />} />
            <Route path="/admin/users" element={<UsersPage />} />
            <Route path="/admin/groups" element={<GroupsPage />} />
            <Route path="/admin/categories" element={<CategoriesPage />} />
            <Route path="/admin/project-categories" element={<ProjectCategoriesPage />} />
            <Route path="/admin/calendar" element={<CalendarPage />} />
            <Route path="/admin/backup" element={<BackupPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="*" element={<p>ページが見つかりません</p>} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
