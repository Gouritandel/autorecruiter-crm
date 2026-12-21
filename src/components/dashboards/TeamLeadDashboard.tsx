import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Briefcase,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Gift,
  GitBranch,
  LayoutDashboard,
  Megaphone,
  PhoneCall,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  Upload,
  Users,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../../context/AuthContext';
import { portalApi, type AnalyticsResponse } from '../../services/dataProvider';
import {
  type Announcement,
  CLASSIFICATION_LABELS,
  LEAD_STATUSES,
  SLOT_LABELS,
  type CandidateLead,
  type DistributionSummary,
  type FollowUp,
  type JobOpening,
  type LeadCirculation,
  type LeadClassification,
  type LeadRequest,
  type LeadSlot,
  type LeadTransfer,
  type LeadUploadRow,
  type PortalNotification,
  type Team,
  type TeamActivityItem,
  type UserProfile,
  type WorkSessionsResponse,
} from '../../types/portal';
import { DashboardShell, type NavItem } from '../layout/DashboardShell';
import { KpiCard } from '../common/KpiCard';
import { StatusBadge } from '../common/StatusBadge';
import { LeadDetailDrawer } from '../common/LeadDetailDrawer';
import { WorkSessionsPanel } from '../common/WorkSessionsPanel';
import {
  downloadBlankCandidateTemplate,
  exportTeamLeadsExcel,
  extractAndCleanCandidateFile,
  type ExtractedSheetResult,
} from '../../utils/excelUtils';
import { formatRelativeTime } from '../../utils/statusStyles';

interface PreviewRow extends LeadUploadRow {
  normalized_phone: string;
  changesMade: string[];
  langCompatible: boolean;
  dupStatus: 'valid' | 'dup_db' | 'dup_file' | 'invalid';
  dupNote?: string;
}

