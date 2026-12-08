import { NavLink, Route, Routes } from 'react-router';
import { useMe } from './api.ts';
import { apiUrl } from './basePath.ts';
import { ProjectMenu } from './components/ProjectMenu.tsx';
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

export function App() {
  const me = useMe();
  return (
    <div className="min-h-screen">
      <header className="keep-scrollbar-space bg-slate-800 print:hidden">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-1 px-4 py-2">
          <span className="mr-2 font-bold text-white">Kanban君</span>
          {/* 最初に出るダッシュボードと、全員がふだん使う画面 */}
          <div className="flex flex-wrap items-center gap-1">
            <NavLink to="/" end className={navClass}>ダッシュボード</NavLink>
            <div className="flex items-center">
              <NavLink to="/projects" className={navClass}>プロジェクト</NavLink>
              <ProjectMenu />
            </div>
            <NavLink to="/my-gantt" className={navClass}>マイガント</NavLink>
            <NavLink to="/kanban" className={navClass}>カンバン</NavLink>
            <NavLink to="/my-week" className={navClass}>実績入力</NavLink>
          </div>
          <span className="mx-1 h-5 w-px bg-slate-600 max-sm:hidden" aria-hidden />
          {/* リーダーが全体を見る画面 */}
          <div className="flex flex-wrap items-center gap-1">
            <NavLink to="/tasks" className={navClass}>タスク一覧</NavLink>
            <NavLink to="/gantt" className={navClass}>ガント一覧</NavLink>
            <NavLink to="/workload" className={navClass}>負荷</NavLink>
          </div>
          {/* 設定・管理系は右側にまとめ、ふだん使う画面と分ける */}
          {/* 見出し文字は置かない（タブと間違えて押してしまうため）。枠の色で区別する */}
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-900/50 px-1 py-1">
              <NavLink to="/templates" className={subNavClass}>テンプレート</NavLink>
              {me.data?.is_admin && (
                <>
                  <NavLink to="/admin/users" className={subNavClass}>ユーザー</NavLink>
                  <NavLink to="/admin/groups" className={subNavClass}>グループ</NavLink>
                  <NavLink to="/admin/categories" className={subNavClass}>業務区分</NavLink>
                  <NavLink to="/admin/project-categories" className={subNavClass}>プロジェクト区分</NavLink>
                  <NavLink to="/admin/calendar" className={subNavClass}>休日</NavLink>
                  <NavLink to="/admin/backup" className={subNavClass}>バックアップ</NavLink>
                </>
              )}
            </div>
            <span className="mx-1 h-5 w-px bg-slate-600" aria-hidden />
            <NavLink to="/help" className={subNavClass}>使い方</NavLink>
            <NavLink to="/account" className={navClass}>
              {me.data?.name ?? ''}
            </NavLink>
            <button className={subNavClass({ isActive: false })} onClick={() => location.assign(apiUrl('/logout'))}>ログアウト</button>
          </div>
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
