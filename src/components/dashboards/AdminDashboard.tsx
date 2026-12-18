import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Briefcase,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Gift,
  LayoutDashboard,
  Megaphone,
  PhoneCall,
  Plus,
  Search,
  Shield,
  Target,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  CalendarClock,
  Edit3,
  Power,
  Settings,
  Wallet,
  Lock,
  History,
  MonitorSmartphone,
  KeyRound,
  Eye,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Area,
  AreaChart,
} from 'recharts';
import { portalApi, type AnalyticsResponse } from '../../services/dataProvider';
import type {
  Announcement,
  AuditLog,
  CandidateLead,
  ClientCompany,
  JobOpening,
  PortalNotification,
  PortalSettings,
  RecruiterEarning,
  RecruitmentTarget,
  SecurityOverview,
  Team,
  UserProfile,
  UserRole,
} from '../../types/portal';
import { CLASSIFICATION_LABELS } from '../../types/portal';
import { DashboardShell, type NavItem } from '../layout/DashboardShell';
import { KpiCard } from '../common/KpiCard';
import { StatusBadge } from '../common/StatusBadge';
import { LeadDetailDrawer } from '../common/LeadDetailDrawer';
import { exportAdminRecruitmentExcel } from '../../utils/excelUtils';
import { formatRelativeTime } from '../../utils/statusStyles';

