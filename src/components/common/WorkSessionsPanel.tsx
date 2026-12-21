import { Clock, LogIn, LogOut, RefreshCw, Users } from 'lucide-react';
import { KpiCard } from './KpiCard';
import type { Team, WorkSessionsResponse } from '../../types/portal';

function formatHours(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function formatReasonBadge(status: 'active' | 'completed', reason: string) {
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
        Online
      </span>
    );
  }
  if (reason === 'timeout') {
    return <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">Timeout</span>;
  }
  if (reason === 'auto_closed') {
    return <span className="whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">Auto-Closed</span>;
  }
  return <span className="whitespace-nowrap rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">Signed Out</span>;
}

interface WorkSessionsPanelProps {
  data: WorkSessionsResponse | null;
  period: 'today' | '7d' | 'all';
  onPeriodChange: (period: 'today' | '7d' | 'all') => void;
  onRefresh: () => void;
  showTeamFilter?: boolean;
  teams?: Team[];
  teamFilter?: string;
  onTeamFilterChange?: (teamId: string) => void;
  scopeLabel?: string;
}

export function WorkSessionsPanel({
  data,
  period,
  onPeriodChange,
  onRefresh,
  showTeamFilter = false,
  teams = [],
  teamFilter = '',
  onTeamFilterChange,
  scopeLabel = 'All freelancer teams',
}: WorkSessionsPanelProps) {
  const totals = data?.totals ?? { totalSessions: 0, activeNow: 0, totalSeconds: 0, uniqueFreelancers: 0 };
  const summary = data?.summary ?? [];
  const sessions = data?.sessions ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: 'Last 7 Days' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => onPeriodChange(opt.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  period === opt.id ? 'bg-[#0a192f] text-white shadow-xs' : 'text-slate-600 hover:text-[#0a192f]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {showTeamFilter && onTeamFilterChange && (
            <select
              value={teamFilter}
              onChange={(e) => onTeamFilterChange(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="">All Teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <span className="text-[11px] text-slate-500">{scopeLabel} • Updates automatically</span>
        </div>

        <button
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Online Now"
          value={String(totals.activeNow)}
          subtitle="Active freelancer sessions"
          icon={LogIn}
          accent="emerald"
        />
        <KpiCard
          label="Sessions Logged"
          value={String(totals.totalSessions)}
          subtitle={period === 'today' ? 'Login sessions today' : period === '7d' ? 'Last 7 days' : 'All recorded'}
          icon={LogOut}
          accent="blue"
        />
        <KpiCard
          label="Total Hours Worked"
          value={formatHours(totals.totalSeconds)}
          subtitle="Combined active & completed time"
          icon={Clock}
          accent="navy"
        />
        <KpiCard
          label="Freelancers Tracked"
          value={String(totals.uniqueFreelancers)}
          subtitle="Distinct recruiters with logins"
          icon={Users}
          accent="violet"
        />
      </div>

      {/* Freelancer Summary */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <Users className="h-4 w-4 text-blue-600" />
          <h3 className="font-display text-sm font-bold text-[#0a192f]">Freelancer Hours Summary</h3>
          <span className="text-[11px] text-slate-500">Total login-to-logout hours per freelancer</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-100 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              <tr>
                <th className="px-4 py-2.5">Freelancer</th>
                <th className="px-4 py-2.5">Team</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">First Login</th>
                <th className="px-4 py-2.5">Last Logout</th>
                <th className="px-4 py-2.5">Sessions</th>
                <th className="px-4 py-2.5 text-right">Total Worked</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summary.map((row) => (
                <tr key={row.recruiter_id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-[#0a192f]">{row.recruiter_name}</p>
                    <p className="text-[10px] text-slate-400">{row.recruiter_email}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{row.team_name}</td>
                  <td className="px-4 py-3">
                    {row.is_online ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Online
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                        Offline
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-700">{formatTime(row.first_login_at)}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-700">
                    {row.is_online ? <span className="text-emerald-700 font-medium">Still active</span> : formatTime(row.last_logout_at)}
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-700">{row.sessions_count}</td>
                  <td className="px-4 py-3 text-right font-bold text-[#0a192f]">{formatHours(row.total_seconds)}</td>
                </tr>
              ))}
              {summary.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No freelancer login sessions recorded for this period yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detailed Login / Logout Log */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <Clock className="h-4 w-4 text-violet-600" />
          <h3 className="font-display text-sm font-bold text-[#0a192f]">Login & Logout Activity Log</h3>
          <span className="text-[11px] text-slate-500">IST timestamps • Live duration for active sessions</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-100 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              <tr>
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Freelancer</th>
                <th className="px-4 py-2.5">Team</th>
                <th className="px-4 py-2.5">Login Time</th>
                <th className="px-4 py-2.5">Logout Time</th>
                <th className="px-4 py-2.5">Hours Worked</th>
                <th className="px-4 py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{s.work_date}</td>
                  <td className="px-4 py-2.5 font-semibold text-[#0a192f]">{s.recruiter_name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{s.team_name}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap font-medium text-emerald-700">{formatTime(s.login_at)}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-slate-700">
                    {s.status === 'active' ? <span className="text-slate-400">—</span> : formatTime(s.logout_at)}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap font-bold text-[#0a192f]">{formatHours(s.duration_seconds)}</td>
                  <td className="px-4 py-2.5 text-right">{formatReasonBadge(s.status, s.logout_reason)}</td>
                </tr>
              ))}
              {sessions.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No login/logout records found for this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
