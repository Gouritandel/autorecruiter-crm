import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { Bell, Search, ChevronLeft, ChevronRight, KeyRound, LogOut, Menu, Megaphone, ShieldCheck, X, CheckCheck, } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { portalApi } from '../../services/dataProvider';
import { ChangePasswordModal } from '../common/ChangePasswordModal';
import { SessionTimeoutModal } from '../common/SessionTimeoutModal';
import { PayoutRequestsPanel } from '../common/PayoutRequestsPanel';
import { formatRelativeTime } from '../../utils/statusStyles';
const ROLE_LABELS = {
    admin: 'Platform Admin',
    team_lead: 'Team Lead',
    recruiter: 'HR Recruiter',
};
const TECH_SUPPORT_EMAIL = import.meta.env.VITE_TECH_SUPPORT_EMAIL || 'techsupport@neurotransformers.com';
export function DashboardShell({ navItems, activeTab, onTabChange, title, subtitle, notifications, onRefreshNotifications, children, }) {
    const { user, mode, idleRemainingSeconds, logout } = useAuth();
    const [collapsed, setCollapsed] = useState(false);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [notifOpen, setNotifOpen] = useState(false);
    const [pwOpen, setPwOpen] = useState(false);
    useEffect(() => {
        const sidebars = document.querySelectorAll('.nt-shell');
        sidebars.forEach((sidebar) => {
            const footers = Array.from(sidebar.querySelectorAll('div')).filter((element) => (
                element.classList.contains('border-t')
                && element.classList.contains('p-3')
                && element.querySelector('button')
            ));
            footers.forEach((footer) => {
                let contact = footer.querySelector('[data-tech-support-contact]');
                if (!contact) {
                    contact = document.createElement('a');
                    contact.dataset.techSupportContact = 'true';
                    contact.href = `mailto:${TECH_SUPPORT_EMAIL}`;
                    contact.className = 'mb-1 block rounded-lg px-3 py-2 text-[10px] font-medium text-slate-600 hover:bg-white hover:text-[#26374b]';
                    footer.insertBefore(contact, footer.firstChild);
                }
                contact.textContent = collapsed ? 'Contact Support' : `Contact: ${TECH_SUPPORT_EMAIL}`;
                contact.classList.toggle('text-center', collapsed);
                contact.title = `Contact ${TECH_SUPPORT_EMAIL}`;
            });
        });
    }, [collapsed, mobileOpen]);
    const notifRef = useRef(null);
    useEffect(() => {
        if (!notifOpen)
            return;
        const handleOutside = (event) => {
            if (notifRef.current && !notifRef.current.contains(event.target)) {
                setNotifOpen(false);
            }
        };
        const handleKey = (event) => {
            if (event.key === 'Escape')
                setNotifOpen(false);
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
        const handler = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setSearchOpen(v => !v);
            }
            if (e.key === 'Escape') {
                setSearchOpen(false);
                setNotifOpen(false);
                setMobileOpen(false);
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);
    const [announcements, setAnnouncements] = useState([]);
    const [dismissedAnnouncements, setDismissedAnnouncements] = useState(() => {
        try {
            return JSON.parse(localStorage.getItem('nt-dismissed-announcements') || '[]');
        }
        catch {
            return [];
        }
    });
    useEffect(() => {
        portalApi.getAnnouncements().then(setAnnouncements).catch(() => { });
    }, []);
    const dismissAnnouncement = (id) => {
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
    const handleMarkRead = async (id) => {
        await portalApi.markNotificationRead(id);
        onRefreshNotifications();
    };
    const handleMarkAllRead = async () => {
        await portalApi.markAllNotificationsRead();
        onRefreshNotifications();
    };
    const sidebarContent = (_jsxs("div", { className: "relative flex h-full flex-col overflow-hidden border-r border-slate-200 bg-gradient-to-b from-[#edf4ff] via-white to-[#f1f6fc] text-slate-700", children: [_jsx("div", { className: "pointer-events-none absolute -top-24 -right-24 h-56 w-56 rounded-full bg-brand-300/35 blur-3xl" }), _jsx("div", { className: "pointer-events-none absolute bottom-24 -left-20 h-48 w-48 rounded-full bg-violet-300/30 blur-3xl" }), _jsxs("div", { className: "relative flex h-16 items-center justify-between border-b border-slate-200/80 px-4", children: [_jsxs("div", { className: "flex items-center gap-2.5 overflow-hidden", children: [_jsx("div", { className: "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-600 via-indigo-600 to-violet-600 font-display text-sm font-extrabold text-white shadow-md shadow-brand-900/15 ring-1 ring-white/80", children: "AR" }), !collapsed && (_jsxs("div", { className: "min-w-0", children: [_jsx("p", { className: "truncate font-display text-sm font-bold text-[#26374b]", children: "Autorecruiter" }), _jsx("p", { className: "truncate text-[10px] font-medium tracking-wider text-slate-500 uppercase", children: "Recruitment Workspace" })] }))] }), _jsx("button", { onClick: () => setCollapsed((c) => !c), className: "hidden rounded-md p-1.5 text-slate-500 transition hover:bg-brand-100 hover:text-[#26374b] lg:inline-flex", title: collapsed ? 'Expand sidebar' : 'Collapse sidebar', children: collapsed ? _jsx(ChevronRight, { className: "h-4 w-4" }) : _jsx(ChevronLeft, { className: "h-4 w-4" }) }), _jsx("button", { onClick: () => setMobileOpen(false), className: "rounded-md p-1.5 text-slate-500 transition hover:bg-brand-100 hover:text-[#26374b] lg:hidden", children: _jsx(X, { className: "h-4 w-4" }) })] }), !collapsed && user && (_jsxs("div", { className: "relative mx-3 mt-4 rounded-xl border border-brand-200/80 bg-gradient-to-r from-brand-50 to-violet-50 p-3 shadow-sm", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(ShieldCheck, { className: "h-4 w-4 shrink-0 text-brand-700" }), _jsx("span", { className: "text-xs font-semibold text-slate-800", children: ROLE_LABELS[user.role] })] }), _jsx("p", { className: "mt-1 truncate text-xs text-slate-600", children: user.full_name }), user.team_name && _jsx("p", { className: "truncate text-[11px] text-blue-700", children: user.team_name })] })), _jsx("nav", { className: "relative mt-4 flex-1 space-y-1 overflow-y-auto px-3", children: navItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (_jsxs("button", { onClick: () => {
                            onTabChange(item.id);
                            setMobileOpen(false);
                        }, className: `group flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs font-semibold transition-all duration-200 ${active
                            ? 'bg-gradient-to-r from-brand-700 to-indigo-700 text-white shadow-md shadow-brand-900/15'
                            : 'text-slate-600 hover:translate-x-0.5 hover:bg-white hover:text-[#26374b]'}`, "aria-current": active ? "page" : undefined, title: collapsed ? item.label : undefined, children: [_jsxs("div", { className: "flex items-center gap-3 overflow-hidden", children: [_jsx(Icon, { className: `h-4 w-4 shrink-0 transition-transform duration-200 ${active ? '' : 'group-hover:scale-110'}` }), !collapsed && _jsx("span", { className: "truncate", children: item.label })] }), !collapsed && item.badge !== undefined && Number(item.badge) > 0 && (_jsx("span", { className: `rounded-full px-1.5 py-0.5 text-[10px] font-bold transition ${active ? 'bg-white/25 text-white' : 'bg-brand-100 text-brand-800 group-hover:bg-brand-200'}`, children: item.badge }))] }, item.id));
                }) }), _jsxs("div", { className: "relative border-t border-slate-200/80 p-3", children: [_jsxs("button", { onClick: () => setPwOpen(true), className: "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-white hover:text-[#26374b]", children: [_jsx(KeyRound, { className: "h-4 w-4 shrink-0" }), !collapsed && _jsx("span", { children: "Change Password" })] }), _jsxs("button", { onClick: () => logout(), className: "mt-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-amber-800 transition hover:bg-amber-50 hover:text-amber-900", children: [_jsx(LogOut, { className: "h-4 w-4 shrink-0" }), !collapsed && _jsx("span", { children: "Sign Out" })] })] })] }));
    return (_jsxs("div", { className: `nt-shell flex min-h-screen bg-slate-50 ${compact ? 'nt-compact' : ''}`, children: [_jsx("aside", { className: `hidden shrink-0 transition-all duration-200 lg:block ${collapsed ? 'w-[72px]' : 'w-64'}`, children: _jsx("div", { className: "sticky top-0 h-screen", children: sidebarContent }) }), mobileOpen && (_jsxs("div", { className: "fixed inset-0 z-50 flex lg:hidden", children: [_jsx("div", { className: "w-64 shrink-0", children: sidebarContent }), _jsx("div", { className: "flex-1 bg-black/50", onClick: () => setMobileOpen(false) })] })), _jsxs("div", { className: "flex min-w-0 flex-1 flex-col", children: [_jsxs("header", { className: "sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/90 px-4 shadow-xs backdrop-blur-md sm:px-6", children: [_jsxs("div", { className: "flex items-center gap-3 min-w-0", children: [_jsx("button", { onClick: () => setMobileOpen(true), className: "rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 lg:hidden", children: _jsx(Menu, { className: "h-4 w-4" }) }), _jsxs("div", { className: "min-w-0", children: [_jsx("h1", { className: "truncate font-display text-base font-bold text-[#26374b] sm:text-lg", children: title }), _jsx("p", { className: "hidden truncate text-xs text-slate-500 sm:block", children: subtitle })] })] }), _jsxs("div", { className: "flex items-center gap-2.5", children: [_jsxs("button", { type: "button", onClick: () => { setQuery(''); setSearchOpen(true); }, className: "nt-search-trigger", "aria-label": "Search navigation", children: [_jsx(Search, { className: "h-4 w-4" }), _jsx("span", { className: "hidden xl:inline", children: "Find a page" }), _jsx("kbd", { className: "hidden xl:inline", children: "Ctrl K" })] }),     null, _jsxs("div", { className: "hidden items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 sm:inline-flex", title: "Automatic inactivity session timeout", children: [_jsx("span", { className: "h-1.5 w-1.5 rounded-full bg-emerald-500" }), _jsxs("span", { children: ["Session ", countdownText] })] }), _jsxs("div", { ref: notifRef, className: "relative", children: [_jsxs("button", { onClick: () => setNotifOpen((o) => !o), className: "relative rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50", "aria-label": "Notifications", children: [_jsx(Bell, { className: "h-4 w-4" }), unreadCount > 0 && (_jsx("span", { className: "absolute -top-1 -right-1 flex h-4 min-w-4 animate-scale-in items-center justify-center rounded-full bg-gradient-to-r from-blue-600 to-violet-600 px-1 text-[10px] font-bold text-white shadow-md shadow-indigo-600/40", children: unreadCount }))] }), notifOpen && (_jsxs("div", { className: "absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:w-96", children: [_jsxs("div", { className: "flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3", children: [_jsxs("span", { className: "font-display text-xs font-bold text-[#26374b]", children: ["Notifications (", unreadCount, " unread)"] }), unreadCount > 0 && (_jsxs("button", { onClick: handleMarkAllRead, className: "inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700", children: [_jsx(CheckCheck, { className: "h-3.5 w-3.5" }), "Mark all read"] }))] }), _jsxs("div", { className: "max-h-80 divide-y divide-slate-100 overflow-y-auto", children: [notifications.length === 0 && (_jsx("div", { className: "p-6 text-center text-xs text-slate-500", children: "No notifications yet." })), notifications.map((n) => (_jsxs("div", { onClick: () => !n.is_read && handleMarkRead(n.id), className: `cursor-pointer px-4 py-3 text-xs transition ${n.is_read ? 'bg-white text-slate-500' : 'bg-blue-50/50 text-slate-800 hover:bg-blue-50'}`, children: [_jsxs("div", { className: "flex items-center justify-between gap-2", children: [_jsx("span", { className: "font-semibold text-[#26374b]", children: n.title }), _jsx("span", { className: "text-[10px] text-slate-400", children: formatRelativeTime(n.created_at) })] }), _jsx("p", { className: "mt-1 leading-relaxed", children: n.message })] }, n.id)))] })] }))] }), _jsxs("div", { className: "flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5", children: [_jsx("div", { className: "flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-violet-600 text-[10px] font-bold text-white shadow-sm", children: user?.full_name
                                                    .split(' ')
                                                    .map((p) => p[0])
                                                    .slice(0, 2)
                                                    .join('') }), _jsx("span", { className: "hidden text-xs font-semibold text-[#26374b] sm:inline", children: user?.full_name })] })] })] }), _jsxs("main", { className: "flex-1 p-4 sm:p-6", children: [visibleAnnouncements.map((a) => (_jsxs("div", { className: "mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-50 px-4 py-3 shadow-xs", children: [_jsxs("div", { className: "flex min-w-0 items-start gap-3", children: [_jsx(Megaphone, { className: "mt-0.5 h-4 w-4 shrink-0 text-amber-600" }), _jsxs("div", { className: "min-w-0", children: [_jsx("p", { className: "text-xs font-bold text-amber-900", children: a.title }), _jsx("p", { className: "mt-0.5 text-xs leading-relaxed text-amber-800", children: a.message }), _jsxs("p", { className: "mt-1 text-[10px] font-semibold tracking-wide text-amber-600 uppercase", children: [a.created_by_name, a.created_by_role ? ` â€¢ ${a.created_by_role.replace('_', ' ')}` : '', " \u2022", ' ', formatRelativeTime(a.created_at)] })] })] }), _jsx("button", { onClick: () => dismissAnnouncement(a.id), "aria-label": "Dismiss announcement", className: "shrink-0 rounded-lg p-1 text-amber-500 transition hover:bg-amber-100 hover:text-amber-700", children: _jsx(X, { className: "h-4 w-4" }) })] }, a.id))), !welcomeHidden && (_jsxs("section", { className: "nt-welcome mb-6 cursor-pointer", onClick: dismissWelcome, title: "Click to dismiss", children: [_jsxs("div", { children: [_jsx("p", { className: "nt-eyebrow", children: "YOUR RECRUITMENT WORKSPACE" }), _jsxs("h2", { children: ["Welcome, ", user?.full_name.split(' ')[0] || 'team member', "."] }), _jsx("p", { children: "Make every connection count." })] }), _jsxs("div", { className: "nt-welcome-actions", children: [_jsx("span", { children: new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()) }), _jsx("button", { type: "button", onClick: (e) => { e.stopPropagation(); setCompact(v => !v); }, "aria-pressed": compact, children: compact ? 'Comfortable view' : 'Compact view' }), _jsx("button", { type: "button", onClick: (e) => { e.stopPropagation(); dismissWelcome(); }, "aria-label": "Dismiss welcome", className: "rounded-lg border border-white/25 bg-white/10 px-2 py-1 text-[11px] font-semibold text-white hover:bg-white/20", children: "\u2715" })] })] })), _jsx("div", { className: "animate-fade-up", children: children }, activeTab), ((user?.role === 'recruiter' && activeTab === 'wallet') || (user?.role === 'admin' && activeTab === 'budget') || (user?.role === 'team_lead' && activeTab === 'payouts')) && _jsx(PayoutRequestsPanel, {})] })] }), searchOpen && _jsx("div", { className: "nt-command-backdrop", onClick: () => setSearchOpen(false), children: _jsxs("section", { role: "dialog", "aria-modal": "true", "aria-label": "Find a page", className: "nt-command", onClick: e => e.stopPropagation(), children: [_jsxs("div", { className: "flex items-center gap-3 p-4 border-b border-slate-200", children: [_jsx(Search, { className: "h-5 w-5 text-indigo-600" }), _jsx("input", { autoFocus: true, value: query, onChange: e => setQuery(e.target.value), placeholder: "Search your workspace\u2026", className: "flex-1 min-w-0 outline-none" }), _jsx("button", { "aria-label": "Close search", onClick: () => setSearchOpen(false), children: _jsx(X, { className: "h-5 w-5" }) })] }), _jsxs("div", { className: "p-3 max-h-80 overflow-y-auto", children: [navItems.filter(n => n.label.toLowerCase().includes(query.toLowerCase())).map(n => _jsxs("button", { className: "nt-command-item", onClick: () => { onTabChange(n.id); setSearchOpen(false); }, children: [_jsx(n.icon, { className: "h-4 w-4" }), n.label, _jsx(ChevronRight, { className: "ml-auto h-4 w-4" })] }, n.id)), !navItems.some(n => n.label.toLowerCase().includes(query.toLowerCase())) && _jsx("p", { className: "p-4 text-sm text-slate-500", children: "No matching pages." })] })] }) }), _jsx(ChangePasswordModal, { open: pwOpen, onClose: () => setPwOpen(false) }), _jsx(SessionTimeoutModal, {})] }));
}
