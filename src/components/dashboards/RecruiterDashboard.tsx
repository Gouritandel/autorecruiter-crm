import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  Clock,
  Layers,
  LayoutDashboard,
  PhoneCall,
  Plus,
  Search,
  ShieldAlert,
  UserCheck,
  Users,
  Wallet,
  Eye,
  EyeOff,
  Flame,
  Megaphone,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { portalApi } from '../../services/dataProvider';
import {
  Announcement,
  CLASSIFICATION_LABELS,
  LEAD_STATUSES,
  type CandidateLead,
  type EarningsInsights,
  type FreelancerWorkspace,
  type FollowUp,
  type IncentiveType,
  type JobOpening,
  type LeadClassification,
  type LeadTransfer,
  type PortalNotification,
  type RecruiterEarning,
} from '../../types/portal';
import { DashboardShell, type NavItem } from '../layout/DashboardShell';
import { KpiCard } from '../common/KpiCard';
import { StatusBadge } from '../common/StatusBadge';
import { LeadDetailDrawer } from '../common/LeadDetailDrawer';
import { formatRelativeTime } from '../../utils/statusStyles';

const COMMON_LANGUAGES = ['English', 'Hindi', 'Marathi', 'Gujarati', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Punjabi'];
const CLASSIFICATIONS: LeadClassification[] = ['unclassified', 'interested', 'pending', 'rejected'];

function classificationBadgeClass(c: LeadClassification): string {
  if (c === 'interested') return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
  if (c === 'pending') return 'bg-amber-50 text-amber-800 ring-amber-200';
  if (c === 'rejected') return 'bg-rose-50 text-rose-700 ring-rose-200';
  return 'bg-slate-100 text-slate-600 ring-slate-200';
}

function incentiveLabel(type: IncentiveType): string {
  switch (type) {
    case 'shared_pool':
      return 'Shared Pool';
    case 'self_referral':
      return 'Self Referral';
    case 'cross_team_origin':
      return 'Cross-Team Origin';
    case 'cross_team_converting':
      return 'Cross-Team Convert';
    case 'login_bonus':
      return 'Daily Login';
    default:
      return 'Regular Lead';
  }
}

export function RecruiterDashboard() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('batch');
  const [workspace, setWorkspace] = useState<FreelancerWorkspace | null>(null);
  const [sharedPool, setSharedPool] = useState<CandidateLead[]>([]);
  const [jobs, setJobs] = useState<JobOpening[]>([]);
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [earnings, setEarnings] = useState<{
    items: RecruiterEarning[];
    summary: { pendingVestingTotal: number; pendingTotal: number; eligibleTotal: number; approvedTotal: number; paidTotal: number };
  }>({ items: [], summary: { pendingVestingTotal: 0, pendingTotal: 0, eligibleTotal: 0, approvedTotal: 0, paidTotal: 0 } });
  const [transfers, setTransfers] = useState<LeadTransfer[]>([]);
  const [insights, setInsights] = useState<EarningsInsights | null>(null);
  const [calcCounts, setCalcCounts] = useState({ regular: 4, sharedPool: 2, selfReferral: 1, crossTeam: 1, loginDays: 8 });
  const [transferTeams, setTransferTeams] = useState<
    Array<{ id: string; name: string; region: string; client_name: string; job_title: string }>
  >([]);

  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [viewBatch, setViewBatch] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [classificationFilter, setClassificationFilter] = useState('all');
  const [languageFilter, setLanguageFilter] = useState('all');
  const [callToast, setCallToast] = useState<string | null>(null);

  const [poolSearch, setPoolSearch] = useState('');
  const [poolLanguage, setPoolLanguage] = useState('all');
  const [poolCity, setPoolCity] = useState('all');
  const [poolRegion, setPoolRegion] = useState('all');
  const [claimingId, setClaimingId] = useState<string | null>(null);

  const [requestOpen, setRequestOpen] = useState(false);
  const [requestNote, setRequestNote] = useState('');
  const [requesting, setRequesting] = useState(false);

  const [refModalOpen, setRefModalOpen] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const [refConsent, setRefConsent] = useState(false);
  const [refForm, setRefForm] = useState({
    full_name: '',
    phone: '',
    email: '',
    education: '',
    city: '',
    preferred_language: user?.languages[0] || 'English',
    occupation: '',
    job_preference: '',
    region: '',
    job_opening_id: '',
    remark: '',
  });

  const [transferTarget, setTransferTarget] = useState<CandidateLead | null>(null);
  const [transferTeamId, setTransferTeamId] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [transferring, setTransferring] = useState(false);

  // PII protection: at most ONE revealed contact at a time, never persisted
  const [revealedContact, setRevealedContact] = useState<{ leadId: string; phone: string; email: string } | null>(null);
  const [contactBusy, setContactBusy] = useState(false);

  const loadAll = useCallback(async () => {
    const [ws, pool, jb, fu, nt, er, tr, teams, ins, ann] = await Promise.all([
      portalApi.getFreelancerWorkspace(),
      portalApi.getSharedPool({}),
      portalApi.getJobs(),
      portalApi.getFollowUps(),
      portalApi.getNotifications(),
      portalApi.getEarnings(),
      portalApi.getLeadTransfers(),
      portalApi.getTransferTeams(),
      portalApi.getEarningsInsights().catch(() => null),
      portalApi.getPendingAnnouncements().catch(() => [] as Announcement[]),
    ]);
    setWorkspace(ws);
    setSharedPool(pool);
    setJobs(jb);
    setFollowUps(fu);
    setNotifications(nt);
    setEarnings(er);
    setTransfers(tr);
    setTransferTeams(teams);
    setInsights(ins);
    setAnnouncements(ann);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Poll for new team-lead updates so popups appear without a manual refresh
  useEffect(() => {
    const timer = setInterval(() => {
      portalApi.getPendingAnnouncements().then(setAnnouncements).catch(() => undefined);
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  const handleAckAnnouncement = async (id: string) => {
    try {
      await portalApi.ackAnnouncement(id);
    } finally {
      setAnnouncements((prev) => prev.filter((a) => a.id !== id));
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      portalApi
        .getSharedPool({ language: poolLanguage, city: poolCity, region: poolRegion, search: poolSearch })
        .then(setSharedPool)
        .catch(() => undefined);
    }, 250);
    return () => clearTimeout(timer);
  }, [poolLanguage, poolCity, poolRegion, poolSearch]);

  // PII rule: revealed contact details are hidden on tab change and when the tab is hidden.
  // Page refresh/navigation resets React state automatically — nothing is persisted to storage.
  useEffect(() => {
    setRevealedContact(null);
  }, [activeTab]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) setRevealedContact(null);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Copy / print / right-click / drag / text-selection protection with suspicious-activity reporting.
  // NOTE: browser-level screenshot prevention is not technically possible; watermark + logging are the mitigations.
  useEffect(() => {
    const reported = new Set<string>();
    const report = (type: string, note: string) => {
      if (reported.has(type)) return;
      reported.add(type);
      portalApi.reportSecurityEvent(type, { page: 'freelancer-dashboard', note });
    };
    const prevent = (type: string, note: string) => (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      report(type, note);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'c') {
        e.preventDefault();
        e.stopPropagation();
        report('copy_attempt', 'Ctrl+C blocked');
      } else if (k === 'x') {
        e.preventDefault();
        e.stopPropagation();
        report('cut_attempt', 'Ctrl+X blocked');
      } else if (k === 'p') {
        e.preventDefault();
        e.stopPropagation();
        report('print_attempt', 'Ctrl+P blocked');
      } else if (k === 's') {
        e.preventDefault();
        e.stopPropagation();
        report('print_attempt', 'Ctrl+S download blocked');
      }
    };
    const inFormField = (e: Event) => {
      const t = e.target as HTMLElement | null;
      return Boolean(t && t.closest('input, textarea, [contenteditable="true"]'));
    };
    const onCopy = (e: Event) => {
      if (inFormField(e)) return;
      e.preventDefault();
      e.stopPropagation();
      report('copy_attempt', 'Copy blocked');
    };
    const onCut = (e: Event) => {
      if (inFormField(e)) return;
      e.preventDefault();
      e.stopPropagation();
      report('cut_attempt', 'Cut blocked');
    };
    const onDrag = prevent('drag_attempt', 'Drag-and-drop blocked');
    const onContext = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest('input, textarea')) return;
      e.preventDefault();
      e.stopPropagation();
      report('context_menu', 'Right-click blocked');
    };
    const onSelect = (e: Event) => {
      if (inFormField(e)) return;
      e.preventDefault();
      report('text_select_attempt', 'Text selection blocked');
    };
    const onBeforePrint = () => report('print_attempt', 'Print dialog opened');

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('copy', onCopy, true);
    document.addEventListener('cut', onCut, true);
    document.addEventListener('dragstart', onDrag, true);
    document.addEventListener('contextmenu', onContext, true);
    document.addEventListener('selectstart', onSelect, true);
    window.addEventListener('beforeprint', onBeforePrint);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('copy', onCopy, true);
      document.removeEventListener('cut', onCut, true);
      document.removeEventListener('dragstart', onDrag, true);
      document.removeEventListener('contextmenu', onContext, true);
      document.removeEventListener('selectstart', onSelect, true);
      window.removeEventListener('beforeprint', onBeforePrint);
    };
  }, []);

  const leads = useMemo(() => workspace?.leads || [], [workspace]);
  const claimedPoolLeads = useMemo(() => workspace?.poolLeads || [], [workspace]);
  const batches = useMemo(() => workspace?.batches || [], [workspace]);
  const pendingFollowUps = followUps.filter((f) => !f.is_completed);

  const activeBatch = useMemo(() => {
    return batches.find((b) => b.unlocked && b.processed < b.total) || null;
  }, [batches]);

  const displayBatchNumber = viewBatch ?? activeBatch?.batch_number ?? batches[batches.length - 1]?.batch_number ?? 0;
  const displayLeads = useMemo(
    () => leads.filter((l) => l.batch_number === displayBatchNumber).sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [leads, displayBatchNumber]
  );

  const filteredLeads = useMemo(() => {
    return displayLeads.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (classificationFilter !== 'all' && l.classification !== classificationFilter) return false;
      if (languageFilter !== 'all' && l.preferred_language.toLowerCase() !== languageFilter.toLowerCase()) return false;
      if (search) {
        const q = search.toLowerCase();
        return (
          l.full_name.toLowerCase().includes(q) ||
          l.city.toLowerCase().includes(q) ||
          l.education.toLowerCase().includes(q) ||
          l.phone.includes(q) ||
          l.preferred_language.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [displayLeads, statusFilter, classificationFilter, languageFilter, search]);

  const distinctLanguages = useMemo(
    () => Array.from(new Set([...leads, ...sharedPool].map((l) => l.preferred_language))).sort(),
    [leads, sharedPool]
  );
  const poolCities = useMemo(() => Array.from(new Set(sharedPool.map((l) => l.city).filter(Boolean))).sort(), [sharedPool]);
  const poolRegions = useMemo(() => Array.from(new Set(sharedPool.map((l) => l.region).filter(Boolean))).sort(), [sharedPool]);
  const myReferrals = useMemo(() => leads.filter((l) => l.lead_kind === 'self_referral' || l.slot === 'slot3_referral'), [leads]);

  const navItems: NavItem[] = [
    { id: 'batch', label: 'My 5-Lead Batches', icon: LayoutDashboard, badge: activeBatch ? `${activeBatch.processed}/${activeBatch.total}` : undefined },
    { id: 'pool', label: 'Shared Lead Pool', icon: Users, badge: sharedPool.length },
    { id: 'referrals', label: 'Referrals & Transfers', icon: ArrowLeftRight, badge: transfers.filter((t) => t.status === 'pending').length },
    { id: 'wallet', label: 'Wallet & Incentives', icon: Wallet, badge: earnings.items.length },
    { id: 'followups', label: 'Follow-up Calendar', icon: CalendarClock, badge: pendingFollowUps.length },
    { id: 'jobs', label: 'Job Preferences', icon: Briefcase, badge: jobs.filter((j) => j.status === 'open').length },
  ];

  const showToast = (msg: string) => {
    setCallToast(msg);
    setTimeout(() => setCallToast(null), 5000);
  };

  const handleQuickClickToCall = async (lead: CandidateLead) => {
    const res = await portalApi.logClickToCall(lead.id);
    showToast(`Dialing ${lead.full_name}`);
    setSelectedLeadId(lead.id);
    window.location.href = `tel:${res.phone.replace(/[^+\d]/g, '')}`;
    await loadAll();
  };

  const handleClaim = async (lead: CandidateLead) => {
    setClaimingId(lead.id);
    try {
      await portalApi.claimSharedLead(lead.id);
      showToast(`${lead.full_name} claimed exclusively. Previous call history is now in your workspace.`);
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setClaimingId(null);
    }
  };

  const handleRequestMore = async (e: React.FormEvent) => {
    e.preventDefault();
    setRequesting(true);
    try {
      await portalApi.requestMoreLeads(workspace?.batchSize || 5, requestNote);
      setRequestOpen(false);
      setRequestNote('');
      showToast('Lead request submitted for Team Lead approval.');
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setRequesting(false);
    }
  };

  const handleSubmitReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    setRefError(null);
    if (!refConsent) {
      setRefError('Candidate consent is required before submitting a referral.');
      return;
    }
    try {
      await portalApi.submitSlot3Referral({
        ...refForm,
        job_opening_id: refForm.job_opening_id || null,
        consent_given: true,
      });
      setRefModalOpen(false);
      setRefConsent(false);
      setRefForm({
        full_name: '',
        phone: '',
        email: '',
        education: '',
        city: '',
        preferred_language: user?.languages[0] || 'English',
        occupation: '',
        job_preference: '',
        region: '',
        job_opening_id: '',
        remark: '',
      });
      showToast('Referral submitted. It is eligible for the configured self-referral incentive after retention.');
      await loadAll();
    } catch (err) {
      setRefError((err as Error).message);
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !transferTeamId) return;
    setTransferring(true);
    try {
      await portalApi.transferLead(transferTarget.id, transferTeamId, transferNote);
      setTransferTarget(null);
      setTransferTeamId('');
      setTransferNote('');
      showToast('Transfer request sent to the destination team lead for approval.');
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setTransferring(false);
    }
  };

  const walletPending = earnings.summary.pendingTotal || earnings.summary.pendingVestingTotal;
  const incentiveAmounts = workspace?.incentiveAmounts;

  const handleRevealContact = async (leadId: string) => {
    const lead = [...leads, ...claimedPoolLeads, ...sharedPool].find((l) => l.id === leadId);
    if (lead && !lead.assigned_to) {
      showToast('Claim this lead before viewing contact details.');
      return;
    }
    setContactBusy(true);
    try {
      const res = await portalApi.revealLeadContact(leadId);
      // Single-visibility rule: revealing one contact hides any previously revealed one
      setRevealedContact({ leadId, phone: res.phone, email: res.email });
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setContactBusy(false);
    }
  };

  const handleHideContact = () => setRevealedContact(null);

  const renderContactChip = (lead: CandidateLead) => {
    const isRevealed = revealedContact?.leadId === lead.id;
    const revealedPhone = isRevealed ? revealedContact.phone : null;
    const revealedEmail = isRevealed ? revealedContact.email : null;
    const canReveal = Boolean(lead.assigned_to);
    const eyeButton = revealedPhone ? (
      <button
        type="button"
        onClick={handleHideContact}
        title="Hide contact details"
        className="rounded-md p-0.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700"
      >
        <EyeOff className="h-3.5 w-3.5" />
      </button>
    ) : (
      <button
        type="button"
        onClick={() => handleRevealContact(lead.id)}
        disabled={contactBusy || !canReveal}
        title={canReveal ? 'Reveal contact details (logged)' : 'Claim this lead to view contact'}
        className="rounded-md p-0.5 text-blue-500 transition hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Eye className="h-3.5 w-3.5" />
      </button>
    );
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span className="inline-flex items-center gap-1">
          <span className={`font-mono ${revealedPhone ? 'font-semibold text-[#0a192f]' : 'tracking-widest text-slate-400'}`}>
            {revealedPhone || '✕✕✕✕'}
          </span>
          {eyeButton}
        </span>
        {lead.email ? (
          <span className={`font-mono text-[11px] ${revealedEmail ? 'font-semibold text-[#0a192f]' : 'tracking-widest text-slate-400'}`}>
            {revealedEmail || '✕✕✕✕'}
          </span>
        ) : null}
      </span>
    );
  };

  const renderLeadCard = (lead: CandidateLead, locked = false) => (
    <div key={lead.id} className={`rounded-xl border bg-white p-4 shadow-xs ${locked ? 'border-slate-200 opacity-70' : 'border-slate-200'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button onClick={() => setSelectedLeadId(lead.id)} className="text-left font-display text-sm font-bold text-[#0a192f] hover:text-blue-700">
            {lead.full_name}
          </button>
          <p className="mt-0.5 text-xs text-slate-500">
            {renderContactChip(lead)} • {lead.city} • {lead.education || 'Education not specified'}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
            <span className={`rounded-full px-2 py-0.5 ring-1 ${classificationBadgeClass(lead.classification)}`}>
              {CLASSIFICATION_LABELS[lead.classification]}
            </span>
            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200">{lead.preferred_language}</span>
            {lead.batch_number > 0 && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 ring-1 ring-slate-200">Batch {lead.batch_number}</span>}
            {lead.lead_kind === 'shared_pool' && <span className="rounded-full bg-violet-50 px-2 py-0.5 text-violet-700 ring-1 ring-violet-200">Pool Claim</span>}
            {lead.do_not_contact && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700 ring-1 ring-rose-200">DNC</span>}
          </div>
        </div>
        <StatusBadge status={lead.status} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-4">
        <span>Occupation: {lead.occupation || '—'}</span>
        <span>Preference: {lead.job_preference || lead.job_title || '—'}</span>
        <span>Region: {lead.region || lead.city || '—'}</span>
        <span>Follow-up: {lead.next_follow_up_at ? new Date(lead.next_follow_up_at).toLocaleDateString('en-IN') : '—'}</span>
      </div>
      {lead.last_remark && <p className="mt-2 line-clamp-2 text-[11px] text-slate-500">Last note: {lead.last_remark}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          onClick={() => handleQuickClickToCall(lead)}
          disabled={locked}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
        >
          <PhoneCall className="h-3.5 w-3.5" /> Call
        </button>
        <button
          onClick={() => setSelectedLeadId(lead.id)}
          disabled={locked}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          Update Status
        </button>
        <button
          onClick={() => setSelectedLeadId(lead.id)}
          disabled={locked}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          Add Notes
        </button>
        <button
          onClick={() => setSelectedLeadId(lead.id)}
          disabled={locked}
          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-40"
        >
          <CalendarClock className="h-3.5 w-3.5" /> Interview
        </button>
        <button
          onClick={() => setSelectedLeadId(lead.id)}
          disabled={locked}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-40"
        >
          <Clock className="h-3.5 w-3.5" /> Follow-up
        </button>
        {!locked && lead.lead_kind !== 'shared_pool' && (
          <button
            onClick={() => {
              setTransferTarget(lead);
              setTransferTeamId('');
              setTransferNote('');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-[11px] font-semibold text-violet-700 hover:bg-violet-100"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" /> Transfer
          </button>
        )}
      </div>
    </div>
  );

  return (
    <DashboardShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      title="Freelancer Workspace"
      subtitle={`${user?.full_name} • ${user?.team_name || 'Assigned Team'} • Languages: ${user?.languages.join(', ') || '—'}`}
      notifications={notifications}
      onRefreshNotifications={loadAll}
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-900">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-blue-700" />
          <span>
            <span className="font-bold">Restricted candidate view:</span> You only see assigned leads, claimed pool leads, and your referrals. Bulk export is disabled.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-white px-3 py-1 font-semibold text-[#0a192f] ring-1 ring-blue-200">
            Today: {workspace?.dailyUsed ?? 0}/{workspace?.dailyLimit ?? 10} leads
          </span>
          <button
            onClick={() => setRequestOpen(true)}
            disabled={Boolean(workspace?.pendingRequest)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#112240] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {workspace?.pendingRequest ? 'Request Pending' : `Request +${workspace?.batchSize ?? 5} Leads`}
          </button>
          <button
            onClick={() => setRefModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50"
          >
            <Plus className="h-3.5 w-3.5" /> Add Referral
          </button>
        </div>
      </div>

      {callToast && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{callToast}</div>
      )}

      {activeTab === 'batch' && workspace && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <KpiCard label="Current Batch" value={activeBatch ? `${activeBatch.processed}/${activeBatch.total}` : 'Complete'} subtitle={activeBatch ? `Batch ${activeBatch.batch_number} unlocked` : 'All batches processed'} icon={Layers} accent="navy" progress={activeBatch ? (activeBatch.processed / Math.max(1, activeBatch.total)) * 100 : 100} />
            <KpiCard label="Daily Lead Usage" value={`${workspace.dailyUsed}/${workspace.dailyLimit}`} subtitle="Default 10 leads/day" icon={UserCheck} accent="blue" progress={(workspace.dailyUsed / Math.max(1, workspace.dailyLimit)) * 100} />
            <KpiCard label="Pending Follow-ups" value={pendingFollowUps.length} subtitle="Calls and reminders due" icon={CalendarClock} accent="amber" />
            <KpiCard label="Claimed Pool Leads" value={claimedPoolLeads.length} subtitle="Unlimited pool handling" icon={Users} accent="violet" />
            <KpiCard label="Wallet Balance" value={`₹${(walletPending + earnings.summary.eligibleTotal + earnings.summary.approvedTotal + earnings.summary.paidTotal).toLocaleString('en-IN')}`} subtitle={`₹${incentiveAmounts?.regular ?? 500} regular • ₹${incentiveAmounts?.sharedPool ?? 700} pool • ₹${incentiveAmounts?.selfReferral ?? 1000} referral`} icon={Wallet} accent="emerald" />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
            {batches.map((b) => (
              <button
                key={b.batch_number}
                onClick={() => b.unlocked && setViewBatch(b.batch_number)}
                disabled={!b.unlocked}
                className={`rounded-xl border p-4 text-left shadow-xs transition ${
                  displayBatchNumber === b.batch_number ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-200' : 'border-slate-200 bg-white hover:border-slate-300'
                } ${!b.unlocked ? 'opacity-60' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <p className="font-display text-sm font-bold text-[#0a192f]">Batch {b.batch_number}</p>
                  {!b.unlocked && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">Locked</span>}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {b.processed}/{b.total} processed • {b.unlocked ? 'Unlocked' : 'Finish previous batch'}
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div className="h-full rounded-full bg-blue-600" style={{ width: `${(b.processed / Math.max(1, b.total)) * 100}%` }} />
                </div>
              </button>
            ))}
            {batches.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-xs text-slate-500 md:col-span-2 xl:col-span-5">
                No assigned batches yet. Ask your Team Lead to distribute leads or request more leads after approval.
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search candidates..." className="rounded-lg border border-slate-200 py-1.5 pr-3 pl-8 text-xs focus:border-blue-600 focus:outline-none" />
              </div>
              <select value={classificationFilter} onChange={(e) => setClassificationFilter(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium">
                <option value="all">All Classifications</option>
                {CLASSIFICATIONS.map((c) => <option key={c} value={c}>{CLASSIFICATION_LABELS[c]}</option>)}
              </select>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium">
                <option value="all">All Statuses</option>
                {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={languageFilter} onChange={(e) => setLanguageFilter(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium">
                <option value="all">All Languages</option>
                {distinctLanguages.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>
            <span className="text-xs font-semibold text-slate-500">{filteredLeads.length} candidates in batch view</span>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {filteredLeads.map((lead) => renderLeadCard(lead, !lead.batch_unlocked && lead.lead_kind !== 'shared_pool'))}
            {filteredLeads.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-2">
                No candidates in this batch. Complete the current batch to unlock the next five leads.
              </div>
            )}
          </div>

          {claimedPoolLeads.length > 0 && (
            <div>
              <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Claimed Shared-Pool Leads ({claimedPoolLeads.length})</h3>
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">{claimedPoolLeads.map((lead) => renderLeadCard(lead))}</div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'pool' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0a192f]">Shared Lead Pool</h3>
                <p className="mt-1 text-xs text-slate-500">Claim leads exclusively across teams. Call history and consent status are visible before claiming.</p>
              </div>
              <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700">{sharedPool.length} available</span>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-5">
              <div className="relative md:col-span-2">
                <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input value={poolSearch} onChange={(e) => setPoolSearch(e.target.value)} placeholder="Search name, phone, city..." className="w-full rounded-lg border border-slate-200 py-2 pr-3 pl-8 text-xs focus:border-blue-600 focus:outline-none" />
              </div>
              <select value={poolLanguage} onChange={(e) => setPoolLanguage(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium"><option value="all">All Languages</option>{distinctLanguages.map((l) => <option key={l} value={l}>{l}</option>)}</select>
              <select value={poolCity} onChange={(e) => setPoolCity(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium"><option value="all">All Cities</option>{poolCities.map((c) => <option key={c} value={c}>{c}</option>)}</select>
              <select value={poolRegion} onChange={(e) => setPoolRegion(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium"><option value="all">All Regions</option>{poolRegions.map((r) => <option key={r} value={r}>{r}</option>)}</select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {sharedPool.map((lead) => (
              <div key={lead.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-sm font-bold text-[#0a192f]">{lead.full_name}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{renderContactChip(lead)} • {lead.city} • {lead.education}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200">{lead.preferred_language}</span>
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800 ring-1 ring-amber-200">{lead.call_count ?? 0} prior calls</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 ring-1 ring-slate-200">Pending {lead.pending_since ? formatRelativeTime(lead.pending_since) : ''}</span>
                    </div>
                  </div>
                  <StatusBadge status={lead.status} />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-4">
                  <span>Occupation: {lead.occupation || '—'}</span>
                  <span>Preference: {lead.job_preference || '—'}</span>
                  <span>Region: {lead.region || lead.city}</span>
                  <span>Origin: {lead.client_name || lead.team_name || 'Shared Pool'}</span>
                </div>
                {lead.last_remark && <p className="mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">History: {lead.last_remark}</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button onClick={() => handleClaim(lead)} disabled={claimingId === lead.id} className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#112240] disabled:opacity-50">
                    <CheckCircle2 className="h-3.5 w-3.5" /> {claimingId === lead.id ? 'Claiming...' : 'Claim Exclusively'}
                  </button>
                  <button onClick={() => setSelectedLeadId(lead.id)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">View Summary</button>
                </div>
              </div>
            ))}
            {sharedPool.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-2">No unclaimed pool leads match the current filters.</div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'referrals' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0a192f]">My Referrals</h3>
                <p className="mt-1 text-xs text-slate-500">Candidates you referred. Each conversion earns ₹{incentiveAmounts?.selfReferral ?? 1000} after the {workspace?.retentionDays ?? 60}-day retention period. If a referral isn't interested in your client, use "Transfer to Another Client" — on conversion you get 30% and the converting recruiter gets 70%.</p>
              </div>
              <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700">{myReferrals.length} referred</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {myReferrals.map((lead) => (
              <div key={lead.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-sm font-bold text-[#0a192f]">{lead.full_name}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{renderContactChip(lead)} • {lead.city} • {lead.education || '—'}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200">{lead.preferred_language}</span>
                      <span className={`rounded-full px-2 py-0.5 ring-1 ${classificationBadgeClass(lead.classification)}`}>{CLASSIFICATION_LABELS[lead.classification]}</span>
                      {lead.joined_company_at && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 ring-1 ring-emerald-200">Joined ✓</span>}
                    </div>
                  </div>
                  <StatusBadge status={lead.status} />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-4">
                  <span>Occupation: {lead.occupation || '—'}</span>
                  <span>Preference: {lead.job_preference || '—'}</span>
                  <span>Referred: {lead.created_at ? formatRelativeTime(lead.created_at) : '—'}</span>
                  <span>Client: {lead.client_name || '—'}</span>
                </div>
                {lead.last_remark && <p className="mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">Latest: {lead.last_remark}</p>}
                <div className="mt-4 flex justify-end">
                  <button
                    onClick={() => {
                      setTransferTarget(lead);
                      setTransferTeamId('');
                      setTransferNote('');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-[11px] font-semibold text-violet-700 hover:bg-violet-100"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" /> Transfer to Another Client
                  </button>
                </div>
              </div>
            ))}
            {myReferrals.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-2">No referrals yet. Use "Add Personal Referral" below to submit your first candidate.</div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5">
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Personal Referral</h3>
              <p className="mt-1 text-xs text-slate-500">Self-referral conversions earn ₹{incentiveAmounts?.selfReferral ?? 1000} after the configured retention period.</p>
              <button onClick={() => setRefModalOpen(true)} className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white"><Plus className="h-3.5 w-3.5" /> Add Personal Referral</button>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-7">
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Transfer Requests</h3>
              <div className="mt-3 space-y-2">
                {transfers.map((t) => (
                  <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <div>
                      <p className="font-semibold text-[#0a192f]">{t.lead_name} → {t.to_team_name}</p>
                      <p className="text-[11px] text-slate-500">{t.from_user_name} • {t.note || 'No note'} • {formatRelativeTime(t.created_at)}</p>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${t.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : t.status === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>{t.status}</span>
                  </div>
                ))}
                {transfers.length === 0 && <p className="text-xs text-slate-500">No transfer requests yet.</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'wallet' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <KpiCard label="Pending" value={`₹${walletPending.toLocaleString('en-IN')}`} subtitle="Awaiting retention period" icon={Clock} accent="amber" />
            <KpiCard label="Eligible" value={`₹${earnings.summary.eligibleTotal.toLocaleString('en-IN')}`} subtitle="Ready for approval" icon={CheckCircle2} accent="blue" />
            <KpiCard label="Approved" value={`₹${earnings.summary.approvedTotal.toLocaleString('en-IN')}`} subtitle="Payment approved" icon={UserCheck} accent="violet" />
            <KpiCard label="Paid" value={`₹${earnings.summary.paidTotal.toLocaleString('en-IN')}`} subtitle="Disbursed" icon={Wallet} accent="emerald" />
            <KpiCard label="Retention Rule" value={`${workspace?.retentionDays ?? 60}d`} subtitle={workspace?.incentivesEnabled === false ? 'Incentives paused by admin' : 'Configurable by admin'} icon={ShieldAlert} accent="navy" />
          </div>

          {workspace?.loginBonus?.enabled && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-400 to-rose-500 text-white shadow-sm">
                    <Flame className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#0a192f]">Daily Login Streak</h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Log in every day for {workspace.loginBonus.maxDays} days to earn ₹{workspace.loginBonus.amount.toLocaleString('en-IN')} each day — withdrawable after {workspace.loginBonus.retentionDays} days.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1">
                    {Array.from({ length: workspace.loginBonus.maxDays }).map((_, i) => {
                      const dayNum = i + 1;
                      const filled = workspace.loginBonus!.todayCredited ? dayNum <= workspace.loginBonus!.currentDay : dayNum < workspace.loginBonus!.currentDay;
                      const isToday = !workspace.loginBonus!.todayCredited && dayNum === workspace.loginBonus!.currentDay;
                      return (
                        <div
                          key={dayNum}
                          title={`Day ${dayNum}`}
                          className={`flex h-8 w-8 items-center justify-center rounded-lg text-[11px] font-bold ${
                            filled
                              ? 'bg-emerald-500 text-white'
                              : isToday
                                ? 'bg-[#4f46e5] text-white ring-2 ring-[#4f46e5]/30'
                                : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {dayNum}
                        </div>
                      );
                    })}
                  </div>
                  <div className="text-right">
                    {workspace.loginBonus.streakComplete ? (
                      <p className="text-sm font-bold text-emerald-700">Streak Complete 🎉</p>
                    ) : workspace.loginBonus.todayCredited ? (
                      <p className="text-sm font-bold text-emerald-700">Day {workspace.loginBonus.currentDay} credited today</p>
                    ) : (
                      <p className="text-sm font-bold text-[#0a192f]">Day {workspace.loginBonus.currentDay} ready — log in to claim</p>
                    )}
                    <p className="text-[11px] text-slate-500">Earned so far: ₹{workspace.loginBonus.totalEarned.toLocaleString('en-IN')}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {(() => {
            const amt = insights?.amounts ?? {
              regular: incentiveAmounts?.regular ?? 500,
              sharedPool: incentiveAmounts?.sharedPool ?? 700,
              selfReferral: incentiveAmounts?.selfReferral ?? 1000,
              crossTeamConverting: incentiveAmounts?.crossTeamTotal ?? 700,
              loginBonus: insights?.amounts?.loginBonus ?? incentiveAmounts?.loginBonus ?? 500,
              loginBonusDays: insights?.amounts?.loginBonusDays ?? incentiveAmounts?.loginBonusDays ?? 8,
              retentionDays: workspace?.retentionDays ?? 60,
              incentivesEnabled: workspace?.incentivesEnabled !== false,
            };
            const loginBonusAmt = amt.loginBonus ?? 500;
            const loginBonusDays = amt.loginBonusDays ?? 8;
            const monthlyEstimate =
              calcCounts.regular * amt.regular +
              calcCounts.sharedPool * amt.sharedPool +
              calcCounts.selfReferral * amt.selfReferral +
              calcCounts.crossTeam * amt.crossTeamConverting +
              calcCounts.loginDays * loginBonusAmt;
            const calcRows: Array<{ key: keyof typeof calcCounts; label: string; per: number; hint: string }> = [
              { key: 'regular', label: 'Regular leads', per: amt.regular, hint: 'Assigned batch leads' },
              { key: 'sharedPool', label: 'Shared pool claims', per: amt.sharedPool, hint: 'Claimed from pool' },
              { key: 'selfReferral', label: 'Self referrals', per: amt.selfReferral, hint: 'Your personal referrals' },
              { key: 'crossTeam', label: 'Cross-team conversions', per: amt.crossTeamConverting, hint: '70% converting share' },
              { key: 'loginDays', label: 'Daily login bonus', per: loginBonusAmt, hint: `Login ${loginBonusDays} days in a row` },
            ];
            return (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-display text-sm font-bold text-[#0a192f]">Earnings Calculator</h3>
                      <p className="mt-0.5 text-xs text-slate-500">Estimate monthly incentives from expected conversions</p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase ${amt.incentivesEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                      {amt.incentivesEnabled ? 'Incentives On' : 'Paused'}
                    </span>
                  </div>
                  <div className="mt-4 space-y-3">
                    {calcRows.map((row) => (
                      <div key={row.key} className="flex items-center gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-[#0a192f]">{row.label}</p>
                          <p className="text-[11px] text-slate-500">₹{row.per.toLocaleString('en-IN')} per conversion • {row.hint}</p>
                        </div>
                        <input
                          type="number"
                          min={0}
                          value={calcCounts[row.key]}
                          onChange={(e) => setCalcCounts((c) => ({ ...c, [row.key]: Math.max(0, Math.min(99, Number(e.target.value) || 0)) }))}
                          className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-sm font-bold text-[#0a192f] focus:border-[#4f46e5] focus:outline-none"
                        />
                        <span className="w-20 text-right text-xs font-semibold text-slate-600">₹{(calcCounts[row.key] * row.per).toLocaleString('en-IN')}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 flex items-center justify-between rounded-xl bg-gradient-to-r from-[#0a192f] to-[#4f46e5] px-4 py-3 text-white">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Estimated monthly earning</p>
                      <p className="font-display text-xl font-bold">₹{monthlyEstimate.toLocaleString('en-IN')}</p>
                    </div>
                    <p className="max-w-[45%] text-right text-[10px] leading-snug text-white/70">
                      Paid after {amt.retentionDays} days of employment per conversion. Pending → eligible → approved → paid.
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-display text-sm font-bold text-[#0a192f]">Team Leaderboard</h3>
                      <p className="mt-0.5 text-xs text-slate-500">Top earners in your team by total incentives</p>
                    </div>
                    <Users className="h-4 w-4 text-slate-400" />
                  </div>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase">
                        <tr><th className="pb-2 pr-2">#</th><th className="pb-2 pr-2">Freelancer</th><th className="pb-2 pr-2 text-right">Conversions</th><th className="pb-2 pr-2 text-right">Pending</th><th className="pb-2 pr-2 text-right">Eligible</th><th className="pb-2 pr-2 text-right">Paid</th><th className="pb-2 text-right">Total</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(insights?.leaderboard || []).map((row, idx) => (
                          <tr key={row.recruiter_id} className={row.is_me ? 'bg-blue-50/60 font-semibold' : 'hover:bg-slate-50'}>
                            <td className="py-2 pr-2">
                              <span className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${idx === 0 ? 'bg-amber-100 text-amber-800' : idx === 1 ? 'bg-slate-200 text-slate-700' : idx === 2 ? 'bg-orange-100 text-orange-800' : 'bg-slate-50 text-slate-500'}`}>{idx + 1}</span>
                            </td>
                            <td className="py-2 pr-2">
                              <p className="font-semibold text-[#0a192f]">{row.full_name}{row.is_me && <span className="ml-1.5 rounded bg-blue-100 px-1.5 py-0.5 text-[9px] font-bold text-blue-700">YOU</span>}</p>
                            </td>
                            <td className="py-2 pr-2 text-right text-slate-600">{row.conversions}</td>
                            <td className="py-2 pr-2 text-right text-amber-700">₹{row.pending.toLocaleString('en-IN')}</td>
                            <td className="py-2 pr-2 text-right text-blue-700">₹{row.eligible.toLocaleString('en-IN')}</td>
                            <td className="py-2 pr-2 text-right text-emerald-700">₹{row.paid.toLocaleString('en-IN')}</td>
                            <td className="py-2 text-right font-display font-bold text-[#0a192f]">₹{row.total.toLocaleString('en-IN')}</td>
                          </tr>
                        ))}
                        {(insights?.leaderboard || []).length === 0 && <tr><td colSpan={7} className="py-6 text-center text-slate-500">Leaderboard loads once teammates have incentive records.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                  <tr><th className="px-4 py-3">Candidate</th><th className="px-4 py-3">Incentive Type</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Tenure</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Updated</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {earnings.items.map((item) => {
                    const pct = Math.min(100, Math.round(((item.candidate_days_worked ?? 0) / Math.max(1, item.vesting_days_required)) * 100));
                    return (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3"><p className="font-semibold text-[#0a192f]">{item.lead_name}</p><p className="text-[11px] text-slate-500">{item.client_name} • {item.job_title}</p>{item.referred_by_name && <p className="text-[10px] font-semibold text-violet-600">Referred by {item.referred_by_name}</p>}</td>
                        <td className="px-4 py-3"><span className="rounded-full bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">{incentiveLabel(item.incentive_type)}</span></td>
                        <td className="px-4 py-3 font-display font-bold text-[#0a192f]">₹{item.amount}</td>
                        <td className="px-4 py-3"><div className="w-36"><div className="flex justify-between text-[10px]"><span>{item.candidate_days_worked ?? 0}d</span><span>{item.vesting_days_required}d</span></div><div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} /></div></div></td>
                        <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${item.status === 'paid' ? 'bg-emerald-100 text-emerald-800' : item.status === 'approved' ? 'bg-violet-100 text-violet-800' : item.status === 'eligible' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`}>{item.status.replace('_', ' ')}</span></td>
                        <td className="px-4 py-3 text-slate-500">{formatRelativeTime(item.paid_at || item.approved_at || item.created_at)}</td>
                      </tr>
                    );
                  })}
                  {earnings.items.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-slate-500">No incentive transactions yet. Join a referred or assigned candidate to start earning.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'followups' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="mb-4 font-display text-sm font-bold text-[#0a192f]">Follow-up Reminders ({followUps.length})</h3>
          <div className="space-y-3">
            {followUps.map((f) => (
              <div key={f.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-xs ${f.is_completed ? 'border-slate-100 bg-slate-50 opacity-70' : 'border-amber-200 bg-amber-50/30'}`}>
                <div>
                  <div className="flex items-center gap-2"><span className="font-bold text-[#0a192f]">{f.lead_name}</span><span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">{f.lead_language}</span></div>
                  <p className="mt-1 text-slate-600">{f.note}</p>
                  <p className="mt-1 text-[11px] text-slate-400">Scheduled: {new Date(f.scheduled_at).toLocaleString('en-IN')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => setSelectedLeadId(f.lead_id)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50">Open Lead</button>
                  {!f.is_completed && <button onClick={async () => { await portalApi.completeFollowUp(f.id); await loadAll(); }} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Mark Done</button>}
                </div>
              </div>
            ))}
            {followUps.length === 0 && <p className="text-xs text-slate-500">No follow-ups scheduled.</p>}
          </div>
        </div>
      )}

      {activeTab === 'jobs' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {jobs.filter((j) => j.status === 'open').map((j) => {
            const langMatch = j.required_languages.some((l) => user?.languages.some((ul) => ul.toLowerCase() === l.toLowerCase()));
            return (
              <div key={j.id} className={`rounded-xl border bg-white p-5 shadow-xs ${langMatch ? 'border-blue-200 ring-1 ring-blue-100' : 'border-slate-200'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-display text-sm font-bold text-[#0a192f]">{j.title}</p><p className="text-xs text-slate-500">{j.client_name} • {j.city}</p></div>
                  {langMatch && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">Language Match</span>}
                </div>
                <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <p><span className="font-semibold text-slate-700">Compensation:</span> {j.salary_range}</p>
                  <p><span className="font-semibold text-slate-700">Education:</span> {j.min_education}</p>
                  <p><span className="font-semibold text-slate-700">Openings:</span> {j.positions_total - j.positions_filled} remaining</p>
                </div>
                {j.description && <p className="mt-2 line-clamp-3 rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-600">{j.description}</p>}
                <div className="mt-3 flex flex-wrap gap-1">{j.required_languages.map((l) => <span key={l} className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">{l}</span>)}</div>
              </div>
            );
          })}
        </div>
      )}

      {requestOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#061020]/60 p-4 backdrop-blur-xs">
          <form onSubmit={handleRequestMore} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div><h3 className="font-display text-base font-bold text-[#0a192f]">Request More Leads</h3><p className="text-xs text-slate-500">Ask your Team Lead for an additional batch of {workspace?.batchSize ?? 5} leads.</p></div>
            <textarea value={requestNote} onChange={(e) => setRequestNote(e.target.value)} rows={3} placeholder="Reason or availability note (optional)" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setRequestOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button><button type="submit" disabled={requesting} className="rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">{requesting ? 'Submitting...' : 'Submit Request'}</button></div>
          </form>
        </div>
      )}

      {refModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#061020]/60 p-4 backdrop-blur-xs">
          <form onSubmit={handleSubmitReferral} className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div><h3 className="font-display text-base font-bold text-[#0a192f]">Add Personal Referral</h3><p className="text-xs text-slate-500">Referral incentive: ₹{incentiveAmounts?.selfReferral ?? 1000} after retention.</p></div>
            {refError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{refError}</div>}
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-slate-700">Candidate Name</label><input required value={refForm.full_name} onChange={(e) => setRefForm({ ...refForm, full_name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Phone</label><input required value={refForm.phone} onChange={(e) => setRefForm({ ...refForm, phone: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Email (optional)</label><input type="email" value={refForm.email} onChange={(e) => setRefForm({ ...refForm, email: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Language</label><select value={refForm.preferred_language} onChange={(e) => setRefForm({ ...refForm, preferred_language: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs">{COMMON_LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}</select></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Education</label><input value={refForm.education} onChange={(e) => setRefForm({ ...refForm, education: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">City</label><input value={refForm.city} onChange={(e) => setRefForm({ ...refForm, city: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Occupation</label><input value={refForm.occupation} onChange={(e) => setRefForm({ ...refForm, occupation: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Job Preference</label><input value={refForm.job_preference} onChange={(e) => setRefForm({ ...refForm, job_preference: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Region</label><input value={refForm.region} onChange={(e) => setRefForm({ ...refForm, region: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-slate-700">Job Opening</label><select value={refForm.job_opening_id} onChange={(e) => setRefForm({ ...refForm, job_opening_id: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">Team default opening</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title} ({j.client_name})</option>)}</select></div>
            </div>
            <div><label className="mb-1 block text-xs font-semibold text-slate-700">Note</label><input value={refForm.remark} onChange={(e) => setRefForm({ ...refForm, remark: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
            <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700"><input type="checkbox" checked={refConsent} onChange={(e) => setRefConsent(e.target.checked)} className="mt-0.5" /><span>I confirm the candidate consented to be contacted and referred.</span></label>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setRefModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button><button type="submit" className="rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white">Submit Referral</button></div>
          </form>
        </div>
      )}

      {transferTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#061020]/60 p-4 backdrop-blur-xs">
          <form onSubmit={handleTransfer} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div><h3 className="font-display text-base font-bold text-[#0a192f]">Transfer Candidate</h3><p className="text-xs text-slate-500">{transferTarget.full_name} • {transferTarget.preferred_language} • {transferTarget.city}</p></div>
            <div><label className="mb-1 block text-xs font-semibold text-slate-700">Destination Team</label><select required value={transferTeamId} onChange={(e) => setTransferTeamId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">Select team...</option>{transferTeams.map((t) => <option key={t.id} value={t.id}>{t.client_name} — {t.name} ({t.job_title})</option>)}</select></div>
            <div><label className="mb-1 block text-xs font-semibold text-slate-700">Note for Team Lead</label><textarea value={transferNote} onChange={(e) => setTransferNote(e.target.value)} rows={3} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setTransferTarget(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button><button type="submit" disabled={transferring} className="rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">{transferring ? 'Sending...' : 'Request Transfer'}</button></div>
          </form>
        </div>
      )}

      {announcements.length > 0 && (() => {
        const current = announcements[announcements.length - 1];
        return (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#061020]/70 p-4 backdrop-blur-sm">
            <div className="w-full max-w-md animate-scale-in overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
              <div className="relative bg-gradient-to-br from-[#0a192f] via-[#1e3a8a] to-[#4f46e5] px-6 pt-6 pb-8">
                <div className="pointer-events-none absolute -top-10 -right-10 h-32 w-32 rounded-full bg-violet-400/30 blur-2xl" />
                <div className="pointer-events-none absolute -bottom-12 -left-8 h-32 w-32 rounded-full bg-blue-400/30 blur-2xl" />
                <div className="relative flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/25 backdrop-blur">
                    <Megaphone className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 pt-0.5">
                    <p className="text-[10px] font-bold tracking-[0.14em] text-blue-200 uppercase">
                      Team Update{current.team_name ? ` • ${current.team_name}` : ''}
                    </p>
                    <h3 className="mt-1 font-display text-lg leading-snug font-bold text-white">{current.title}</h3>
                  </div>
                </div>
                <p className="relative mt-3 text-[11px] font-medium text-blue-100/90">
                  From {current.created_by_name} • {formatRelativeTime(current.created_at)}
                  {announcements.length > 1 && <span className="ml-2 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white">+{announcements.length - 1} more</span>}
                </p>
              </div>
              <div className="px-6 py-5">
                <p className="max-h-52 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{current.message}</p>
                <button
                  onClick={() => handleAckAnnouncement(current.id)}
                  className="mt-5 w-full rounded-xl bg-gradient-to-r from-[#0a192f] to-[#4f46e5] px-4 py-2.5 text-sm font-bold text-white shadow-md transition hover:opacity-90 active:scale-[0.99]"
                >
                  OK, Got It
                </button>
                <p className="mt-2.5 text-center text-[10px] font-medium text-slate-400">Please acknowledge this update to continue</p>
              </div>
            </div>
          </div>
        );
      })()}

      <FreelancerWatermark name={user?.full_name || ''} userId={user?.id || ''} />

      <LeadDetailDrawer
        leadId={selectedLeadId}
        userRole="recruiter"
        jobs={jobs}
        onClose={() => setSelectedLeadId(null)}
        onUpdated={loadAll}
        revealedPhone={revealedContact?.leadId === selectedLeadId ? revealedContact.phone : null}
        revealedEmail={revealedContact?.leadId === selectedLeadId ? revealedContact.email : null}
        onRevealContact={() => selectedLeadId && handleRevealContact(selectedLeadId)}
        onHideContact={handleHideContact}
        contactBusy={contactBusy}
      />
    </DashboardShell>
  );
}

function FreelancerWatermark({ name, userId }: { name: string; userId: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const stamp = `${name} • ID:${userId.slice(0, 8)} • ${now.toLocaleString('en-IN')}`;
  const tiles = Array.from({ length: 48 }, (_, i) => ({
    left: `${(i % 8) * 12.5}%`,
    top: `${Math.floor(i / 8) * 14}%`,
  }));
  return (
    <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden" aria-hidden="true">
      {tiles.map((pos, i) => (
        <span
          key={i}
          className="absolute whitespace-nowrap text-[11px] font-semibold text-[#0a192f]/[0.045]"
          style={{ left: pos.left, top: pos.top, transform: 'rotate(-18deg)' }}
        >
          {stamp}
        </span>
      ))}
    </div>
  );
}
