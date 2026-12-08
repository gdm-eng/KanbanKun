import { NavLink, useLocation } from 'react-router';
import { useDropdown } from './useDropdown.ts';

const ITEMS = [
  { to: '/tasks', label: 'タスク一覧' },
  { to: '/gantt', label: 'ガント一覧' },
  { to: '/workload', label: '負荷' },
];

/** 上のメニューの「その他 ▾」。リーダーが全体を見る画面をまとめる */
export function MoreMenu({ className }: { className: (s: { isActive: boolean }) => string }) {
  const { open, setOpen, root, button } = useDropdown();
  const { pathname } = useLocation();
  const inside = ITEMS.some((x) => x.to === pathname);
  return (
    <div ref={root} className="relative">
      <button ref={button} className={className({ isActive: open || inside })} aria-expanded={open} onClick={() => setOpen(!open)}>
        その他 <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="card absolute left-0 z-50 mt-1 w-40 py-1 shadow-lg">
          {ITEMS.map((x) => (
            <NavLink
              key={x.to}
              to={x.to}
              onClick={() => setOpen(false)}
              className={({ isActive }) => `block px-3 py-2 text-sm ${isActive ? 'bg-slate-200 font-semibold' : 'hover:bg-slate-100 focus:bg-slate-100'}`}
            >
              {x.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}