const ROLE_LANGUAGES = ['English', 'Hindi', 'Marathi', 'Gujarati', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Punjabi'];

export function TeamLeadDashboard() {
  const { user } = useAuth();
  const TL_TAB_KEY = 'reqra_tl_tab';
  const TL_VALID_TABS = ['overview', 'upload', 'pipeline', 'approvals', 'updates', 'referrals', 'announcements', 'circulation', 'pool', 'jobs', 'team', 'attendance'];
  const [activeTab, setActiveTabState] = useState(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem(TL_TAB_KEY) : null;
    return saved && TL_VALID_TABS.includes(saved) ? saved : 'overview';
  });
  const setActiveTab = (id: string) => {
    setActiveTabState(id);
    try { localStorage.setItem(TL_TAB_KEY, id); } catch { /* ignore */ }
  };
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamUsers, setTeamUsers] = useState<UserProfile[]>([]);
  const [leads, setLeads] = useState<CandidateLead[]>([]);
  const [jobs, setJobs] = useState<JobOpening[]>([]);
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [workSessions, setWorkSessions] = useState<WorkSessionsResponse | null>(null);
  const [wsPeriod, setWsPeriod] = useState<'today' | '7d' | 'all'>('today');
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annSending, setAnnSending] = useState(false);

  // Slot 2 Cross-Client Circulation state
  const [slot2Scope, setSlot2Scope] = useState<'other_clients' | 'own_team'>('other_clients');
  const [slot2Leads, setSlot2Leads] = useState<CandidateLead[]>([]);
  const [circulations, setCirculations] = useState<LeadCirculation[]>([]);
  const [leadRequests, setLeadRequests] = useState<LeadRequest[]>([]);
  const [leadTransfers, setLeadTransfers] = useState<LeadTransfer[]>([]);
  const [teamActivity, setTeamActivity] = useState<TeamActivityItem[]>([]);
  const [sharedPool, setSharedPool] = useState<CandidateLead[]>([]);
  const [circulationTargets, setCirculationTargets] = useState<
    Array<{
      id: string;
      name: string;
      region: string;
      lead_id: string | null;
      lead_name: string;
      client_id: string | null;
      client_name: string;
      job_opening_id: string | null;
      job_title: string;
      is_own: boolean;
    }>
  >([]);
  const [selectedSlot2Ids, setSelectedSlot2Ids] = useState<string[]>([]);
  const [targetTeamId, setTargetTeamId] = useState('');

  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [slotFilter, setSlotFilter] = useState('all');
  const [classificationFilter, setClassificationFilter] = useState('all');
  const [languageFilter, setLanguageFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('all');

  // Selection for manual assign / reassign
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [manualRecruiterId, setManualRecruiterId] = useState('');

  // Upload & Auto-distribution state
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [extractionReport, setExtractionReport] = useState<ExtractedSheetResult['stats'] & { sheetName: string; totalRawRows: number } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [batchName, setBatchName] = useState(`Batch ${new Date().toISOString().slice(0, 10)}`);
  const [importing, setImporting] = useState(false);
  const [distributing, setDistributing] = useState(false);
  const [enforceDailyCap, setEnforceDailyCap] = useState(true);
  const [distributionResult, setDistributionResult] = useState<DistributionSummary | null>(null);
  const [jobForm, setJobForm] = useState({
    title: '',
    department: 'Sales & Operations',
    city: '',
    required_languages: ['English'] as string[],
    min_education: 'Graduate',
    salary_range: '',
    positions_total: 10,
    description: '',
  });
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Target edit state
  const [teamTargetInput, setTeamTargetInput] = useState<number>(100);
  const [quotaPerRecruiterInput, setQuotaPerRecruiterInput] = useState<number>(10);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annMessage.trim()) {
      setErrorMsg('Please enter both a title and a message for the update.');
      return;
    }
    setAnnSending(true);
    setErrorMsg(null);
    try {
      const res = await portalApi.postAnnouncement({ title: annTitle.trim(), message: annMessage.trim() });
      showToast(`Update sent — ${res.recipients} freelancer${res.recipients === 1 ? '' : 's'} will see the popup.`);
      setAnnTitle('');
      setAnnMessage('');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send update');
    } finally {
      setAnnSending(false);
    }
  };

  const loadAll = useCallback(async () => {
    const [tm, us, ld, jb, fu, an, nt, s2, circ, ct, reqs, trs, pool, ann, act] = await Promise.all([
      portalApi.getTeams(),
      portalApi.getUsers(),
      portalApi.getLeads({}),
      portalApi.getJobs(),
      portalApi.getFollowUps(),
      portalApi.getAnalytics('monthly'),
      portalApi.getNotifications(),
      portalApi.getSlot2Pool(slot2Scope),
      portalApi.getCirculations(),
      portalApi.getCirculationTargets(),
      portalApi.getLeadRequests(),
      portalApi.getLeadTransfers(),
      portalApi.getSharedPool({}),
      portalApi.getAnnouncements().catch(() => [] as Announcement[]),
      portalApi.getTeamActivity().catch(() => [] as TeamActivityItem[]),
    ]);
    setTeams(tm);
    setTeamUsers(us.filter((u) => u.role === 'recruiter'));
    setLeads(ld);
    setJobs(jb);
    setFollowUps(fu);
    setAnalytics(an);
    setNotifications(nt);
    setSlot2Leads(s2);
    setCirculations(circ);
    setLeadRequests(reqs);
    setLeadTransfers(trs);
    setSharedPool(pool);
    setAnnouncements(ann);
    setTeamActivity(act);
    setCirculationTargets(ct);
    if (tm[0]) {
      setTeamTargetInput(tm[0].daily_target);
      setQuotaPerRecruiterInput(tm[0].daily_recruiter_quota || 10);
    }
  }, [slot2Scope]);

  const loadWorkSessions = useCallback(async () => {
    const ws = await portalApi.getWorkSessions({ period: wsPeriod }).catch(() => null);
    setWorkSessions(ws);
  }, [wsPeriod]);

  useEffect(() => {
    loadWorkSessions();
  }, [loadWorkSessions]);

  // Live refresh notifications and team freelancer login/logout hours every 15s
  useEffect(() => {
    const interval = window.setInterval(() => {
      portalApi.getNotifications().then(setNotifications).catch(() => undefined);
      loadWorkSessions();
    }, 15000);
    return () => window.clearInterval(interval);
  }, [loadWorkSessions]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Close the lead drawer when switching tabs
  useEffect(() => {
    setSelectedLeadId(null);
  }, [activeTab]);

  const primaryTeam = teams[0];
  const unassignedCount = leads.filter((l) => !l.assigned_to).length;
  const expiredCarryoverCount = leads.filter(
    (l) =>
      Boolean(l.assigned_to) &&
      Boolean(l.carryover_expires_at) &&
      new Date(l.carryover_expires_at!).getTime() <= Date.now() &&
      ['New Lead', 'Contacted', 'Not Reachable', 'Follow-up'].includes(l.status)
  ).length;

  const referralLeads = leads.filter(
    (l) => l.slot === 'slot3_referral' || l.lead_kind === 'self_referral' || Boolean(l.referred_by)
  );

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Team Overview', icon: LayoutDashboard },
    { id: 'upload', label: 'Upload & Auto-Distribute', icon: Upload, badge: unassignedCount > 0 ? unassignedCount : undefined },
    { id: 'pipeline', label: 'Team Leads & Assign', icon: GitBranch, badge: leads.length },
    { id: 'approvals', label: 'Requests & Transfers', icon: CheckCircle2, badge: leadRequests.filter((r) => r.status === 'pending').length + leadTransfers.filter((t) => t.status === 'pending').length },
    { id: 'updates', label: 'Team Updates', icon: Activity },
    { id: 'referrals', label: 'Referrals', icon: Gift, badge: referralLeads.length },
    { id: 'announcements', label: 'Announcements', icon: Megaphone, badge: announcements.filter((a) => a.is_active).length },
    { id: 'circulation', label: 'Slot 2 Cross-Client Pool', icon: ArrowLeftRight, badge: slot2Leads.length },
    { id: 'pool', label: 'Shared Pending Pool', icon: Users, badge: sharedPool.length },
    { id: 'jobs', label: 'Client Roles & JDs', icon: Briefcase, badge: jobs.filter((j) => j.status === 'open').length },
    { id: 'team', label: 'Team & 10/Day Quotas', icon: Users, badge: teamUsers.length },
    { id: 'attendance', label: 'Attendance & Hours', icon: Clock, badge: workSessions?.totals.activeNow || undefined },
  ];

  const processUploadedFile = async (file: File) => {
    setBatchName(file.name.replace(/\.[^.]+$/, ''));
    setErrorMsg(null);
    setDistributionResult(null);
    try {
      const extracted = await extractAndCleanCandidateFile(file);
      if (extracted.cleanedRows.length === 0) {
        setPreviewRows([]);
        setExtractionReport(null);
        setErrorMsg('No candidate rows found. Ensure your sheet has Name and Phone Number columns.');
        return;
      }

      const dbDups = await portalApi.checkDuplicatePhones(extracted.cleanedRows.map((r) => r.phone));
      const dbMap = new Map(dbDups.map((d) => [d.normalized_phone, d.existing_name]));
      const seenInFile = new Set<string>();

      const activeLangSet = new Set(
        teamUsers
          .filter((u) => u.is_active)
          .flatMap((u) => u.languages.map((l) => l.trim().toLowerCase()))
      );

      const checked: PreviewRow[] = extracted.cleanedRows.map((row) => {
        const langCompatible = activeLangSet.has(row.preferred_language.trim().toLowerCase());
        if (!row.full_name || !row.phone_valid) {
          return {
            ...row,
            langCompatible,
            dupStatus: 'invalid',
            dupNote: !row.full_name ? 'Missing candidate name' : 'Invalid phone (<10 digits)',
          };
        }
        if (dbMap.has(row.normalized_phone)) {
          return {
            ...row,
            langCompatible,
            dupStatus: 'dup_db',
            dupNote: `Exists in DB (${dbMap.get(row.normalized_phone)})`,
          };
        }
        if (seenInFile.has(row.normalized_phone)) {
          return {
            ...row,
            langCompatible,
            dupStatus: 'dup_file',
            dupNote: 'Duplicate phone in sheet',
          };
        }
        seenInFile.add(row.normalized_phone);
        return { ...row, langCompatible, dupStatus: 'valid' };
      });

      setExtractionReport({
        ...extracted.stats,
        sheetName: extracted.sheetName,
        totalRawRows: extracted.totalRawRows,
      });
      setPreviewRows(checked);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) await processUploadedFile(file);
  };

  const handleImportCleanLeads = async (autoDistributeImmediately = false) => {
    if (!primaryTeam) return;
    const validRows = previewRows
      .filter((r) => r.dupStatus === 'valid')
      .map(({ full_name, phone, email, education, city, preferred_language }) => ({
        full_name,
        phone,
        email,
        education,
        city,
        preferred_language,
      }));
    if (validRows.length === 0) return;

    setImporting(true);
    setErrorMsg(null);
    try {
      const res = await portalApi.bulkImportLeads({
        rows: validRows,
        teamId: primaryTeam.id,
        sourceBatch: batchName,
      });

      if (autoDistributeImmediately && res.insertedIds.length > 0) {
        const summary = await portalApi.distributeLeadsByLanguage(primaryTeam.id, res.insertedIds, enforceDailyCap);
        setDistributionResult(summary);
        showToast(
          `Extracted & cleaned ${res.insertedCount} leads → Auto-distributed ${summary.assigned_count} equally by language${
            summary.skipped_quota_count ? ` (${summary.skipped_quota_count} held at daily quota)` : ''
          }.`
        );
      } else {
        showToast(`Extracted & imported ${res.insertedCount} clean leads ready for auto-distribution.`);
      }

      setPreviewRows([]);
      setExtractionReport(null);
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const handleAutoDistribute = async () => {
    if (!primaryTeam) return;
    setDistributing(true);
    setErrorMsg(null);
    try {
      const summary = await portalApi.distributeLeadsByLanguage(primaryTeam.id, undefined, enforceDailyCap);
      setDistributionResult(summary);
      showToast(
        `Distributed ${summary.assigned_count} leads equally${
          summary.skipped_quota_count ? ` (${summary.skipped_quota_count} held for next day due to 10/day cap)` : ''
        }.`
      );
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setDistributing(false);
    }
  };

  const handleRecycleExpired = async () => {
    if (!primaryTeam) return;
    const res = await portalApi.recycleExpiredLeads(primaryTeam.id);
    showToast(`Recycled ${res.recycledCount} expired 2-day carryover leads back to the unassigned queue.`);
    await loadAll();
  };

  const handleManualAssign = async () => {
    if (selectedIds.length === 0 || !manualRecruiterId) return;
    try {
      const res = await portalApi.assignLeadsManually(selectedIds, manualRecruiterId);
      showToast(`Assigned ${res.updatedCount} lead(s) to selected recruiter.`);
      setSelectedIds([]);
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleCirculateSlot2 = async () => {
    const destId = slot2Scope === 'other_clients' ? primaryTeam?.id || '' : targetTeamId;
    if (!destId || selectedSlot2Ids.length === 0) return;
    try {
      const res = await portalApi.circulateSlot2Leads(selectedSlot2Ids, destId);
      showToast(`Circulated ${res.circulatedCount} Slot 2 candidate(s) for fresh language distribution.`);
      setSelectedSlot2Ids([]);
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDecideRequest = async (id: string, decision: 'approve' | 'reject') => {
    try {
      const res = await portalApi.decideLeadRequest(id, decision);
      showToast(decision === 'approve' ? `Approved. Assigned ${res.assignedCount ?? 0} additional lead(s).` : 'Lead request rejected.');
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDeleteAnnouncement = async (id: string) => {
    try {
      await portalApi.deleteAnnouncement(id);
      showToast('Announcement deleted.');
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleReferralDecision = async (leadId: string, decision: 'approve' | 'reject') => {
    try {
      await portalApi.decideReferral(leadId, decision);
      showToast(
        decision === 'approve'
          ? 'Referral approved — the self-referral incentive is now eligible on conversion.'
          : 'Referral rejected.'
      );
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDecideTransfer = async (id: string, decision: 'approve' | 'reject') => {
    try {
      await portalApi.decideLeadTransfer(id, decision);
      showToast(decision === 'approve' ? 'Transfer approved and candidate reassigned.' : 'Transfer rejected.');
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleSaveTeamTarget = async () => {
    if (!primaryTeam) return;
    await portalApi.updateTeam(primaryTeam.id, {
      daily_target: Number(teamTargetInput),
      daily_recruiter_quota: Number(quotaPerRecruiterInput),
    });
    await portalApi.saveTarget({
      scope: 'team',
      team_id: primaryTeam.id,
      period: 'daily',
      calls_target: Number(teamTargetInput),
      conversions_target: Math.max(1, Math.round(teamTargetInput * 0.15)),
      joined_target: Math.max(1, Math.round(teamTargetInput * 0.05)),
    });
    showToast(`Updated team daily target (${teamTargetInput}) and per-recruiter quota (${quotaPerRecruiterInput}/day).`);
    await loadAll();
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await portalApi.createJob({
        ...jobForm,
        positions_total: Number(jobForm.positions_total),
      });
      setJobForm({
        title: '',
        department: 'Sales & Operations',
        city: '',
        required_languages: ['English'],
        min_education: 'Graduate',
        salary_range: '',
        positions_total: 10,
        description: '',
      });
      showToast(`Role "${jobForm.title}" published for ${primaryTeam?.client_name || 'your client'}. Freelancers in your team can now pitch it.`);
      await loadAll();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const toggleJobLang = (lang: string) => {
    setJobForm((prev) => ({
      ...prev,
      required_languages: prev.required_languages.includes(lang)
        ? prev.required_languages.filter((l) => l !== lang)
        : [...prev.required_languages, lang],
    }));
  };

  const filteredLeads = leads.filter((l) => {
    if (statusFilter !== 'all' && l.status !== statusFilter) return false;
    if (slotFilter !== 'all' && l.slot !== slotFilter) return false;
    if (classificationFilter !== 'all' && l.classification !== classificationFilter) return false;
    if (languageFilter !== 'all' && l.preferred_language.toLowerCase() !== languageFilter.toLowerCase()) return false;
    if (assigneeFilter === 'unassigned' && l.assigned_to) return false;
    if (assigneeFilter !== 'all' && assigneeFilter !== 'unassigned' && l.assigned_to !== assigneeFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        l.full_name.toLowerCase().includes(q) ||
        l.phone.toLowerCase().includes(q) ||
        l.city.toLowerCase().includes(q) ||
        l.preferred_language.toLowerCase().includes(q) ||
        l.slot2_reason.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const validPreviewCount = previewRows.filter((r) => r.dupStatus === 'valid').length;
  const dupPreviewCount = previewRows.filter((r) => r.dupStatus === 'dup_db' || r.dupStatus === 'dup_file').length;
  const distinctLanguages = Array.from(new Set(leads.map((l) => l.preferred_language))).sort();
  const metrics = analytics?.metrics;

  const teamContextLabel = primaryTeam
    ? `${primaryTeam.client_name ? `${primaryTeam.client_name}` : 'Client Unassigned'}${
        primaryTeam.job_title ? ` • ${primaryTeam.job_title}` : ''
      } • ${primaryTeam.daily_recruiter_quota || 10} leads/recruiter/day (${primaryTeam.carryover_days || 2}-day carryover)`
    : `Lead: ${user?.full_name}`;

  return (
    <DashboardShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      title={primaryTeam ? `${primaryTeam.name} — Team Lead Desk` : 'Team Lead Desk'}
      subtitle={teamContextLabel}
      notifications={notifications}
      onRefreshNotifications={loadAll}
    >
      {toast && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
      {errorMsg && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: TEAM OVERVIEW */}
      {activeTab === 'overview' && metrics && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <KpiCard label="Team Leads Pool" value={metrics.totalLeads} subtitle={`${unassignedCount} awaiting distribution`} icon={Users} accent="navy" />
            <KpiCard label="Pending Calls" value={metrics.pendingCalls} subtitle={`${expiredCarryoverCount} past 2d • ${followUps.filter((f) => !f.is_completed).length} follow-ups`} icon={PhoneCall} accent="amber" />
            <KpiCard label="Slot 1 (Yes)" value={leads.filter((l) => l.slot === 'slot1_yes').length} subtitle="Confirmed client prospects" icon={CheckCircle2} accent="emerald" />
            <KpiCard label="Slot 2 (Reason)" value={leads.filter((l) => l.slot === 'slot2_reason').length} subtitle="Ready for cross-client pool" icon={ArrowLeftRight} accent="violet" />
            <KpiCard
              label="Conversions"
              value={metrics.conversions}
              subtitle={`${metrics.joined} joined (${metrics.conversionRate}%)`}
              icon={TrendingUp}
              accent="blue"
              progress={metrics.conversionRate}
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#0a192f]"><Megaphone className="h-4 w-4 text-[#4f46e5]" /> Post Update to Freelancers</h3>
                <p className="mt-0.5 text-xs text-slate-500">Freelancers on your team will see this as a popup they must acknowledge with OK.</p>
              </div>
            </div>
            <form onSubmit={handlePostAnnouncement} className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-12">
              <input
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Update title (e.g. New shift timings from Monday)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs lg:col-span-4"
                maxLength={140}
              />
              <input
                value={annMessage}
                onChange={(e) => setAnnMessage(e.target.value)}
                placeholder="Message shown in the popup..."
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs lg:col-span-7"
                maxLength={2000}
              />
              <button
                type="submit"
                disabled={annSending}
                className="rounded-lg bg-gradient-to-r from-[#0a192f] to-[#4f46e5] px-4 py-2 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-60 lg:col-span-1"
              >
                {annSending ? 'Sending...' : 'Send'}
              </button>
            </form>
            {announcements.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                {announcements.slice(0, 5).map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0a192f]">{a.title}</p>
                      <p className="truncate text-[11px] text-slate-500">{a.message} • {formatRelativeTime(a.created_at)}</p>
                    </div>
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                      {a.acked_count ?? 0}/{a.audience_size ?? 0} acknowledged
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-7">
              <h3 className="mb-4 font-display text-sm font-bold text-[#0a192f]">
                Recruiter Workload & Conversion Chart
              </h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.recruiterPerformance}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="fullName" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="assignedCount" name="Assigned Leads" fill="#0a192f" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="pendingCalls" name="Pending Calls" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="conversions" name="Conversions" fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5">
              <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Team Recruiter Activity</h3>
              <div className="space-y-3">
                {analytics.recruiterPerformance.map((r) => (
                  <div key={r.recruiterId} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-bold text-[#0a192f]">{r.fullName}</p>
                        <p className="text-[11px] text-slate-500">{r.languages.join(', ')}</p>
                      </div>
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
                        {r.assignedCount} leads
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600">
                      <span>Pending: {r.pendingCalls}</span>
                      <span>Follow-ups: {r.followUpsDue}</span>
                      <span>Conv: {r.conversions}</span>
                      <span>Quota: {r.dailyTarget}/day</span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-[#0a192f]"
                        style={{ width: `${Math.min(100, (r.contactedCount / Math.max(1, r.dailyTarget)) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
                {analytics.recruiterPerformance.length === 0 && (
                  <p className="text-xs text-slate-500">No HR recruiters assigned to this team yet.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: UPLOAD & LANGUAGE-COMPATIBLE AUTO-DISTRIBUTION */}
      {activeTab === 'upload' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Upload Box */}
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs xl:col-span-7">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-[#0a192f]">
                    Upload Candidate Data (Excel / CSV)
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Required columns: Candidate Name, Phone Number, Education, City, Preferred Language.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => downloadBlankCandidateTemplate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Download Blank Template
                </button>
              </div>

              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={async (e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) await processUploadedFile(file);
                }}
                className={`mt-5 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition ${
                  dragActive
                    ? 'border-blue-600 bg-blue-50/70'
                    : 'border-slate-300 bg-slate-50/60 hover:border-blue-500 hover:bg-blue-50/30'
                }`}
              >
                <Upload className="h-8 w-8 text-blue-600" />
                <p className="mt-2 text-xs font-bold text-[#0a192f]">
                  Drag & drop or click to select .xlsx, .xls, or .csv file
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Automatically extracts rows, cleans names/phones/languages, removes duplicates, and prepares leads
                  for equal language distribution.
                </p>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFileChange} className="hidden" />
              </label>

              {previewRows.length > 0 && (
                <div className="mt-5 space-y-4">
                  {extractionReport && (
                    <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 text-xs">
                      <p className="font-bold text-[#0a192f]">
                        Extraction & Cleaning Report — Sheet &ldquo;{extractionReport.sheetName}&rdquo;
                      </p>
                      <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-slate-700 sm:grid-cols-4">
                        <div className="rounded-lg bg-white px-2.5 py-1.5">
                          <span className="font-bold text-[#0a192f]">{extractionReport.phonesFormatted}</span> phones
                          standardized
                        </div>
                        <div className="rounded-lg bg-white px-2.5 py-1.5">
                          <span className="font-bold text-[#0a192f]">{extractionReport.languagesNormalized}</span>{' '}
                          languages normalized
                        </div>
                        <div className="rounded-lg bg-white px-2.5 py-1.5">
                          <span className="font-bold text-[#0a192f]">{extractionReport.namesCleaned}</span> names
                          formatted
                        </div>
                        <div className="rounded-lg bg-white px-2.5 py-1.5">
                          <span className="font-bold text-[#0a192f]">{extractionReport.blankRowsSkipped}</span> blank
                          rows skipped
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#0a192f]">Extracted: {previewRows.length}</span>
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">
                        {validPreviewCount} Clean &amp; Ready
                      </span>
                      <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-blue-800">
                        {previewRows.filter((r) => r.dupStatus === 'valid' && r.langCompatible).length} Language-Matched
                      </span>
                      {dupPreviewCount > 0 && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">
                          {dupPreviewCount} Duplicates Blocked
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleImportCleanLeads(false)}
                        disabled={importing || validPreviewCount === 0}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0a192f] hover:bg-slate-100 disabled:opacity-50"
                      >
                        Save Clean Pool Only
                      </button>
                      <button
                        type="button"
                        onClick={() => handleImportCleanLeads(true)}
                        disabled={importing || validPreviewCount === 0}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#112240] disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {importing ? 'Processing...' : `Import & Auto-Distribute (${validPreviewCount})`}
                      </button>
                    </div>
                  </div>

                  <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 border-b border-slate-200 bg-slate-100 text-[11px] font-bold text-slate-600 uppercase">
                        <tr>
                          <th className="px-3 py-2">Cleaned Candidate</th>
                          <th className="px-3 py-2">Standardized Phone</th>
                          <th className="px-3 py-2">City</th>
                          <th className="px-3 py-2">Language</th>
                          <th className="px-3 py-2">Cleaning &amp; Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {previewRows.map((r, i) => (
                          <tr key={i} className={r.dupStatus === 'valid' ? 'bg-white' : 'bg-amber-50/40'}>
                            <td className="px-3 py-2">
                              <p className="font-medium text-[#0a192f]">{r.full_name || '—'}</p>
                              {r.education && <p className="text-[10px] text-slate-500">{r.education}</p>}
                            </td>
                            <td className="px-3 py-2 text-slate-600">{r.phone}</td>
                            <td className="px-3 py-2 text-slate-600">{r.city || '—'}</td>
                            <td className="px-3 py-2">
                              <span
                                className={`rounded px-1.5 py-0.5 font-semibold ${
                                  r.langCompatible ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {r.preferred_language}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              {r.dupStatus === 'valid' ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                    Ready
                                  </span>
                                  {r.changesMade.length > 0 && (
                                    <span className="text-[10px] text-slate-400">{r.changesMade.join(', ')}</span>
                                  )}
                                </div>
                              ) : (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                  {r.dupNote}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Auto-Distribution Control Card */}
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs xl:col-span-5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-[#0a192f]">
                  Language-Compatible Equal Distribution
                </h3>
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-bold text-blue-700">
                  {unassignedCount} Unassigned
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Distributes unassigned leads for{' '}
                <span className="font-semibold text-[#0a192f]">
                  {primaryTeam?.client_name || primaryTeam?.name}
                </span>{' '}
                equally across language-compatible recruiters (default{' '}
                <span className="font-semibold">{primaryTeam?.daily_recruiter_quota || 10} leads/recruiter/day</span>,
                pending leads carry over for{' '}
                <span className="font-semibold">{primaryTeam?.carryover_days || 2} days</span>).
              </p>

              <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={enforceDailyCap}
                  onChange={(e) => setEnforceDailyCap(e.target.checked)}
                />
                <span>Enforce daily recruiter quota cap ({primaryTeam?.daily_recruiter_quota || 10}/day)</span>
              </label>

              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3.5 text-xs">
                <p className="font-bold text-[#0a192f]">Active Recruiters ({teamUsers.filter((u) => u.is_active).length})</p>
                <div className="mt-2 space-y-1.5">
                  {teamUsers
                    .filter((u) => u.is_active)
                    .map((r) => (
                      <div key={r.id} className="flex items-center justify-between">
                        <span className="font-medium text-slate-700">{r.full_name}</span>
                        <span className="text-[11px] text-blue-700">{r.languages.join(', ')}</span>
                      </div>
                    ))}
                </div>
              </div>

              <button
                onClick={handleAutoDistribute}
                disabled={distributing || unassignedCount === 0}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0a192f] py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#112240] disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                {distributing ? 'Distributing Leads...' : `Auto-Distribute ${unassignedCount} Unassigned Leads`}
              </button>

              {expiredCarryoverCount > 0 && (
                <button
                  onClick={handleRecycleExpired}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-amber-300 bg-amber-50 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Recycle {expiredCarryoverCount} Expired 2-Day Carryover Leads
                </button>
              )}

              {distributionResult && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs">
                  <p className="font-bold text-emerald-900">
                    Distribution Summary: {distributionResult.assigned_count} assigned,{' '}
                    {distributionResult.unmatched_count} unmatched
                    {distributionResult.skipped_quota_count ? `, ${distributionResult.skipped_quota_count} held at 10/day cap` : ''}
                  </p>
                  <div className="mt-2.5 space-y-1.5">
                    {Object.entries(distributionResult.per_recruiter).map(([id, info]) => (
                      <div key={id} className="flex items-center justify-between rounded-lg bg-white px-3 py-1.5">
                        <span className="font-semibold text-[#0a192f]">{info.recruiter_name}</span>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                          +{info.count} leads
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: TEAM LEADS & MANUAL ASSIGN/REASSIGN */}
      {activeTab === 'pipeline' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search candidate, reason, city..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="rounded-lg border border-slate-200 py-1.5 pr-3 pl-8 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
              <select
                value={slotFilter}
                onChange={(e) => setSlotFilter(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="all">All Slots</option>
                {(Object.keys(SLOT_LABELS) as LeadSlot[]).map((s) => (
                  <option key={s} value={s}>
                    {SLOT_LABELS[s]}
                  </option>
                ))}
              </select>
              <select
                value={classificationFilter}
                onChange={(e) => setClassificationFilter(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="all">All Classifications</option>
                {(['unclassified', 'interested', 'pending', 'rejected'] as LeadClassification[]).map((c) => (
                  <option key={c} value={c}>
                    {CLASSIFICATION_LABELS[c]}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="all">All Statuses</option>
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                value={languageFilter}
                onChange={(e) => setLanguageFilter(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="all">All Languages</option>
                {distinctLanguages.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
              <select
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="all">All Recruiters</option>
                <option value="unassigned">Unassigned Only</option>
                {teamUsers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={manualRecruiterId}
                onChange={(e) => setManualRecruiterId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="">— Assign / Reassign To —</option>
                {teamUsers
                  .filter((r) => r.is_active)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.full_name} ({r.languages.join(', ')})
                    </option>
                  ))}
              </select>
              <button
                onClick={handleManualAssign}
                disabled={selectedIds.length === 0 || !manualRecruiterId}
                className="rounded-lg bg-[#0a192f] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#112240] disabled:opacity-40"
              >
                Assign Selected ({selectedIds.length})
              </button>
              <button
                type="button"
                onClick={() => exportTeamLeadsExcel(filteredLeads)}
                disabled={filteredLeads.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Export Excel ({filteredLeads.length})
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-3">
                      <input
                        type="checkbox"
                        checked={filteredLeads.length > 0 && selectedIds.length === filteredLeads.length}
                        onChange={(e) => setSelectedIds(e.target.checked ? filteredLeads.map((l) => l.id) : [])}
                      />
                    </th>
                    <th className="px-3 py-3">Candidate</th>
                    <th className="px-3 py-3">Slot & Noted Reason</th>
                    <th className="px-3 py-3">Language</th>
                    <th className="px-3 py-3">Assigned Recruiter</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">2-Day Window</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLeads.map((l) => {
                    const expMs = l.carryover_expires_at ? new Date(l.carryover_expires_at).getTime() - Date.now() : null;
                    return (
                      <tr key={l.id} className="hover:bg-blue-50/40">
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(l.id)}
                            onChange={(e) =>
                              setSelectedIds((prev) =>
                                e.target.checked ? [...prev, l.id] : prev.filter((id) => id !== l.id)
                              )
                            }
                          />
                        </td>
                        <td onClick={() => setSelectedLeadId(l.id)} className="cursor-pointer px-3 py-2.5">
                          <p className="font-semibold text-[#0a192f] hover:text-blue-700">{l.full_name}</p>
                          <p className="text-[11px] text-slate-500">
                            {l.phone} • {l.city}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                l.slot === 'slot1_yes'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : l.slot === 'slot2_reason'
                                    ? 'bg-amber-50 text-amber-800'
                                    : l.slot === 'slot3_referral'
                                      ? 'bg-blue-50 text-blue-800'
                                      : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {SLOT_LABELS[l.slot]}
                            </span>
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                l.classification === 'interested'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : l.classification === 'pending'
                                    ? 'bg-amber-100 text-amber-800'
                                    : l.classification === 'rejected'
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {CLASSIFICATION_LABELS[l.classification]}
                            </span>
                            {l.batch_number > 0 && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-bold text-violet-700">B{l.batch_number}</span>}
                          </div>
                          {l.slot2_reason && <p className="mt-0.5 text-[11px] text-slate-600">{l.slot2_reason}</p>}
                          {l.rejection_reason && <p className="mt-0.5 text-[11px] text-rose-700">Reject: {l.rejection_reason}</p>}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
                            {l.preferred_language}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-700">
                          {l.assigned_to_name || <span className="text-amber-600">Unassigned</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={l.status} />
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-500">
                          {expMs === null
                            ? formatRelativeTime(l.updated_at)
                            : expMs <= 0
                              ? 'Expired'
                              : `${Math.ceil(expMs / (1000 * 60 * 60))}h left`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: LEAD REQUESTS & TRANSFER APPROVALS */}
      {activeTab === 'approvals' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Additional Lead Requests</h3>
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                {leadRequests.filter((r) => r.status === 'pending').length} pending
              </span>
            </div>
            <div className="space-y-2">
              {leadRequests.map((r) => (
                <div key={r.id} className="rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#0a192f]">{r.freelancer_name} • {r.freelancer_email}</p>
                      <p className="text-[11px] text-slate-500">
                        {r.team_name || 'Team'} • requested {r.requested_count} leads • {formatRelativeTime(r.created_at)}
                      </p>
                      {r.note && <p className="mt-1 text-[11px] text-slate-600">Note: {r.note}</p>}
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${r.status === 'approved' || r.status === 'fulfilled' ? 'bg-emerald-100 text-emerald-800' : r.status === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>
                      {r.status}
                    </span>
                  </div>
                  {r.status === 'pending' && (
                    <div className="mt-2 flex gap-2">
                      <button onClick={() => handleDecideRequest(r.id, 'approve')} className="rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">Approve +{r.requested_count}</button>
                      <button onClick={() => handleDecideRequest(r.id, 'reject')} className="rounded-md border border-rose-200 bg-white px-3 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">Reject</button>
                    </div>
                  )}
                  {r.fulfilled_count > 0 && <p className="mt-1 text-[10px] text-slate-500">Fulfilled {r.fulfilled_count}/{r.requested_count} leads</p>}
                </div>
              ))}
              {leadRequests.length === 0 && <p className="text-xs text-slate-500">No lead requests yet.</p>}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Candidate Transfer Requests</h3>
              <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-bold text-violet-700">
                {leadTransfers.filter((t) => t.status === 'pending').length} pending
              </span>
            </div>
            <div className="space-y-2">
              {leadTransfers.map((t) => (
                <div key={t.id} className="rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#0a192f]">{t.lead_name} → {t.to_team_name}</p>
                      <p className="text-[11px] text-slate-500">
                        {t.from_user_name} ({t.from_team_name || 'Freelancer'}){t.referred_by_name && t.referred_by_name !== t.from_user_name ? ` • Referred by ${t.referred_by_name}` : ''} • {t.lead_language || '—'} • {formatRelativeTime(t.created_at)}
                      </p>
                      {t.note && <p className="mt-1 text-[11px] text-slate-600">Note: {t.note}</p>}
                      <p className="mt-1 text-[10px] font-semibold text-violet-600">On conversion: referrer gets 30% • converting recruiter gets 70%</p>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${t.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : t.status === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>
                      {t.status}
                    </span>
                  </div>
                  {t.status === 'pending' && (
                    <div className="mt-2 flex gap-2">
                      <button onClick={() => handleDecideTransfer(t.id, 'approve')} className="rounded-md bg-[#0a192f] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#112240]">Approve Transfer</button>
                      <button onClick={() => handleDecideTransfer(t.id, 'reject')} className="rounded-md border border-rose-200 bg-white px-3 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">Reject</button>
                    </div>
                  )}
                </div>
              ))}
              {leadTransfers.length === 0 && <p className="text-xs text-slate-500">No transfer requests yet.</p>}
            </div>
          </div>
        </div>
      )}

      {/* TAB: TEAM UPDATES (recruiter lead updates feed) */}
      {activeTab === 'updates' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#0a192f]"><Activity className="h-4 w-4 text-blue-600" /> Team Updates</h3>
            <p className="mt-0.5 text-xs text-slate-500">Latest status changes and call remarks from recruiters under your teams.</p>
          </div>
          <div className="space-y-2">
            {teamActivity.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setSelectedLeadId(a.lead_id)}
                className="flex w-full items-start gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2.5 text-left text-xs transition hover:border-blue-200 hover:bg-blue-50/40"
              >
                <span className={`mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${a.kind === 'status' ? 'bg-blue-50 text-blue-700' : 'bg-violet-50 text-violet-700'}`}>
                  {a.kind === 'status' ? 'Status' : 'Remark'}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-semibold text-[#0a192f]">
                      {a.lead_name} <span className="font-normal text-slate-400">• {a.actor}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-slate-400">{formatRelativeTime(a.at)}</span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-slate-600">
                    <span className="font-medium text-slate-700">{a.title}</span>
                    {a.detail ? ` — ${a.detail}` : ''}
                  </p>
                </div>
              </button>
            ))}
            {teamActivity.length === 0 && (
              <p className="py-10 text-center text-xs text-slate-500">No updates yet from your team recruiters.</p>
            )}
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
                <h3 className="font-display text-sm font-bold text-[#0a192f]">Post Team Announcement</h3>
                <p className="text-[11px] text-slate-500">
                  Visible as a pop-up to the freelancers of{' '}
                  <span className="font-semibold">{primaryTeam?.name || 'your team'}</span> only.
                </p>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Title *</label>
              <input
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="e.g. New batch dropping tomorrow"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Message *</label>
              <textarea
                required
                rows={4}
                value={annMessage}
                onChange={(e) => setAnnMessage(e.target.value)}
                placeholder="Write the announcement for your freelancers..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={annSending}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#112240] disabled:opacity-60"
            >
              <Megaphone className="h-4 w-4" /> {annSending ? 'Sending...' : 'Post to My Team'}
            </button>
          </form>

          <div className="space-y-3 xl:col-span-7">
            <h3 className="font-display text-sm font-bold text-[#0a192f]">Announcements ({announcements.length})</h3>
            {announcements.map((a) => (
              <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-[#0a192f]">{a.title}</p>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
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
                  {a.can_manage && (
                    <button
                      onClick={() => handleDeleteAnnouncement(a.id)}
                      className="shrink-0 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
            {announcements.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
                No announcements yet. Post one to notify your freelancers.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: REFERRALS */}
      {activeTab === 'referrals' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0a192f]">Team Referrals</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Candidates referred by your recruiters. Each conversion earns the configured self-referral
                  incentive after the retention period.
                </p>
              </div>
              <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700">
                {referralLeads.length} referred
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {referralLeads.map((l) => (
              <div
                key={l.id}
                onClick={() => setSelectedLeadId(l.id)}
                className="cursor-pointer rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-blue-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-sm font-bold text-[#0a192f]">{l.full_name}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {l.phone} • {l.city} • {l.education || '—'}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200">
                        {l.preferred_language}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 ring-1 ${
                          l.classification === 'interested'
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                            : l.classification === 'pending'
                              ? 'bg-amber-50 text-amber-700 ring-amber-200'
                              : l.classification === 'rejected'
                                ? 'bg-rose-50 text-rose-700 ring-rose-200'
                                : 'bg-slate-50 text-slate-600 ring-slate-200'
                        }`}
                      >
                        {CLASSIFICATION_LABELS[l.classification]}
                      </span>
                      {l.consent_given && (
                        <span className="rounded-full bg-teal-50 px-2 py-0.5 text-teal-700 ring-1 ring-teal-200">
                          Consent ✓
                        </span>
                      )}
                      {l.joined_company_at && (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 ring-1 ring-emerald-200">
                          Joined ✓
                        </span>
                      )}
                    </div>
                  </div>
                  <StatusBadge status={l.status} />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-3">
                  <span>Referred By: {l.referred_by_name || l.assigned_to_name || '—'}</span>
                  <span>Occupation: {l.occupation || '—'}</span>
                  <span>Job Preference: {l.job_preference || '—'}</span>
                  <span>Region: {l.region || '—'}</span>
                  <span>Client: {l.client_name || '—'}</span>
                  <span>Role: {l.job_title || '—'}</span>
                  <span>Submitted: {l.created_at ? formatRelativeTime(l.created_at) : '—'}</span>
                  <span>Incentive: {l.joined_company_at ? 'Eligible' : 'On conversion'}</span>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                      (l.referral_status || 'pending') === 'approved'
                        ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                        : (l.referral_status || 'pending') === 'rejected'
                          ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                          : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                    }`}
                  >
                    {(l.referral_status || 'pending') === 'approved'
                      ? 'Approved'
                      : (l.referral_status || 'pending') === 'rejected'
                        ? 'Rejected'
                        : 'Awaiting Approval'}
                  </span>
                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    {l.resume_file && (
                      <button
                        onClick={() => portalApi.downloadLeadResume(l.id).catch((err) => showToast((err as Error).message))}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-3 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                      >
                        <FileSpreadsheet className="h-3 w-3" />
                        Resume{l.resume_name ? ` (${l.resume_name.split('.').pop()})` : ''}
                      </button>
                    )}
                    {(l.referral_status || 'pending') === 'pending' && (
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleReferralDecision(l.id, 'approve')}
                          className="rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => handleReferralDecision(l.id, 'reject')}
                          className="rounded-md border border-rose-200 bg-white px-3 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {l.last_remark && (
                  <p className="mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">
                    Note: {l.last_remark}
                  </p>
                )}
              </div>
            ))}
            {referralLeads.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-2">
                No referrals yet. Referrals submitted by your recruiters will appear here.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: SHARED PENDING POOL MONITORING */}
      {activeTab === 'pool' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Shared Lead Pool — Pending & Unclaimed</h3>
              <p className="text-xs text-slate-500">Pending candidates move here after the configured working-day window. Freelancers claim exclusively.</p>
            </div>
            <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700">{sharedPool.length} available</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                <tr>
                  <th className="px-3 py-2.5">Candidate</th>
                  <th className="px-3 py-2.5">Language / City</th>
                  <th className="px-3 py-2.5">Origin Team</th>
                  <th className="px-3 py-2.5">Pending Since</th>
                  <th className="px-3 py-2.5">Prior Calls</th>
                  <th className="px-3 py-2.5">Last Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sharedPool.map((l) => (
                  <tr key={l.id} className="hover:bg-violet-50/30">
                    <td onClick={() => setSelectedLeadId(l.id)} className="cursor-pointer px-3 py-2.5">
                      <p className="font-semibold text-[#0a192f]">{l.full_name}</p>
                      <p className="text-[11px] text-slate-500">{l.phone} • {l.education}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">{l.preferred_language}</span>{' '}
                      <span className="text-slate-500">• {l.city}</span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{l.client_name || l.team_name || 'Shared Pool'}</td>
                    <td className="px-3 py-2.5 text-slate-500">{l.pending_since ? formatRelativeTime(l.pending_since) : '—'}</td>
                    <td className="px-3 py-2.5 font-semibold text-amber-700">{l.call_count ?? 0}</td>
                    <td className="max-w-xs truncate px-3 py-2.5 text-slate-600">{l.last_remark || '—'}</td>
                  </tr>
                ))}
                {sharedPool.length === 0 && (
                  <tr><td colSpan={6} className="p-8 text-center text-slate-500">No unclaimed shared-pool leads right now.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: SLOT 2 CROSS-CLIENT CIRCULATION POOL */}
      {activeTab === 'circulation' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setSlot2Scope('other_clients');
                  setSelectedSlot2Ids([]);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  slot2Scope === 'other_clients' ? 'bg-[#0a192f] text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                Other Clients&apos; Slot 2 Pool
              </button>
              <button
                onClick={() => {
                  setSlot2Scope('own_team');
                  setSelectedSlot2Ids([]);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  slot2Scope === 'own_team' ? 'bg-[#0a192f] text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                My Team&apos;s Slot 2 Leads
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {slot2Scope === 'own_team' && (
                <select
                  value={targetTeamId}
                  onChange={(e) => setTargetTeamId(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium"
                >
                  <option value="">— Select Destination Client / TL —</option>
                  {circulationTargets
                    .filter((t) => !t.is_own)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.client_name} ({t.job_title}) — TL: {t.lead_name}
                      </option>
                    ))}
                </select>
              )}
              <button
                onClick={handleCirculateSlot2}
                disabled={selectedSlot2Ids.length === 0 || (slot2Scope === 'own_team' && !targetTeamId)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#112240] disabled:opacity-40"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                {slot2Scope === 'other_clients'
                  ? `Claim ${selectedSlot2Ids.length} to ${primaryTeam?.client_name || 'My Team'}`
                  : `Circulate ${selectedSlot2Ids.length} to Selected TL`}
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-3">
                      <input
                        type="checkbox"
                        checked={slot2Leads.length > 0 && selectedSlot2Ids.length === slot2Leads.length}
                        onChange={(e) =>
                          setSelectedSlot2Ids(e.target.checked ? slot2Leads.map((l) => l.id) : [])
                        }
                      />
                    </th>
                    <th className="px-3 py-3">Candidate</th>
                    <th className="px-3 py-3">Previous Client & Role</th>
                    <th className="px-3 py-3">Language & City</th>
                    <th className="px-3 py-3">Noted Slot 2 Reason</th>
                    <th className="px-3 py-3">Circulations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slot2Leads.map((l) => (
                    <tr key={l.id} className="hover:bg-amber-50/30">
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selectedSlot2Ids.includes(l.id)}
                          onChange={(e) =>
                            setSelectedSlot2Ids((prev) =>
                              e.target.checked ? [...prev, l.id] : prev.filter((id) => id !== l.id)
                            )
                          }
                        />
                      </td>
                      <td onClick={() => setSelectedLeadId(l.id)} className="cursor-pointer px-3 py-2.5">
                        <p className="font-semibold text-[#0a192f]">{l.full_name}</p>
                        <p className="text-[11px] text-slate-500">{l.education}</p>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {l.client_name || l.team_name || 'Prior Pool'} {l.job_title ? `• ${l.job_title}` : ''}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
                          {l.preferred_language}
                        </span>{' '}
                        <span className="text-slate-500">• {l.city}</span>
                      </td>
                      <td className="px-3 py-2.5 font-medium text-amber-900">{l.slot2_reason || l.last_remark}</td>
                      <td className="px-3 py-2.5 text-slate-500">{l.circulation_count}x</td>
                    </tr>
                  ))}
                  {slot2Leads.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">
                        No Slot 2 candidates available in this view.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {circulations.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Recent Cross-Client Circulations</h3>
              <div className="space-y-2 text-xs">
                {circulations.slice(0, 10).map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <div>
                      <span className="font-bold text-[#0a192f]">{c.lead_name}</span>:{' '}
                      <span className="text-slate-600">
                        {c.from_client_name || c.from_team_name || 'Origin'} →{' '}
                        <span className="font-semibold text-blue-700">{c.to_client_name || c.to_team_name}</span>
                      </span>
                      <p className="text-[11px] text-amber-800">Reason: {c.reason_summary}</p>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      by {c.circulated_by_name} • {formatRelativeTime(c.circulated_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: CLIENT ROLES & JOB DESCRIPTIONS */}
      {activeTab === 'jobs' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <form onSubmit={handleCreateJob} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5">
            <div className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-blue-600" />
              <div>
                <h3 className="font-display text-sm font-bold text-[#0a192f]">Publish Role for {primaryTeam?.client_name || 'Your Client'}</h3>
                <p className="text-[11px] text-slate-500">Freelancers in your team pitch only your client's roles.</p>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Role Title *</label>
              <input required value={jobForm.title} onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })} placeholder="e.g. Paytm Field Sales Executive" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Department</label>
                <input value={jobForm.department} onChange={(e) => setJobForm({ ...jobForm, department: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">City / Region</label>
                <input value={jobForm.city} onChange={(e) => setJobForm({ ...jobForm, city: e.target.value })} placeholder="Pan India / Pune" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">CTC Range</label>
                <input value={jobForm.salary_range} onChange={(e) => setJobForm({ ...jobForm, salary_range: e.target.value })} placeholder="₹28,000 - ₹45,000 CTC" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Openings</label>
                <input type="number" min={1} value={jobForm.positions_total} onChange={(e) => setJobForm({ ...jobForm, positions_total: Number(e.target.value) })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Min Education</label>
                <select value={jobForm.min_education} onChange={(e) => setJobForm({ ...jobForm, min_education: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs">
                  <option>Graduate</option><option>12th Pass</option><option>Diploma</option><option>Any</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Required Languages</label>
              <div className="flex flex-wrap gap-1.5">
                {ROLE_LANGUAGES.map((l) => (
                  <button key={l} type="button" onClick={() => toggleJobLang(l)} className={`rounded-md px-2 py-1 text-[11px] font-semibold ${jobForm.required_languages.includes(l) ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{l}</button>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Role Description / JD *</label>
              <textarea required rows={4} value={jobForm.description} onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })} placeholder="Responsibilities, targets, work mode, payout cycle, eligibility..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            </div>
            <button type="submit" className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#112240]">
              <Briefcase className="h-4 w-4" /> Publish Role to My Freelancers
            </button>
          </form>

          <div className="space-y-4 xl:col-span-7">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Active Roles for {primaryTeam?.client_name || 'Your Client'} ({jobs.length})</h3>
              <div className="space-y-3">
                {jobs.map((j) => (
                  <div key={j.id} className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-bold text-[#0a192f]">{j.title}</p>
                        <p className="text-[11px] text-slate-500">{j.department} • {j.city} • {j.salary_range} • {j.positions_filled}/{j.positions_total} filled</p>
                        <div className="mt-1.5 flex flex-wrap gap-1">{j.required_languages.map((l) => <span key={l} className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">{l}</span>)}</div>
                      </div>
                      <select value={j.status} onChange={async (e) => { await portalApi.updateJob(j.id, { status: e.target.value as JobOpening['status'] }); loadAll(); }} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold">
                        <option value="open">Open</option><option value="paused">Paused</option><option value="closed">Closed</option>
                      </select>
                    </div>
                    {j.description && <p className="mt-2 line-clamp-3 rounded-lg bg-white p-2.5 text-[11px] text-slate-600 ring-1 ring-slate-100">{j.description}</p>}
                  </div>
                ))}
                {jobs.length === 0 && <p className="text-xs text-slate-500">No roles published yet. Create the first role above so freelancers can pitch candidates.</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: TEAM MEMBERS & 10/DAY QUOTAS */}
      {activeTab === 'team' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-4 space-y-4">
            <div className="flex items-center gap-2">
              <Target className="h-4 w-4 text-blue-600" />
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Team & 10/Day Quota Settings</h3>
            </div>
            <p className="text-xs text-slate-500">
              Configure daily team calls and per-recruiter daily lead allocation for{' '}
              <span className="font-semibold">{primaryTeam?.name}</span>.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Daily Team Calls</label>
                <input
                  type="number"
                  min={10}
                  value={teamTargetInput}
                  onChange={(e) => setTeamTargetInput(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Leads / Recruiter / Day</label>
                <input
                  type="number"
                  min={1}
                  value={quotaPerRecruiterInput}
                  onChange={(e) => setQuotaPerRecruiterInput(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>
            <button
              onClick={handleSaveTeamTarget}
              className="w-full rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#112240]"
            >
              Save Team Quota & Target
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-8">
            <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Team Recruiters & Daily Quotas</h3>
            <div className="space-y-3">
              {teamUsers.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 text-xs"
                >
                  <div>
                    <p className="font-bold text-[#0a192f]">{r.full_name}</p>
                    <p className="text-[11px] text-slate-500">
                      {r.email} • {r.languages.join(', ')}
                      {r.team_name ? ` • ${r.team_name}` : ''}
                      {r.region ? ` • ${r.region}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-slate-500">Region:</label>
                    <input
                      type="text"
                      defaultValue={r.region || ''}
                      placeholder="e.g. Maharashtra"
                      onBlur={async (e) => {
                        const val = e.target.value.trim();
                        if (val !== (r.region || '')) {
                          await portalApi.updateUser(r.id, { region: val });
                          showToast(`Updated region for ${r.full_name} to ${val || '—'}`);
                          loadAll();
                        }
                      }}
                      className="w-28 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                    />
                    <label className="text-[11px] text-slate-500">Leads/Day:</label>
                    <input
                      type="number"
                      defaultValue={r.daily_target}
                      onBlur={async (e) => {
                        const val = Number(e.target.value);
                        if (val > 0 && val !== r.daily_target) {
                          await portalApi.updateUser(r.id, { daily_target: val });
                          showToast(`Updated daily quota for ${r.full_name} to ${val}`);
                          loadAll();
                        }
                      }}
                      className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                    />
                    <button
                      onClick={async () => {
                        await portalApi.updateUser(r.id, { is_active: !r.is_active });
                        showToast(`${r.full_name} ${r.is_active ? 'paused' : 'activated'}`);
                        loadAll();
                      }}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                        r.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {r.is_active ? 'Active' : 'Inactive'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB: ATTENDANCE & WORK HOURS */}
      {activeTab === 'attendance' && (
        <WorkSessionsPanel
          data={workSessions}
          period={wsPeriod}
          onPeriodChange={setWsPeriod}
          onRefresh={loadWorkSessions}
          scopeLabel={primaryTeam?.name ? `Team: ${primaryTeam.name}` : 'Your team freelancers'}
        />
      )}

      <LeadDetailDrawer
        leadId={selectedLeadId}
        userRole="team_lead"
        jobs={jobs}
        onClose={() => setSelectedLeadId(null)}
        onUpdated={loadAll}
      />
    </DashboardShell>
  );
}
