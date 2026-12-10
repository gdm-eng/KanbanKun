import { NavLink, useLocation } from 'react-router';
import type { MenuItem } from './SettingsMenu.tsx';
import { useDropdown } from './useDropdown.ts';

const ITEMS = [
  { to: '/tasks', label: 'タスク一覧' },
  { to: '/gantt', label: 'ガント一覧' },
  { to: '/workload', label: '負荷' },
];

const itemClass = ({ isActive }: { isActive: boolean }) =>
  `block px-3 py-2 text-sm ${isActive ? 'bg-slate-200 font-semibold' : 'hover:bg-slate-100 focus:bg-slate-100'}`;

/** その画面（またはその下の画面）を開いているか。NavLink の判定と同じにする */
const isUnder = (pathname: string, x: MenuItem & { end?: boolean }) =>
  x.end ? pathname === x.to : pathname === x.to || pathname.startsWith(`${x.to}/`);

/**
 * 上のメニューの「その他 ▾」。リーダーが全体を見る画面をまとめる。
 * extra は、画面の幅が足りずに左のメニューから移ってきたもの（上に区切って出す）
 */
export function MoreMenu({ className, extra = [] }: { className: (s: { isActive: boolean }) => string; extra?: (MenuItem & { end?: boolean })[] }) {
  const { open, setOpen, root, button } = useDropdown();
  const { pathname } = useLocation();
  const inside = [...extra, ...ITEMS].some((x) => isUnder(pathname, x));
  return (
    <div ref={root} className="relative">
      <button ref={button} className={className({ isActive: open || inside })} aria-expanded={open} onClick={() => setOpen(!open)}>
        その他 <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="card absolute left-0 z-50 mt-1 w-40 py-1 shadow-lg">
          {extra.map((x) => (
            <NavLink key={x.to} to={x.to} end={x.end} onClick={() => setOpen(false)} className={itemClass}>
              {x.label}
            </NavLink>
          ))}
          {extra.length > 0 && <div className="my-1 border-t border-slate-200" />}
          {ITEMS.map((x) => (
            <NavLink key={x.to} to={x.to} onClick={() => setOpen(false)} className={itemClass}>
              {x.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}
