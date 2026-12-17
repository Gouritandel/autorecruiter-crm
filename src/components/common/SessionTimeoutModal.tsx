import { Clock, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export function SessionTimeoutModal() {
  const { timeoutWarningSeconds, extendSession, logout } = useAuth();
  if (timeoutWarningSeconds === null) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#061020]/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-2xl border border-amber-200 bg-white p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <Clock className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-[#0a192f]">Session Timeout Warning</h3>
            <p className="text-xs text-slate-500">Automatic security lock due to inactivity</p>
          </div>
        </div>
        <p className="mt-4 text-sm text-slate-600">
          For candidate data protection, your session will automatically expire in{' '}
          <span className="font-bold text-amber-700">{timeoutWarningSeconds}s</span>.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={() => logout('Signed out before session timeout.')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
          <button
            onClick={extendSession}
            className="rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#112240]"
          >
            Stay Signed In
          </button>
        </div>
      </div>
    </div>
  );
}
