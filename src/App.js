import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './components/auth/LoginPage';
const AdminDashboard = lazy(() => import('./components/dashboards/AdminDashboard').then(({ AdminDashboard }) => ({ default: AdminDashboard })));
const TeamLeadDashboard = lazy(() => import('./components/dashboards/TeamLeadDashboard').then(({ TeamLeadDashboard }) => ({ default: TeamLeadDashboard })));
const RecruiterDashboard = lazy(() => import('./components/dashboards/RecruiterDashboard').then(({ RecruiterDashboard }) => ({ default: RecruiterDashboard })));
function DashboardLoading() {
    return _jsx("div", { className: "flex min-h-screen items-center justify-center bg-slate-50", children: _jsx("p", { className: "text-xs font-semibold text-slate-500", children: "Loading your dashboard..." }) });
}
function PortalRouter() {
    const { user, loading } = useAuth();
    if (loading) {
        return (_jsx("div", { className: "flex min-h-screen items-center justify-center bg-slate-50", children: _jsxs("div", { className: "flex flex-col items-center gap-3", children: [_jsx("div", { className: "flex h-12 w-12 animate-pulse items-center justify-center rounded-xl bg-brand-gradient font-display text-lg font-extrabold text-white", children: "AR" }), _jsx("p", { className: "text-xs font-semibold text-slate-500", children: "Verifying Autorecruiter session..." })] }) }));
    }
    if (!user) {
        return _jsx(LoginPage, {});
    }
    if (user.role === 'admin') {
        return _jsx(Suspense, { fallback: _jsx(DashboardLoading, {}), children: _jsx(AdminDashboard, {}) });
    }
    if (user.role === 'team_lead') {
        return _jsx(Suspense, { fallback: _jsx(DashboardLoading, {}), children: _jsx(TeamLeadDashboard, {}) });
    }
    return _jsx(Suspense, { fallback: _jsx(DashboardLoading, {}), children: _jsx(RecruiterDashboard, {}) });
}
export function App() {
    return (_jsx(AuthProvider, { children: _jsx(PortalRouter, {}) }));
}
export default App;
