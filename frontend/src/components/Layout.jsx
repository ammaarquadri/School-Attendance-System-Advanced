import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, BookOpen, Users, GraduationCap, CalendarDays, Bell, History, LogOut, Menu, X, KeyRound, ClipboardCheck, UserCog } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useSystem } from '../context/SystemContext.jsx';
import { Credit } from './Credit.jsx';
import { ModeBadge } from './ModeBadge.jsx';
import { todayInSchoolTz, formatLongDate, SCHOOL_TIMEZONE } from '../lib/dates.js';
import { initials, cx } from '../lib/format.js';

const ADMIN_LINKS = [
  ['/admin', LayoutDashboard, 'Dashboard', true], ['/admin/classes', BookOpen, 'Classes'], ['/admin/students', Users, 'Students'],
  ['/admin/teachers', UserCog, 'Teachers'], ['/admin/holidays', CalendarDays, 'Holidays'], ['/admin/notifications', Bell, 'Notifications'], ['/admin/audit', History, 'Audit trail'],
];
const TEACHER_LINKS = [['/teacher', LayoutDashboard, 'Dashboard', true], ['/teacher/classes', ClipboardCheck, 'My classes']];

function Nav({ links, onNavigate }) {
  return (
    <nav className="space-y-1" aria-label="Main">
      {links.map(([to, Icon, label, end]) => (
        <NavLink key={to} to={to} end={end} onClick={onNavigate}
          className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition', isActive ? 'bg-indigo-600 text-white shadow' : 'text-slate-300 hover:bg-slate-800 hover:text-white')}>
          <Icon size={18} />{label}
        </NavLink>
      ))}
    </nav>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-3">
      <div className="rounded-xl bg-indigo-500 p-2 text-white"><GraduationCap size={22} /></div>
      <div><div className="font-bold tracking-tight text-white">Attendly</div><div className="text-xs text-slate-400">School attendance</div></div>
    </div>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const links = user.role === 'ADMIN' ? ADMIN_LINKS : TEACHER_LINKS;
  useSystem(); // re-render when the server clock is re-synchronised
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 60_000); return () => clearInterval(t); }, []); // the date changes at school midnight
  const today = todayInSchoolTz();

  useEffect(() => { setOpen(false); }, [location.pathname]);

  const signOut = async () => { await logout(); navigate('/login', { replace: true }); };

  const sidebar = (
    <div className="flex h-full flex-col justify-between bg-slate-950 p-5">
      <div>
        <div className="mb-8"><Brand /></div>
        <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">{user.role === 'ADMIN' ? 'Administration' : 'Teacher workspace'}</p>
        <Nav links={links} onNavigate={() => setOpen(false)} />
      </div>
      <div className="space-y-2 border-t border-slate-800 pt-4">
        <div className="flex items-center gap-3 px-1">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-slate-200" aria-hidden>{initials(user.fullName || user.username)}</div>
          <div className="min-w-0"><p className="truncate text-sm font-semibold text-white" data-testid="user-name">{user.fullName || user.username}</p><p className="text-xs capitalize text-slate-400">{user.role.toLowerCase()}</p></div>
        </div>
        <NavLink to="/account/password" className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-slate-300 hover:bg-slate-800"><KeyRound size={16} />Change password</NavLink>
        <button type="button" onClick={signOut} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-slate-300 hover:bg-slate-800" data-testid="logout"><LogOut size={16} />Sign out</button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/60" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 shadow-2xl">{sidebar}</aside>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close menu" className="absolute right-4 top-4 rounded-lg bg-white/90 p-2"><X size={18} /></button>
        </div>
      )}

      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur sm:px-6">
        <button type="button" onClick={() => setOpen(true)} aria-label="Open menu" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"><Menu size={20} /></button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-800" data-testid="school-date">{formatLongDate(today)}</p>
          <p className="hidden text-xs text-slate-500 sm:block">School time ({SCHOOL_TIMEZONE})</p>
        </div>
        <ModeBadge />
      </header>

      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:py-8">
        {user?.warnings?.includes('DEFAULT_DEMO_PASSWORD') && (
          <div role="alert" data-testid="demo-password-banner" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span>You are using the published demo password. Anyone who has read the documentation can sign in as you. Change it before real use.</span>
            <Link to="/account/password" className="font-semibold underline">Change password</Link>
          </div>
        )}
        <Outlet />
      </main>
      <Credit />
    </div>
  );
}
