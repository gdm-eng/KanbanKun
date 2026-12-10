import { NavLink, useLocation } from 'react-router';
import { useDropdown } from './useDropdown.ts';

export interface MenuItem {
  to: string;
  label: string;
}

/** 上のメニューの「設定 ▾」。画面が狭くて設定・管理系のタブが1段に入りきらないときに、まとめて出す */
export function SettingsMenu({ items, className }: { items: MenuItem[]; className: (s: { isActive: boolean }) => string }) {
  const { open, setOpen, root, button } = useDropdown();
  const { pathname } = useLocation();
  const inside = items.some((x) => x.to === pathname);
  return (
    <div ref={root} className="relative">
      <button ref={button} className={className({ isActive: open || inside })} aria-expanded={open} onClick={() => setOpen(!open)}>
        設定 <span aria-hidden>▾</span>
      </button>
      {open && (
        // 右端に置くので、右にそろえて開く
        <div className="card absolute right-0 z-50 mt-1 w-44 py-1 shadow-lg">
          {items.map((x) => (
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
