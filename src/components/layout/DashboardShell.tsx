import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Search,

  ChevronLeft,
  ChevronRight,
  Database,
  KeyRound,
  LogOut,
  Menu,
  Megaphone,
  ShieldCheck,
  X,
  CheckCheck,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { Announcement, PortalNotification } from '../../types/portal';
import { portalApi } from '../../services/dataProvider';
import { ChangePasswordModal } from '../common/ChangePasswordModal';
import { SessionTimeoutModal } from '../common/SessionTimeoutModal';
import { formatRelativeTime } from '../../utils/statusStyles';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: number | string;
}

interface DashboardShellProps {
  navItems: NavItem[];
  activeTab: string;
  onTabChange: (id: string) => void;
  title: string;
  subtitle: string;
  notifications: PortalNotification[];
  onRefreshNotifications: () => void;
  children: React.ReactNode;
}

const ROLE_LABELS = {
  admin: 'Platform Admin',
  team_lead: 'Team Lead',
  recruiter: 'HR Recruiter',
};

export function DashboardShell({
  navItems,
  activeTab,
  onTabChange,
  title,
  subtitle,
  notifications,
  onRefreshNotifications,
  children,
}: DashboardShellProps) {
  const { user, mode, idleRemainingSeconds, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [notifOpen]);

  const [compact, setCompact] = useState(() => localStorage.getItem('nt-density') === 'compact');
  const [welcomeHidden, setWelcomeHidden] = useState(() => localStorage.getItem('nt-welcome-hidden') === '1');
  const dismissWelcome = () => {
    setWelcomeHidden(true);
    localStorage.setItem('nt-welcome-hidden', '1');
  };
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => { localStorage.setItem('nt-density', compact ? 'compact' : 'comfortable'); }, [compact]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(v => !v); }
      if (e.key === 'Escape') { setSearchOpen(false); setNotifOpen(false); setMobileOpen(false); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [dismissedAnnouncements, setDismissedAnnouncements] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('nt-dismissed-announcements') || '[]') as string[];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    portalApi.getAnnouncements().then(setAnnouncements).catch(() => {});
  }, []);
  const dismissAnnouncement = (id: string) => {
    setDismissedAnnouncements((prev) => {
      const next = [...prev, id];
      localStorage.setItem('nt-dismissed-announcements', JSON.stringify(next));
      return next;
    });
  };
  const visibleAnnouncements = announcements.filter((a) => a.is_active && !dismissedAnnouncements.includes(a.id));

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const mins = Math.floor(idleRemainingSeconds / 60);
  const secs = idleRemainingSeconds % 60;
  const countdownText = `${mins}:${String(secs).padStart(2, '0')}`;

  const handleMarkRead = async (id: string) => {
    await portalApi.markNotificationRead(id);
    onRefreshNotifications();
  };

  const handleMarkAllRead = async () => {
    await portalApi.markAllNotificationsRead();
    onRefreshNotifications();
  };

  const sidebarContent = (
    <div className="relative flex h-full flex-col overflow-hidden bg-gradient-to-b from-[#081426] via-[#0a192f] to-[#1e1b4b] text-slate-200">
      {/* Ambient glow accents */}
      <div className="pointer-events-none absolute -top-24 -right-24 h-56 w-56 rounded-full bg-blue-600/25 blur-3xl" />
      <div className="pointer-events-none absolute bottom-24 -left-20 h-48 w-48 rounded-full bg-violet-600/20 blur-3xl" />
      {/* Brand Header */}
      <div className="relative flex h-16 items-center justify-between border-b border-white/10 px-4">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-indigo-600 to-violet-600 font-display text-sm font-extrabold text-white shadow-lg shadow-indigo-950/50 ring-1 ring-white/20">
            RQ
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold text-white">REQRA</p>
              <p className="truncate text-[10px] font-medium tracking-wider text-blue-300 uppercase">
                Recruitment Portal
              </p>
            </div>
          )}
        </div>
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="hidden rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:inline-flex"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
        <button
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Role Pill */}
      {!collapsed && user && (
        <div className="relative mx-3 mt-4 rounded-xl border border-white/10 bg-gradient-to-r from-blue-500/15 to-violet-500/15 p-3 backdrop-blur-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-blue-400" />
            <span className="text-xs font-semibold text-white">{ROLE_LABELS[user.role]}</span>
          </div>
          <p className="mt-1 truncate text-xs text-slate-300">{user.full_name}</p>
          {user.team_name && <p className="truncate text-[11px] text-blue-300">{user.team_name}</p>}
        </div>
      )}

      {/* Navigation */}
      <nav className="relative mt-4 flex-1 space-y-1 overflow-y-auto px-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                onTabChange(item.id);
                setMobileOpen(false);
              }}
              className={`group flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs font-semibold transition-all duration-200 ${
                active
                  ? 'bg-gradient-to-r from-blue-600 to-violet-600 text-white shadow-lg shadow-indigo-950/40'
                  : 'text-slate-300 hover:translate-x-0.5 hover:bg-white/10 hover:text-white'
              }`}
              aria-current={active ? "page" : undefined}
              title={collapsed ? item.label : undefined}
            >
              <div className="flex items-center gap-3 overflow-hidden">
                <Icon className={`h-4 w-4 shrink-0 transition-transform duration-200 ${active ? '' : 'group-hover:scale-110'}`} />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </div>
              {!collapsed && item.badge !== undefined && Number(item.badge) > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold transition ${
                    active ? 'bg-white/25 text-white' : 'bg-brand-500/20 text-brand-300 group-hover:bg-brand-500/30'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer Security Info */}
      <div className="relative border-t border-white/10 p-3">
        <button
          onClick={() => setPwOpen(true)}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-300 hover:bg-white/8 hover:text-white"
        >
          <KeyRound className="h-4 w-4 shrink-0" />
          {!collapsed && <span>Change Password</span>}
        </button>
        <button
          onClick={() => logout()}
          className="mt-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className={`nt-shell flex min-h-screen bg-slate-50 ${compact ? 'nt-compact' : ''}`}>
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 transition-all duration-200 lg:block ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 shrink-0">{sidebarContent}</div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/90 px-4 shadow-xs backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate font-display text-base font-bold text-[#0a192f] sm:text-lg">{title}</h1>
              <p className="hidden truncate text-xs text-slate-500 sm:block">{subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button type="button" onClick={() => { setQuery(''); setSearchOpen(true); }} className="nt-search-trigger" aria-label="Search navigation"><Search className="h-4 w-4"/><span className="hidden xl:inline">Find a page</span><kbd className="hidden xl:inline">Ctrl K</kbd></button>
            {/* Database Mode Indicator */}
            <div
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold md:inline-flex ${
                mode === 'supabase'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-100 text-slate-700'
              }`}
              title="Active backend persistence engine"
            >
              <Database className="h-3 w-3" />
              <span>{mode === 'supabase' ? 'Supabase Live DB' : 'SQLite Persistent DB'}</span>
            </div>

            {/* Session Timeout Badge */}
            <div
              className="hidden items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 sm:inline-flex"
              title="Automatic inactivity session timeout"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>Session {countdownText}</span>
            </div>

            {/* Notification Bell */}
            <div ref={notifRef} className="relative">
              <button
                onClick={() => setNotifOpen((o) => !o)}
                className="relative rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 animate-scale-in items-center justify-center rounded-full bg-gradient-to-r from-blue-600 to-violet-600 px-1 text-[10px] font-bold text-white shadow-md shadow-indigo-600/40">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:w-96">
                  <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3">
                    <span className="font-display text-xs font-bold text-[#0a192f]">
                      Notifications ({unreadCount} unread)
                    </span>
                    {unreadCount > 0 && (
                      <button
                        onClick={handleMarkAllRead}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
                    {notifications.length === 0 && (
                      <div className="p-6 text-center text-xs text-slate-500">No notifications yet.</div>
                    )}
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        onClick={() => !n.is_read && handleMarkRead(n.id)}
                        className={`cursor-pointer px-4 py-3 text-xs transition ${
                          n.is_read ? 'bg-white text-slate-500' : 'bg-blue-50/50 text-slate-800 hover:bg-blue-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0a192f]">{n.title}</span>
                          <span className="text-[10px] text-slate-400">{formatRelativeTime(n.created_at)}</span>
                        </div>
                        <p className="mt-1 leading-relaxed">{n.message}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* User Avatar */}
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-violet-600 text-[10px] font-bold text-white shadow-sm">
                {user?.full_name
                  .split(' ')
                  .map((p) => p[0])
                  .slice(0, 2)
                  .join('')}
              </div>
              <span className="hidden text-xs font-semibold text-[#0a192f] sm:inline">{user?.full_name}</span>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          {visibleAnnouncements.map((a) => (
            <div
              key={a.id}
              className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-50 px-4 py-3 shadow-xs"
            >
              <div className="flex min-w-0 items-start gap-3">
                <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-amber-900">{a.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-amber-800">{a.message}</p>
                  <p className="mt-1 text-[10px] font-semibold tracking-wide text-amber-600 uppercase">
                    {a.created_by_name}
                    {a.created_by_role ? ` • ${a.created_by_role.replace('_', ' ')}` : ''} •{' '}
                    {formatRelativeTime(a.created_at)}
                  </p>
                </div>
              </div>
              <button
                onClick={() => dismissAnnouncement(a.id)}
                aria-label="Dismiss announcement"
                className="shrink-0 rounded-lg p-1 text-amber-500 transition hover:bg-amber-100 hover:text-amber-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
          {!welcomeHidden && (
            <section className="nt-welcome mb-6 cursor-pointer" onClick={dismissWelcome} title="Click to dismiss">
              <div><p className="nt-eyebrow">YOUR RECRUITMENT WORKSPACE</p><h2>Welcome, {user?.full_name.split(' ')[0] || 'team member'}.</h2><p>Make every connection count.</p></div>
              <div className="nt-welcome-actions"><span>{new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</span><button type="button" onClick={(e) => { e.stopPropagation(); setCompact(v => !v); }} aria-pressed={compact}>{compact ? 'Comfortable view' : 'Compact view'}</button><button type="button" onClick={(e) => { e.stopPropagation(); dismissWelcome(); }} aria-label="Dismiss welcome" className="rounded-lg border border-white/25 bg-white/10 px-2 py-1 text-[11px] font-semibold text-white hover:bg-white/20">✕</button></div>
            </section>
          )}
          <div key={activeTab} className="animate-fade-up">
            {children}
          </div>
        </main>
      </div>

      {searchOpen && <div className="nt-command-backdrop" onClick={() => setSearchOpen(false)}><section role="dialog" aria-modal="true" aria-label="Find a page" className="nt-command" onClick={e => e.stopPropagation()}><div className="flex items-center gap-3 p-4 border-b border-slate-200"><Search className="h-5 w-5 text-indigo-600"/><input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Search your workspace…" className="flex-1 min-w-0 outline-none"/><button aria-label="Close search" onClick={() => setSearchOpen(false)}><X className="h-5 w-5"/></button></div><div className="p-3 max-h-80 overflow-y-auto">{navItems.filter(n => n.label.toLowerCase().includes(query.toLowerCase())).map(n => <button key={n.id} className="nt-command-item" onClick={() => { onTabChange(n.id); setSearchOpen(false); }}><n.icon className="h-4 w-4"/>{n.label}<ChevronRight className="ml-auto h-4 w-4"/></button>)}{!navItems.some(n => n.label.toLowerCase().includes(query.toLowerCase())) && <p className="p-4 text-sm text-slate-500">No matching pages.</p>}</div></section></div>}
      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
      <SessionTimeoutModal />
    </div>
  );
}
