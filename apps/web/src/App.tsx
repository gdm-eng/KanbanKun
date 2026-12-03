import { NavLink, Route, Routes } from 'react-router';
import { useMe } from './api.ts';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { ProjectDetailPage } from './pages/ProjectDetailPage.tsx';
import { ProjectListPage } from './pages/ProjectListPage.tsx';
import { TasksPage } from './pages/TasksPage.tsx';
import { KanbanPage } from './pages/KanbanPage.tsx';
import { MyWeekPage } from './pages/MyWeekPage.tsx';
import { TemplatesPage } from './pages/TemplatesPage.tsx';
import { UsersPage } from './pages/admin/UsersPage.tsx';
import { CategoriesPage } from './pages/admin/CategoriesPage.tsx';
import { GroupsPage } from './pages/admin/GroupsPage.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import { GanttPage } from './pages/GanttPage.tsx';
import { WorkloadPage } from './pages/WorkloadPage.tsx';
import { CalendarPage } from './pages/admin/CalendarPage.tsx';

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-700/60 hover:text-white'}`;

export function App() {
  const me = useMe();
  return (
    <div className="min-h-screen">
      <header className="bg-slate-800">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-1 px-4 py-2">
          <span className="mr-4 font-bold text-white">進捗管理</span>
          <NavLink to="/" end className={navClass}>ダッシュボード</NavLink>
          <NavLink to="/projects" className={navClass}>プロジェクト</NavLink>
          <NavLink to="/tasks" className={navClass}>タスク一覧</NavLink>
          <NavLink to="/gantt" className={navClass}>ガント</NavLink>
          <NavLink to="/kanban" className={navClass}>カンバン</NavLink>
          <NavLink to="/workload" className={navClass}>負荷</NavLink>
          <NavLink to="/my-week" className={navClass}>実績入力</NavLink>
          <NavLink to="/templates" className={navClass}>テンプレート</NavLink>
          {me.data?.is_admin && (
            <>
              <NavLink to="/admin/users" className={navClass}>ユーザー</NavLink>
              <NavLink to="/admin/groups" className={navClass}>グループ</NavLink>
              <NavLink to="/admin/categories" className={navClass}>業務区分</NavLink>
              <NavLink to="/admin/calendar" className={navClass}>休日</NavLink>
            </>
          )}
          <NavLink to="/account" className={(s) => `ml-auto ${navClass(s)}`}>
            {me.data?.name ?? ''}
          </NavLink>
        </div>
      </header>
      <main className="mx-auto max-w-[1400px] p-4">
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/projects" element={<ProjectListPage />} />
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/gantt" element={<GanttPage />} />
          <Route path="/kanban" element={<KanbanPage />} />
          <Route path="/workload" element={<WorkloadPage />} />
          <Route path="/my-week" element={<MyWeekPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/admin/users" element={<UsersPage />} />
          <Route path="/admin/groups" element={<GroupsPage />} />
          <Route path="/admin/categories" element={<CategoriesPage />} />
          <Route path="/admin/calendar" element={<CalendarPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="*" element={<p>ページが見つかりません</p>} />
        </Routes>
      </main>
    </div>
  );
}