const COMMON_LANGUAGES = ['English', 'Hindi', 'Marathi', 'Gujarati', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Punjabi'];

const SUSPICIOUS_EVENT_TYPES = new Set([
  'unauthorized_reveal_attempt',
  'security_rate_limited',
  'export_denied',
  'login_failed',
  'client_copy_attempt',
  'client_cut_attempt',
  'client_print_attempt',
  'client_context_menu',
  'client_drag_attempt',
  'client_text_select_attempt',
  'client_devtools_suspected',
]);

function securityEventLabel(type: string): string {
  return type.replace(/^client_/, '').replace(/_/g, ' ');
}

export function AdminDashboard() {
  const [activeTab, setActiveTab] = useState('overview');
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'all'>('monthly');
  const [teamFilter, setTeamFilter] = useState('all');

  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [clients, setClients] = useState<ClientCompany[]>([]);
  const [jobs, setJobs] = useState<JobOpening[]>([]);
  const [leads, setLeads] = useState<CandidateLead[]>([]);
  const [targets, setTargets] = useState<RecruitmentTarget[]>([]);
  const [earnings, setEarnings] = useState<{
    items: RecruiterEarning[];
    summary: { pendingVestingTotal: number; pendingTotal: number; eligibleTotal: number; approvedTotal: number; paidTotal: number };
  }>({ items: [], summary: { pendingVestingTotal: 0, pendingTotal: 0, eligibleTotal: 0, approvedTotal: 0, paidTotal: 0 } });
  const [settings, setSettings] = useState<PortalSettings | null>(null);
  const [settingsForm, setSettingsForm] = useState({
    batch_size: '5',
    daily_lead_limit: '10',
    retention_days: '60',
    pending_pool_days: '2',
    incentives_enabled: 'true',
    regular_incentive: '500',
    shared_pool_incentive: '700',
    self_referral_incentive: '1000',
    cross_team_referral_total: '1000',
    cross_team_origin_percent: '30',
    cross_team_converting_percent: '70',
  });
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [annForm, setAnnForm] = useState({
    title: '',
    message: '',
    audience: 'all' as 'all' | 'team_lead' | 'recruiter' | 'team',
    team_id: '',
  });
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [security, setSecurity] = useState<SecurityOverview | null>(null);
  const [secFilter, setSecFilter] = useState<'all' | 'suspicious'>('suspicious');

  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  // User & Team Modal State
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [teamModalOpen, setTeamModalOpen] = useState(false);
  const [teamForm, setTeamForm] = useState({
    name: '',
    region: 'Pan India',
    description: '',
    client_id: '',
    job_opening_id: '',
    daily_recruiter_quota: 10,
    carryover_days: 2,
    daily_target: 100,
  });
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [userForm, setUserForm] = useState({
    full_name: '',
    email: '',
    password: '',
    phone: '',
    role: 'recruiter' as UserRole,
    team_id: '',
    languages: ['English', 'Hindi'] as string[],
    daily_target: 10,
    notice_period_days: 30,
  });

  // Client Form (roles/JDs are published by Team Leads)
  const [clientForm, setClientForm] = useState({
    name: '',
    industry: '',
    contact_person: '',
    contact_email: '',
    contact_phone: '',
    city: '',
  });

  // Target Form
  const [targetForm, setTargetForm] = useState({
    scope: 'team' as 'global' | 'team' | 'recruiter',
    team_id: '',
    recruiter_id: '',
    period: 'daily' as 'daily' | 'weekly' | 'monthly',
    calls_target: 100,
    conversions_target: 15,
    joined_target: 5,
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const loadAll = useCallback(async () => {
    const [an, tm, us, cl, jb, ld, tg, er, au, nt, st, sec, ann] = await Promise.all([
      portalApi.getAnalytics(period, teamFilter),
      portalApi.getTeams(),
      portalApi.getUsers(),
      portalApi.getClients(),
      portalApi.getJobs(),
      portalApi.getLeads({ teamId: teamFilter }),
      portalApi.getTargets(),
      portalApi.getEarnings(),
      portalApi.getAuditLogs(),
      portalApi.getNotifications(),
      portalApi.getSettings(),
      portalApi.getSecurityOverview().catch(() => null),
      portalApi.getAnnouncements().catch(() => [] as Announcement[]),
    ]);
    setAnalytics(an);
    setTeams(tm);
    setUsers(us);
    setClients(cl);
    setJobs(jb);
    setLeads(ld);
    setTargets(tg);
    setEarnings(er);
    setAuditLogs(au);
    setNotifications(nt);
    setSettings(st);
    setSecurity(sec);
    setAnnouncements(ann);
    setSettingsForm({
      batch_size: String(st.batch_size ?? 5),
      daily_lead_limit: String(st.daily_lead_limit ?? 10),
      retention_days: String(st.retention_days ?? 60),
      pending_pool_days: String(st.pending_pool_days ?? 2),
      incentives_enabled: String(st.incentives_enabled ?? 'true'),
      regular_incentive: String(st.regular_incentive ?? 500),
      shared_pool_incentive: String(st.shared_pool_incentive ?? 700),
      self_referral_incentive: String(st.self_referral_incentive ?? 1000),
      cross_team_referral_total: String(st.cross_team_referral_total ?? 1000),
      cross_team_origin_percent: String(st.cross_team_origin_percent ?? 30),
      cross_team_converting_percent: String(st.cross_team_converting_percent ?? 70),
    });
  }, [period, teamFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Close any open modal/drawer when switching tabs
  useEffect(() => {
    setUserModalOpen(false);
    setTeamModalOpen(false);
    setSelectedLeadId(null);
  }, [activeTab]);

  const referralLeads = leads.filter(
    (l) => l.slot === 'slot3_referral' || l.lead_kind === 'self_referral' || Boolean(l.referred_by)
  );
  const referralEarnings = new Map(
    earnings.items.filter((e) => e.incentive_type === 'self_referral').map((e) => [e.lead_id, e])
  );

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Executive Overview', icon: LayoutDashboard },
    { id: 'users', label: 'Users & Teams', icon: Users, badge: users.length },
    { id: 'clients', label: 'Clients & Openings', icon: Building2, badge: jobs.filter((j) => j.status === 'open').length },
    { id: 'referrals', label: 'Referrals', icon: Gift, badge: referralLeads.length },
    { id: 'announcements', label: 'Announcements', icon: Megaphone, badge: announcements.filter((a) => a.is_active).length },
    { id: 'earnings', label: 'Wallets & 60d Incentives', icon: Wallet, badge: earnings.items.length },
    { id: 'settings', label: 'Portal & Incentive Rules', icon: Settings },
    { id: 'targets', label: 'Targets & Quotas', icon: Target },
    { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
    { id: 'audit', label: 'Audit & Activity Log', icon: Shield },
    { id: 'security', label: 'Security & Compliance', icon: Lock, badge: security?.events.filter((e) => SUSPICIOUS_EVENT_TYPES.has(e.event_type)).length },
  ];

  const openCreateUser = () => {
    setEditingUser(null);
    setUserForm({
      full_name: '',
      email: '',
      password: '',
      phone: '',
      role: 'recruiter',
      team_id: teams[0]?.id || '',
      languages: ['English', 'Hindi'],
      daily_target: 10,
      notice_period_days: 30,
    });
    setUserModalOpen(true);
  };

  const openEditUser = (u: UserProfile) => {
    setEditingUser(u);
    setUserForm({
      full_name: u.full_name,
      email: u.email,
      password: '',
      phone: u.phone,
      role: u.role,
      team_id: u.team_id || '',
      languages: u.languages,
      daily_target: u.daily_target,
      notice_period_days: u.notice_period_days || 30,
    });
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingUser) {
      await portalApi.updateUser(editingUser.id, {
        full_name: userForm.full_name,
        phone: userForm.phone,
        role: userForm.role,
        team_id: userForm.team_id || null,
        languages: userForm.languages,
        daily_target: Number(userForm.daily_target),
        notice_period_days: Number(userForm.notice_period_days),
        ...(userForm.password ? { new_password: userForm.password } : {}),
      });
      showToast(`Updated account for ${userForm.full_name}`);
    } else {
      await portalApi.createUser({
        ...userForm,
        team_id: userForm.team_id || null,
        daily_target: Number(userForm.daily_target),
        notice_period_days: Number(userForm.notice_period_days),
      });
      showToast(`Created account for ${userForm.full_name}`);
    }
    setUserModalOpen(false);
    await loadAll();
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    await portalApi.createTeam({
      name: teamForm.name,
      region: teamForm.region,
      description: teamForm.description,
      client_id: teamForm.client_id || null,
      job_opening_id: teamForm.job_opening_id || null,
      daily_recruiter_quota: Number(teamForm.daily_recruiter_quota),
      carryover_days: Number(teamForm.carryover_days),
      daily_target: Number(teamForm.daily_target),
    });
    setTeamForm({
      name: '',
      region: 'Pan India',
      description: '',
      client_id: '',
      job_opening_id: '',
      daily_recruiter_quota: 10,
      carryover_days: 2,
      daily_target: 100,
    });
    setTeamModalOpen(false);
    showToast(`Team "${teamForm.name}" created.`);
    await loadAll();
  };

  const handleToggleUserActive = async (u: UserProfile) => {
    await portalApi.updateUser(u.id, { is_active: !u.is_active });
    showToast(`${u.full_name} ${u.is_active ? 'deactivated' : 'activated'}`);
    await loadAll();
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    await portalApi.createClient(clientForm);
    setClientForm({ name: '', industry: '', contact_person: '', contact_email: '', contact_phone: '', city: '' });
    showToast('Client company added.');
    await loadAll();
  };

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    await portalApi.saveTarget({
      scope: targetForm.scope,
      team_id: targetForm.scope === 'global' ? null : targetForm.team_id || teams[0]?.id || null,
      recruiter_id: targetForm.scope === 'recruiter' ? targetForm.recruiter_id || null : null,
      period: targetForm.period,
      calls_target: Number(targetForm.calls_target),
      conversions_target: Number(targetForm.conversions_target),
      joined_target: Number(targetForm.joined_target),
    });
    showToast('Recruitment target updated.');
    await loadAll();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await portalApi.updateSettings({
      batch_size: settingsForm.batch_size,
      daily_lead_limit: settingsForm.daily_lead_limit,
      retention_days: settingsForm.retention_days,
      pending_pool_days: settingsForm.pending_pool_days,
      incentives_enabled: settingsForm.incentives_enabled,
      regular_incentive: settingsForm.regular_incentive,
      shared_pool_incentive: settingsForm.shared_pool_incentive,
      self_referral_incentive: settingsForm.self_referral_incentive,
      cross_team_referral_total: settingsForm.cross_team_referral_total,
      cross_team_origin_percent: settingsForm.cross_team_origin_percent,
      cross_team_converting_percent: settingsForm.cross_team_converting_percent,
    });
    showToast('Portal settings and incentive rules updated.');
    await loadAll();
  };

  const handleReferralDecision = async (leadId: string, decision: 'approve' | 'reject') => {
    try {
      await portalApi.decideReferral(leadId, decision);
      showToast(
        decision === 'approve'
          ? 'Referral approved — incentive is now eligible on conversion.'
          : 'Referral rejected.'
      );
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await portalApi.createAnnouncement({
        title: annForm.title,
        message: annForm.message,
        audience: annForm.audience,
        team_id: annForm.audience === 'team' ? annForm.team_id || null : null,
      });
      setAnnForm({ title: '', message: '', audience: 'all', team_id: '' });
      showToast('Announcement posted. It will appear as a pop-up for the selected audience.');
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleToggleAnnouncement = async (id: string, isActive: boolean) => {
    try {
      await portalApi.setAnnouncementActive(id, isActive);
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleDeleteAnnouncement = async (id: string) => {
    try {
      await portalApi.deleteAnnouncement(id);
      showToast('Announcement deleted.');
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleExportExcel = async () => {
    if (!analytics) return;
    const exportLeads = await portalApi.getAdminExportLeads();
    exportAdminRecruitmentExcel({
      periodLabel: period.toUpperCase(),
      metrics: analytics.metrics,
      teams: analytics.teamPerformance,
      recruiters: analytics.recruiterPerformance,
      leads: exportLeads,
    });
    showToast('Recruitment report exported to Excel (.xlsx)');
    await loadAll();
  };

  const toggleLang = (lang: string, current: string[], setter: (langs: string[]) => void) => {
    if (current.includes(lang)) {
      setter(current.filter((l) => l !== lang));
    } else {
      setter([...current, lang]);
    }
  };

  const metrics = analytics?.metrics;
  const filteredUsers = users.filter(
    (u) =>
      u.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.role.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const filteredAudit = auditLogs.filter(
    (a) =>
      a.actor_name.toLowerCase().includes(auditSearch.toLowerCase()) ||
      a.action.toLowerCase().includes(auditSearch.toLowerCase()) ||
      a.entity_type.toLowerCase().includes(auditSearch.toLowerCase())
  );

  return (
    <DashboardShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      title="Admin Governance Console"
      subtitle="Organization-wide recruiter oversight, targets, client openings & audit controls"
      notifications={notifications}
      onRefreshNotifications={loadAll}
    >
      {toast && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800 shadow-xs">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Filter Bar for Overview & Reports */}
      {(activeTab === 'overview' || activeTab === 'reports') && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            {(['daily', 'weekly', 'monthly', 'all'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                  period === p ? 'bg-[#0a192f] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {p === 'all' ? 'All Time' : p}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none"
            >
              <option value="all">All Teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Download className="h-3.5 w-3.5" />
              Export Excel
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && metrics && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6">
            <KpiCard label="Total Leads" value={metrics.totalLeads} subtitle={`${metrics.unassignedLeads} unassigned`} icon={Users} accent="navy" />
            <KpiCard
              label="Assigned Leads"
              value={metrics.assignedLeads}
              subtitle={`${metrics.totalLeads ? Math.round((metrics.assignedLeads / metrics.totalLeads) * 100) : 0}% allocated`}
              icon={UserCheck}
              accent="blue"
              progress={metrics.totalLeads ? (metrics.assignedLeads / metrics.totalLeads) * 100 : 0}
            />
            <KpiCard label="Pending Calls" value={metrics.pendingCalls} subtitle="New, Follow-up, Retry" icon={PhoneCall} accent="amber" />
            <KpiCard label="Interviews" value={metrics.interviews} subtitle="Scheduled rounds" icon={CalendarClock} accent="violet" />
            <KpiCard
              label="Conversions"
              value={metrics.conversions}
              subtitle={`${metrics.conversionRate}% conversion rate`}
              icon={TrendingUp}
              accent="cyan"
              progress={metrics.conversionRate}
            />
            <KpiCard label="Joined Candidates" value={metrics.joined} subtitle="Confirmed hires" icon={CheckCircle2} accent="emerald" />
          </div>

          {/* Interactive Charts Row */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#0a192f]">Activity & Conversion Trend</h3>
                  <p className="text-xs text-slate-500">Status updates, interviews & conversions over time</p>
                </div>
                <Activity className="h-4 w-4 text-blue-600" />
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.trendSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Area type="monotone" dataKey="calls" name="Calls/Updates" stroke="#1e3a8a" fill="#dbeafe" strokeWidth={2} />
                    <Area type="monotone" dataKey="interviews" name="Interviews" stroke="#7c3aed" fill="#ede9fe" strokeWidth={2} />
                    <Area type="monotone" dataKey="conversions" name="Conversions" stroke="#059669" fill="#d1fae5" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#0a192f]">Team Performance Comparison</h3>
                  <p className="text-xs text-slate-500">Total leads vs interviews vs joined candidates</p>
                </div>
                <Users className="h-4 w-4 text-[#0a192f]" />
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.teamPerformance}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="teamName" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="totalLeads" name="Total Leads" fill="#0a192f" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="interviews" name="Interviews" fill="#2563eb" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="conversions" name="Conversions" fill="#0d9488" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="joined" name="Joined" fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Leaderboards */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5">
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Team Performance Summary</h3>
              <div className="mt-4 space-y-3">
                {analytics.teamPerformance.map((t) => (
                  <div key={t.teamId} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-bold text-[#0a192f]">{t.teamName}</p>
                        <p className="text-[11px] text-slate-500">
                          Lead: {t.leadName} • {t.recruiterCount} recruiters
                        </p>
                      </div>
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                        {t.conversionRate}% conv
                      </span>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-600">
                      <span>Leads: {t.totalLeads}</span>
                      <span>Pending: {t.pendingCalls}</span>
                      <span>Joined: {t.joined}</span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-blue-600"
                        style={{ width: `${Math.min(100, (t.assignedLeads / Math.max(1, t.dailyTarget)) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-7">
              <h3 className="font-display text-sm font-bold text-[#0a192f]">HR Recruiter Leaderboard</h3>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                      <th className="pb-2.5">Recruiter</th>
                      <th className="pb-2.5">Team</th>
                      <th className="pb-2.5 text-right">Leads</th>
                      <th className="pb-2.5 text-right">Pending</th>
                      <th className="pb-2.5 text-right">Conv.</th>
                      <th className="pb-2.5 text-right">Joined</th>
                      <th className="pb-2.5 text-right">Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analytics.recruiterPerformance.map((r, idx) => (
                      <tr key={r.recruiterId} className="hover:bg-slate-50">
                        <td className="py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0a192f]/10 text-[10px] font-bold text-[#0a192f]">
                              {idx + 1}
                            </span>
                            <div>
                              <p className="font-semibold text-[#0a192f]">{r.fullName}</p>
                              <p className="text-[10px] text-slate-400">{r.languages.join(', ')}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 text-slate-600">{r.teamName}</td>
                        <td className="py-2.5 text-right font-semibold">{r.assignedCount}</td>
                        <td className="py-2.5 text-right text-amber-700">{r.pendingCalls}</td>
                        <td className="py-2.5 text-right font-semibold text-blue-700">{r.conversions}</td>
                        <td className="py-2.5 text-right font-bold text-emerald-700">{r.joined}</td>
                        <td className="py-2.5 text-right">
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                            {r.conversionRate}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: USERS & TEAMS */}
      {activeTab === 'users' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search users by name, email or role..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setTeamModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#0a192f] hover:bg-slate-50"
              >
                <Plus className="h-4 w-4" />
                Create Team ({teams.length})
              </button>
              <button
                onClick={openCreateUser}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#112240]"
              >
                <UserPlus className="h-4 w-4" />
                Create User Account
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Team</th>
                    <th className="px-4 py-3">Languages</th>
                    <th className="px-4 py-3">Daily Target</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#0a192f]">{u.full_name}</p>
                        <p className="text-[11px] text-slate-500">{u.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded-md bg-[#0a192f]/8 px-2 py-0.5 text-[11px] font-semibold text-[#0a192f] capitalize">
                          {u.role.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{u.team_name || 'Global / All'}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {u.languages.map((l) => (
                            <span key={l} className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                              {l}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold">{u.daily_target} calls</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            u.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${u.is_active ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                          {u.is_active ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => openEditUser(u)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Edit3 className="h-3 w-3" />
                            Edit
                          </button>
                          <button
                            onClick={() => handleToggleUserActive(u)}
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold ${
                              u.is_active
                                ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                                : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            <Power className="h-3 w-3" />
                            {u.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CLIENTS & JOB OPENINGS */}
      {activeTab === 'clients' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="space-y-6 xl:col-span-5">
            <form onSubmit={handleCreateClient} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#0a192f]">
                <Building2 className="h-4 w-4 text-blue-600" />
                Add Client Company
              </h3>
              <input
                required
                placeholder="Company Name"
                value={clientForm.name}
                onChange={(e) => setClientForm({ ...clientForm, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="Industry (e.g. FinTech)"
                  value={clientForm.industry}
                  onChange={(e) => setClientForm({ ...clientForm, industry: e.target.value })}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  placeholder="City"
                  value={clientForm.city}
                  onChange={(e) => setClientForm({ ...clientForm, city: e.target.value })}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="Contact Person"
                  value={clientForm.contact_person}
                  onChange={(e) => setClientForm({ ...clientForm, contact_person: e.target.value })}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  placeholder="Contact Email"
                  value={clientForm.contact_email}
                  onChange={(e) => setClientForm({ ...clientForm, contact_email: e.target.value })}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" />
                Add Client
              </button>
            </form>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#0a192f]">
                <Briefcase className="h-4 w-4 text-blue-600" />
                Role Postings (Team Lead Managed)
              </h3>
              <p className="text-xs leading-relaxed text-slate-600">
                Each Team Lead publishes roles and job descriptions for their own client (e.g., Apala → Paytm).
                Freelancers only see and pitch roles from their assigned client team. You have read-only visibility here.
              </p>
              <div className="rounded-lg bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900">
                {jobs.filter((j) => j.status === 'open').length} open roles across {clients.length} clients.
              </div>
            </div>
          </div>

          <div className="space-y-4 xl:col-span-7">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Active Job Openings ({jobs.length})</h3>
              <div className="space-y-3">
                {jobs.map((j) => (
                  <div key={j.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                    <div>
                      <p className="text-xs font-bold text-[#0a192f]">{j.title}</p>
                      <p className="text-[11px] text-slate-500">
                        {j.client_name} • {j.city} • {j.salary_range} • {j.positions_filled}/{j.positions_total} filled
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {j.required_languages.map((l) => (
                          <span key={l} className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                            {l}
                          </span>
                        ))}
                      </div>
                      {j.description && <p className="mt-1.5 line-clamp-2 text-[11px] text-slate-500">{j.description}</p>}
                    </div>
                    <select
                      value={j.status}
                      onChange={async (e) => {
                        await portalApi.updateJob(j.id, { status: e.target.value as JobOpening['status'] });
                        loadAll();
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold"
                    >
                      <option value="open">Open</option>
                      <option value="paused">Paused</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Client Directory ({clients.length})</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {clients.map((c) => (
                  <div key={c.id} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs">
                    <p className="font-bold text-[#0a192f]">{c.name}</p>
                    <p className="text-slate-500">{c.industry} • {c.city}</p>
                    <p className="mt-1 text-[11px] text-slate-600">{c.contact_person} ({c.contact_email})</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: TARGETS */}
      {activeTab === 'targets' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <form onSubmit={handleSaveTarget} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4 xl:col-span-5">
            <h3 className="font-display text-sm font-bold text-[#0a192f]">Configure Recruitment Target</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Scope</label>
                <select
                  value={targetForm.scope}
                  onChange={(e) => setTargetForm({ ...targetForm, scope: e.target.value as 'global' | 'team' | 'recruiter' })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="global">Organization Global</option>
                  <option value="team">Team</option>
                  <option value="recruiter">Individual Recruiter</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Period</label>
                <select
                  value={targetForm.period}
                  onChange={(e) => setTargetForm({ ...targetForm, period: e.target.value as 'daily' | 'weekly' | 'monthly' })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
            </div>

            {targetForm.scope !== 'global' && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Team</label>
                <select
                  value={targetForm.team_id || teams[0]?.id || ''}
                  onChange={(e) => setTargetForm({ ...targetForm, team_id: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {targetForm.scope === 'recruiter' && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Recruiter</label>
                <select
                  value={targetForm.recruiter_id}
                  onChange={(e) => setTargetForm({ ...targetForm, recruiter_id: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">— Select Recruiter —</option>
                  {users
                    .filter((u) => u.role === 'recruiter')
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.full_name} ({r.team_name})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Calls Target</label>
                <input
                  type="number"
                  min={1}
                  value={targetForm.calls_target}
                  onChange={(e) => setTargetForm({ ...targetForm, calls_target: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Conversions</label>
                <input
                  type="number"
                  min={1}
                  value={targetForm.conversions_target}
                  onChange={(e) => setTargetForm({ ...targetForm, conversions_target: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Joined</label>
                <input
                  type="number"
                  min={0}
                  value={targetForm.joined_target}
                  onChange={(e) => setTargetForm({ ...targetForm, joined_target: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <button type="submit" className="w-full rounded-lg bg-[#0a192f] py-2 text-xs font-semibold text-white hover:bg-[#112240]">
              Save Recruitment Target
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-7">
            <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Configured Targets</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase">
                  <tr>
                    <th className="pb-2">Scope</th>
                    <th className="pb-2">Target Entity</th>
                    <th className="pb-2">Period</th>
                    <th className="pb-2 text-right">Calls</th>
                    <th className="pb-2 text-right">Conversions</th>
                    <th className="pb-2 text-right">Joined</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {targets.map((tg) => (
                    <tr key={tg.id}>
                      <td className="py-2.5 capitalize font-semibold text-[#0a192f]">{tg.scope}</td>
                      <td className="py-2.5 text-slate-600">{tg.recruiter_name || tg.team_name || 'All Teams'}</td>
                      <td className="py-2.5 capitalize">{tg.period}</td>
                      <td className="py-2.5 text-right font-semibold">{tg.calls_target}</td>
                      <td className="py-2.5 text-right font-semibold text-blue-700">{tg.conversions_target}</td>
                      <td className="py-2.5 text-right font-bold text-emerald-700">{tg.joined_target}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4c: PORTAL & INCENTIVE SETTINGS */}
      {activeTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-6">
            <h3 className="font-display text-sm font-bold text-[#0a192f]">Lead Allocation Rules</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Batch Size</label>
                <input type="number" min={1} max={25} value={settingsForm.batch_size} onChange={(e) => setSettingsForm({ ...settingsForm, batch_size: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Daily Lead Limit</label>
                <input type="number" min={1} max={100} value={settingsForm.daily_lead_limit} onChange={(e) => setSettingsForm({ ...settingsForm, daily_lead_limit: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Retention Days</label>
                <input type="number" min={1} max={365} value={settingsForm.retention_days} onChange={(e) => setSettingsForm({ ...settingsForm, retention_days: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Pending → Pool Days</label>
                <input type="number" min={0} max={30} value={settingsForm.pending_pool_days} onChange={(e) => setSettingsForm({ ...settingsForm, pending_pool_days: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
            </div>
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={settingsForm.incentives_enabled === 'true'} onChange={(e) => setSettingsForm({ ...settingsForm, incentives_enabled: e.target.checked ? 'true' : 'false' })} />
              Incentive eligibility enabled
            </label>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-6">
            <h3 className="font-display text-sm font-bold text-[#0a192f]">Incentive Amounts (₹)</h3>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Regular Lead</label><input type="number" min={0} value={settingsForm.regular_incentive} onChange={(e) => setSettingsForm({ ...settingsForm, regular_incentive: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Shared Pool</label><input type="number" min={0} value={settingsForm.shared_pool_incentive} onChange={(e) => setSettingsForm({ ...settingsForm, shared_pool_incentive: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Self Referral</label><input type="number" min={0} value={settingsForm.self_referral_incentive} onChange={(e) => setSettingsForm({ ...settingsForm, self_referral_incentive: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Cross-Team Total</label><input type="number" min={0} value={settingsForm.cross_team_referral_total} onChange={(e) => setSettingsForm({ ...settingsForm, cross_team_referral_total: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Origin %</label><input type="number" min={0} max={100} value={settingsForm.cross_team_origin_percent} onChange={(e) => setSettingsForm({ ...settingsForm, cross_team_origin_percent: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Converting %</label><input type="number" min={0} max={100} value={settingsForm.cross_team_converting_percent} onChange={(e) => setSettingsForm({ ...settingsForm, cross_team_converting_percent: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
            </div>
            <p className="rounded-lg bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900">
              Cross-team split must total 100%. Current saved settings: batch {settings?.batch_size ?? '—'}, retention {settings?.retention_days ?? '—'} days, incentives {settings?.incentives_enabled ?? '—'}.
            </p>
          </div>

          <div className="xl:col-span-12">
            <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#112240]">
              <CheckCircle2 className="h-4 w-4" /> Save Portal Settings
            </button>
          </div>
        </form>
      )}

      {/* TAB 4b: PAYOUTS & 60-DAY INCENTIVES */}
      {activeTab === 'earnings' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <KpiCard
              label="Pending Wallet"
              value={`₹${(earnings.summary.pendingTotal || earnings.summary.pendingVestingTotal).toLocaleString('en-IN')}`}
              subtitle="Awaiting retention period"
              icon={CalendarClock}
              accent="amber"
            />
            <KpiCard
              label="Eligible"
              value={`₹${earnings.summary.eligibleTotal.toLocaleString('en-IN')}`}
              subtitle="Retention completed"
              icon={CheckCircle2}
              accent="blue"
            />
            <KpiCard
              label="Approved"
              value={`₹${earnings.summary.approvedTotal.toLocaleString('en-IN')}`}
              subtitle="Ready for payment"
              icon={UserCheck}
              accent="violet"
            />
            <KpiCard
              label="Paid"
              value={`₹${earnings.summary.paidTotal.toLocaleString('en-IN')}`}
              subtitle="Disbursed incentives"
              icon={Wallet}
              accent="emerald"
            />
            <KpiCard
              label="Retention Rule"
              value={`${settings?.retention_days ?? '60'}d`}
              subtitle={settings?.incentives_enabled === 'false' ? 'Incentives paused' : 'Admin configurable'}
              icon={Shield}
              accent="navy"
            />
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3">Recruiter</th>
                    <th className="px-4 py-3">Candidate & Client</th>
                    <th className="px-4 py-3">Incentive Type</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">60-Day Tenure</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {earnings.items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-[#0a192f]">{item.recruiter_name}</td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#0a192f]">{item.lead_name}</p>
                        <p className="text-[11px] text-slate-500">
                          {item.client_name} • {item.job_title}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-violet-50 px-2 py-0.5 font-bold text-violet-700">
                          {item.incentive_type.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-display font-bold text-[#0a192f]">₹{item.amount}</td>
                      <td className="px-4 py-3">
                        <div className="w-36">
                          <div className="flex justify-between text-[10px] text-slate-500">
                            <span>{item.candidate_days_worked ?? 0}d</span>
                            <span>{item.vesting_days_required}d</span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className={`h-full rounded-full ${item.candidate_tenure_completed ? 'bg-emerald-600' : 'bg-amber-500'}`}
                              style={{ width: `${Math.min(100, Math.round(((item.candidate_days_worked ?? 0) / Math.max(1, item.vesting_days_required)) * 100))}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${
                            item.status === 'paid'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.status === 'approved'
                                ? 'bg-violet-100 text-violet-800'
                                : item.status === 'eligible'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {item.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {item.status === 'pending' && (
                            <button
                              onClick={async () => {
                                await portalApi.verifyEarning(item.id, {
                                  candidate_tenure_completed: true,
                                  status: 'eligible',
                                });
                                showToast('60-day retention verified. Incentive is now eligible.');
                                loadAll();
                              }}
                              className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                            >
                              Verify 60d
                            </button>
                          )}
                          {item.status === 'eligible' && (
                            <button
                              onClick={async () => {
                                await portalApi.verifyEarning(item.id, { status: 'approved' });
                                showToast(`₹${item.amount} incentive approved for payment.`);
                                loadAll();
                              }}
                              className="rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100"
                            >
                              Approve
                            </button>
                          )}
                          {item.status === 'approved' && (
                            <button
                              onClick={async () => {
                                await portalApi.verifyEarning(item.id, { status: 'paid' });
                                showToast(`Marked ₹${item.amount} incentive as Paid.`);
                                loadAll();
                              }}
                              className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              Mark Paid
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {earnings.items.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500">
                        No conversion payout records yet. Records appear automatically when candidates are Selected/Joined.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: REPORTS & EXCEL EXPORT */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#0a192f]">
                  Master Candidate Pipeline ({leads.length} records)
                </h3>
                <p className="text-xs text-slate-500">Click any candidate to inspect full status trail & call remarks</p>
              </div>
              <button
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#112240]"
              >
                <Download className="h-3.5 w-3.5" />
                Download Multi-Sheet Excel (.xlsx)
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-2.5">Candidate</th>
                    <th className="px-3 py-2.5">City / Language</th>
                    <th className="px-3 py-2.5">Team</th>
                    <th className="px-3 py-2.5">Assigned Recruiter</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leads.slice(0, 60).map((l) => (
                    <tr key={l.id} onClick={() => setSelectedLeadId(l.id)} className="cursor-pointer hover:bg-blue-50/40">
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-[#0a192f]">{l.full_name}</p>
                        <p className="text-[11px] text-slate-500">{l.phone}</p>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {l.city} • <span className="font-semibold">{l.preferred_language}</span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{l.team_name || 'Unassigned'}</td>
                      <td className="px-3 py-2.5 font-medium text-slate-700">{l.assigned_to_name || 'Unassigned'}</td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={l.status} />
                      </td>
                      <td className="px-3 py-2.5 text-slate-500">{formatRelativeTime(l.updated_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB: REFERRALS */}
      {activeTab === 'referrals' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0a192f]">Referral Pipeline</h3>
                <p className="mt-1 text-xs text-slate-500">
                  All candidates submitted via personal referrals, who referred them, and their incentive status.
                </p>
              </div>
              <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700">
                {referralLeads.length} referrals
              </span>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-3">Candidate</th>
                    <th className="px-3 py-3">Referred By</th>
                    <th className="px-3 py-3">Team / Client / Role</th>
                    <th className="px-3 py-3">Profile</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Approval</th>
                    <th className="px-3 py-3">Incentive</th>
                    <th className="px-3 py-3">Submitted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {referralLeads.map((l) => {
                    const earning = referralEarnings.get(l.id);
                    return (
                      <tr
                        key={l.id}
                        onClick={() => setSelectedLeadId(l.id)}
                        className="cursor-pointer hover:bg-blue-50/40"
                      >
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-[#0a192f]">{l.full_name}</p>
                          <p className="text-[11px] text-slate-500">
                            {l.phone} • {l.city}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-700">
                          {l.referred_by_name || l.assigned_to_name || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          <p>{l.team_name || '—'}</p>
                          <p className="text-[11px] text-slate-400">
                            {l.client_name || '—'}
                            {l.job_title ? ` • ${l.job_title}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          <p>{l.education || '—'}</p>
                          <p className="text-[11px] text-slate-400">
                            {[l.occupation, l.job_preference, l.preferred_language].filter(Boolean).join(' • ') || '—'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge status={l.status} />
                            <span className="text-[10px] font-semibold text-slate-500">
                              {CLASSIFICATION_LABELS[l.classification]}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                          <div className="flex flex-col items-start gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                (l.referral_status || 'pending') === 'approved'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : (l.referral_status || 'pending') === 'rejected'
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {(l.referral_status || 'pending') === 'approved'
                                ? 'Approved'
                                : (l.referral_status || 'pending') === 'rejected'
                                  ? 'Rejected'
                                  : 'Pending'}
                            </span>
                            {(l.referral_status || 'pending') === 'pending' && (
                              <div className="flex gap-1.5">
                                <button
                                  onClick={() => handleReferralDecision(l.id, 'approve')}
                                  className="rounded-md bg-emerald-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  Approve
                                </button>
                                <button
                                  onClick={() => handleReferralDecision(l.id, 'reject')}
                                  className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-rose-700 hover:bg-rose-50"
                                >
                                  Reject
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          {earning ? (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                earning.status === 'paid'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : earning.status === 'approved'
                                    ? 'bg-blue-50 text-blue-700'
                                    : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              ₹{earning.amount} • {String(earning.status).replace('_', ' ')}
                            </span>
                          ) : (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              On conversion
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-500">
                          {l.created_at ? formatRelativeTime(l.created_at) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                  {referralLeads.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500">
                        No referrals submitted yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB: ANNOUNCEMENTS */}
      {activeTab === 'announcements' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <form onSubmit={handlePostAnnouncement} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5">
            <div className="flex items-center gap-2">
              <Megaphone className="h-4 w-4 text-amber-600" />
              <div>
                <h3 className="font-display text-sm font-bold text-[#0a192f]">Post Announcement</h3>
                <p className="text-[11px] text-slate-500">Shows as a pop-up banner at the top of the selected audience's dashboard.</p>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Title *</label>
              <input
                required
                value={annForm.title}
                onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
                placeholder="e.g. Holiday schedule this week"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Message *</label>
              <textarea
                required
                rows={4}
                value={annForm.message}
                onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })}
                placeholder="Write the announcement shown to your audience..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Visible To</label>
                <select
                  value={annForm.audience}
                  onChange={(e) => setAnnForm({ ...annForm, audience: e.target.value as typeof annForm.audience })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="all">Everyone</option>
                  <option value="team_lead">Team Leads only</option>
                  <option value="recruiter">Recruiters only</option>
                  <option value="team">Specific Team</option>
                </select>
              </div>
              {annForm.audience === 'team' && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Team</label>
                  <select
                    required
                    value={annForm.team_id}
                    onChange={(e) => setAnnForm({ ...annForm, team_id: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="">— Select Team —</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#112240]"
            >
              <Megaphone className="h-4 w-4" /> Post Announcement
            </button>
          </form>

          <div className="space-y-3 xl:col-span-7">
            <h3 className="font-display text-sm font-bold text-[#0a192f]">
              All Announcements ({announcements.length})
            </h3>
            {announcements.map((a) => (
              <div
                key={a.id}
                className={`rounded-xl border p-4 text-xs shadow-xs ${
                  a.is_active ? 'border-amber-200 bg-amber-50/50' : 'border-slate-200 bg-slate-50 opacity-70'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-[#0a192f]">{a.title}</p>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200">
                        {a.audience === 'all'
                          ? 'Everyone'
                          : a.audience === 'team_lead'
                            ? 'Team Leads'
                            : a.audience === 'recruiter'
                              ? 'Recruiters'
                              : `Team: ${a.team_name || '—'}`}
                      </span>
                      {!a.is_active && (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">Inactive</span>
                      )}
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-600">{a.message}</p>
                    <p className="mt-1.5 text-[11px] text-slate-400">
                      Posted by {a.created_by_name}
                      {a.created_by_role ? ` (${a.created_by_role.replace('_', ' ')})` : ''} •{' '}
                      {formatRelativeTime(a.created_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button
                      onClick={() => handleToggleAnnouncement(a.id, !a.is_active)}
                      className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold ${
                        a.is_active
                          ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }`}
                    >
                      {a.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                    <button
                      onClick={() => handleDeleteAnnouncement(a.id)}
                      className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
            {announcements.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
                No announcements yet. Post one to broadcast a message to your teams.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: SECURITY & COMPLIANCE */}
      {activeTab === 'security' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Contact Reveals (200)" value={String(security?.revealHistory.length ?? 0)} subtitle="Logged freelancer PII reveals" icon={Eye} accent="navy" />
            <KpiCard label="Suspicious Events" value={String(security?.events.filter((e) => SUSPICIOUS_EVENT_TYPES.has(e.event_type)).length ?? 0)} subtitle="Rate limits, denied access, client flags" icon={Shield} accent="amber" />
            <KpiCard label="Active Sessions" value={String(security?.sessions.length ?? 0)} subtitle="Users active within token TTL (2h)" icon={MonitorSmartphone} accent="blue" />
            <KpiCard label="Freelancers" value={String(security?.freelancers.length ?? 0)} subtitle="Export permissions managed below" icon={Users} accent="violet" />
          </div>

          {/* Contact Reveal History */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
              <History className="h-4 w-4 text-blue-600" />
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Contact Reveal History</h3>
              <span className="text-[11px] text-slate-500">Every freelancer contact reveal is logged with ID, candidate, timestamp and IP</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase">
                  <tr><th className="px-4 py-2.5">Timestamp</th><th className="px-4 py-2.5">Freelancer</th><th className="px-4 py-2.5">Candidate</th><th className="px-4 py-2.5">Channel</th><th className="px-4 py-2.5">IP Address</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(security?.revealHistory || []).map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{new Date(e.created_at).toLocaleString('en-IN')}</td>
                      <td className="px-4 py-2.5 font-semibold text-[#0a192f]">{e.actor_name}<span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{e.actor_role.replace('_', ' ')}</span></td>
                      <td className="px-4 py-2.5 text-slate-700">{e.lead_name || '—'}</td>
                      <td className="px-4 py-2.5"><span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700">{String(e.detail?.channel || 'manual_reveal')}</span></td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">{e.ip || '—'}</td>
                    </tr>
                  ))}
                  {(security?.revealHistory || []).length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No contact reveals recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          {/* Security Events / Suspicious Activities */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-rose-600" />
                <h3 className="font-display text-sm font-bold text-[#0a192f]">Freelancer Security Logs & Suspicious Activities</h3>
              </div>
              <div className="flex gap-1.5">
                {(['suspicious', 'all'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setSecFilter(f)}
                    className={`rounded-lg px-3 py-1 text-[11px] font-semibold capitalize ${secFilter === f ? 'bg-[#0a192f] text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    {f === 'suspicious' ? 'Suspicious Only' : 'All Events'}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase">
                  <tr><th className="px-4 py-2.5">Timestamp</th><th className="px-4 py-2.5">Actor</th><th className="px-4 py-2.5">Event</th><th className="px-4 py-2.5">Candidate</th><th className="px-4 py-2.5">IP</th><th className="px-4 py-2.5">Details</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(security?.events || [])
                    .filter((e) => secFilter === 'all' || SUSPICIOUS_EVENT_TYPES.has(e.event_type))
                    .map((e) => (
                      <tr key={e.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{new Date(e.created_at).toLocaleString('en-IN')}</td>
                        <td className="px-4 py-2.5"><span className="font-semibold text-[#0a192f]">{e.actor_name || 'anonymous'}</span><span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{e.actor_role.replace('_', ' ') || '—'}</span></td>
                        <td className="px-4 py-2.5">
                          <span className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold ${SUSPICIOUS_EVENT_TYPES.has(e.event_type) ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'}`}>
                            {securityEventLabel(e.event_type)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{e.lead_name || '—'}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">{e.ip || '—'}</td>
                        <td className="max-w-[220px] truncate px-4 py-2.5 font-mono text-[10px] text-slate-400">{JSON.stringify(e.detail)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            {/* Login History */}
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                <KeyRound className="h-4 w-4 text-violet-600" />
                <h3 className="font-display text-sm font-bold text-[#0a192f]">Login History</h3>
              </div>
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-slate-100 bg-slate-50 text-[10px] font-bold text-slate-400 uppercase">
                    <tr><th className="px-4 py-2">Time</th><th className="px-4 py-2">User</th><th className="px-4 py-2">Result</th><th className="px-4 py-2">IP</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(security?.loginHistory || []).map((e) => (
                      <tr key={e.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 whitespace-nowrap text-slate-500">{new Date(e.created_at).toLocaleString('en-IN')}</td>
                        <td className="px-4 py-2 font-semibold text-[#0a192f]">{e.actor_name}</td>
                        <td className="px-4 py-2">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${e.event_type === 'login_success' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                            {e.event_type === 'login_success' ? 'Success' : 'Failed'}
                          </span>
                        </td>
                        <td className="px-4 py-2 font-mono text-[11px] text-slate-500">{e.ip || '—'}</td>
                      </tr>
                    ))}
                    {(security?.loginHistory || []).length === 0 && <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">No login events yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Active Sessions */}
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                <MonitorSmartphone className="h-4 w-4 text-blue-600" />
                <h3 className="font-display text-sm font-bold text-[#0a192f]">Active Sessions</h3>
                <span className="text-[11px] text-slate-500">Profiles active within the 2-hour token window</span>
              </div>
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-slate-100 bg-slate-50 text-[10px] font-bold text-slate-400 uppercase">
                    <tr><th className="px-4 py-2">User</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Team</th><th className="px-4 py-2">Last Active</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(security?.sessions || []).map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2"><p className="font-semibold text-[#0a192f]">{s.full_name}</p><p className="text-[10px] text-slate-400">{s.email}</p></td>
                        <td className="px-4 py-2"><span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold capitalize text-slate-600">{s.role.replace('_', ' ')}</span></td>
                        <td className="px-4 py-2 text-slate-600">{s.team_name || '—'}</td>
                        <td className="px-4 py-2 whitespace-nowrap text-slate-500">{s.last_active_at ? formatRelativeTime(s.last_active_at) : '—'}</td>
                      </tr>
                    ))}
                    {(security?.sessions || []).length === 0 && <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">No active sessions.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Data Export Permissions */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Data Export Permissions</h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Freelancers can never export candidate data. Team Leads require an explicit grant to use the export endpoint — every denied attempt is logged above.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase">
                  <tr><th className="px-4 py-2.5">Freelancer</th><th className="px-4 py-2.5">Email</th><th className="px-4 py-2.5">Team</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5 text-right">Export Permission</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(security?.freelancers || []).map((f) => (
                    <tr key={f.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-semibold text-[#0a192f]">{f.full_name}</td>
                      <td className="px-4 py-2.5 text-slate-600">{f.email}</td>
                      <td className="px-4 py-2.5 text-slate-600">{f.team_name || '—'}</td>
                      <td className="px-4 py-2.5">{f.is_active ? <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">ACTIVE</span> : <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">INACTIVE</span>}</td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={async () => {
                            await portalApi.setExportPermission(f.id, !f.can_export_data);
                            showToast(`Export permission ${!f.can_export_data ? 'granted to' : 'revoked for'} ${f.full_name}`);
                            await loadAll();
                          }}
                          className={`rounded-lg px-3 py-1 text-[10px] font-bold uppercase ${f.can_export_data ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
                        >
                          {f.can_export_data ? 'Allowed' : 'Denied'}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {(security?.freelancers || []).length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No freelancers found.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: AUDIT & ACTIVITY LOG */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <div className="relative max-w-sm">
            <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Filter audit logs by actor or action..."
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Entity</th>
                    <th className="px-4 py-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAudit.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">
                        {new Date(log.created_at).toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-semibold text-[#0a192f]">{log.actor_name}</span>{' '}
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] capitalize text-slate-600">
                          {log.actor_role.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="rounded-md bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-800">
                          {log.action}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{log.entity_type}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                        {JSON.stringify(log.details)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit User Modal */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#061020]/60 p-4 backdrop-blur-xs" onClick={() => setUserModalOpen(false)}>
          <form
            onSubmit={handleSaveUser}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <h3 className="font-display text-base font-bold text-[#0a192f]">
              {editingUser ? `Edit Account: ${editingUser.full_name}` : 'Create New User Account'}
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Full Name</label>
                <input
                  required
                  value={userForm.full_name}
                  onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Email</label>
                <input
                  type="email"
                  required
                  disabled={Boolean(editingUser)}
                  value={userForm.email}
                  onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {editingUser ? 'Reset Password (optional)' : 'Password'}
                </label>
                <input
                  type="password"
                  required={!editingUser}
                  minLength={editingUser ? undefined : 8}
                  value={userForm.password}
                  onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Phone</label>
                <input
                  value={userForm.phone}
                  onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Role</label>
                <select
                  value={userForm.role}
                  onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="recruiter">HR Recruiter</option>
                  <option value="team_lead">Team Lead</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Assigned Team</label>
                <select
                  value={userForm.team_id}
                  onChange={(e) => setUserForm({ ...userForm, team_id: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">— No Team / Global —</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Daily Lead Quota</label>
                <input
                  type="number"
                  min={0}
                  value={userForm.daily_target}
                  onChange={(e) => setUserForm({ ...userForm, daily_target: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Notice / Probation Days</label>
                <select
                  value={userForm.notice_period_days}
                  onChange={(e) => setUserForm({ ...userForm, notice_period_days: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value={30}>30 Days Notice</option>
                  <option value={45}>45 Days Notice</option>
                  <option value={60}>60 Days Notice</option>
                  <option value={90}>90 Days Notice</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">Spoken Languages</label>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_LANGUAGES.map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => toggleLang(l, userForm.languages, (langs) => setUserForm({ ...userForm, languages: langs }))}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                      userForm.languages.includes(l) ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white">
                {editingUser ? 'Save Changes' : 'Create User'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Team Modal (Client-Wise & Role-Wise) */}
      {teamModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#061020]/60 p-4 backdrop-blur-xs" onClick={() => setTeamModalOpen(false)}>
          <form
            onSubmit={handleCreateTeam}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <h3 className="font-display text-base font-bold text-[#0a192f]">
              Create Client-Wise Recruitment Team
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Team Name</label>
                <input
                  required
                  placeholder="e.g. Paytm Field Sales Team"
                  value={teamForm.name}
                  onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Region</label>
                <input
                  value={teamForm.region}
                  onChange={(e) => setTeamForm({ ...teamForm, region: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Assigned Client (e.g. Paytm, Bajaj)</label>
                <select
                  value={teamForm.client_id}
                  onChange={(e) => setTeamForm({ ...teamForm, client_id: e.target.value, job_opening_id: '' })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">— Select Client —</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Specific Role / Opening</label>
                <select
                  value={teamForm.job_opening_id}
                  onChange={(e) => setTeamForm({ ...teamForm, job_opening_id: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">— Select Role —</option>
                  {jobs
                    .filter((j) => !teamForm.client_id || j.client_id === teamForm.client_id)
                    .map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.title} ({j.client_name})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Leads / Recruiter / Day</label>
                <input
                  type="number"
                  min={1}
                  value={teamForm.daily_recruiter_quota}
                  onChange={(e) => setTeamForm({ ...teamForm, daily_recruiter_quota: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Carryover Window (Days)</label>
                <input
                  type="number"
                  min={1}
                  max={7}
                  value={teamForm.carryover_days}
                  onChange={(e) => setTeamForm({ ...teamForm, carryover_days: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Description</label>
              <input
                placeholder="Team scope & hiring goals"
                value={teamForm.description}
                onChange={(e) => setTeamForm({ ...teamForm, description: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTeamModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white">
                Create Team
              </button>
            </div>
          </form>
        </div>
      )}

      <LeadDetailDrawer
        leadId={selectedLeadId}
        userRole="admin"
        jobs={jobs}
        onClose={() => setSelectedLeadId(null)}
        onUpdated={loadAll}
      />
    </DashboardShell>
  );
}
