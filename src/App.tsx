import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './components/auth/LoginPage';
import { AdminDashboard } from './components/dashboards/AdminDashboard';
import { TeamLeadDashboard } from './components/dashboards/TeamLeadDashboard';
import { RecruiterDashboard } from './components/dashboards/RecruiterDashboard';

function PortalRouter() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-12 w-12 animate-pulse items-center justify-center rounded-xl bg-[#0a192f] font-display text-lg font-extrabold text-white">
            NT
          </div>
          <p className="text-xs font-semibold text-slate-500">Verifying Neuro Transformers session...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  if (user.role === 'admin') {
    return <AdminDashboard />;
  }

  if (user.role === 'team_lead') {
    return <TeamLeadDashboard />;
  }

  return <RecruiterDashboard />;
}

export function App() {
  return (
    <AuthProvider>
      <PortalRouter />
    </AuthProvider>
  );
}

export default App;
