import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  LayoutDashboard,
  Lock,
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
  type FreelancerWorkspace,
  type FollowUp,
  type IncentiveType,
  type JobOpening,
  type LeadClassification,
  type PortalNotification,
  type RecruiterEarning,
  type Team,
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
      return 'Shared Pool Join';
    case 'self_referral':
      return 'Self Referral Join';
    case 'cross_team_origin':
      return 'Cross-Team Referral (You Referred)';
    case 'cross_team_converting':
      return 'Cross-Team Referral (You Closed)';
    case 'login_bonus':
      return 'Daily Login Bonus';
    default:
      return 'Regular Lead Join';
  }
}

export function RecruiterDashboard() {
  const { user } = useAuth();
  const TAB_KEY = 'reqra_recruiter_tab';
  const VALID_TABS = ['batch', 'pool', 'referrals', 'wallet', 'followups'];
  const [activeTab, setActiveTabState] = useState(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem(TAB_KEY) : null;
    return saved && VALID_TABS.includes(saved) ? saved : 'batch';
  });
  const setActiveTab = (id: string) => {
    setActiveTabState(id);
    try { localStorage.setItem(TAB_KEY, id); } catch { /* ignore */ }
  };
  const [workspace, setWorkspace] = useState<FreelancerWorkspace | null>(null);
  const [sharedPool, setSharedPool] = useState<CandidateLead[]>([]);
  const [jobs, setJobs] = useState<JobOpening[]>([]);
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [allAnnouncements, setAllAnnouncements] = useState<Announcement[]>([]);
  const [earnings, setEarnings] = useState<{
    items: RecruiterEarning[];
    summary: { pendingVestingTotal: number; pendingTotal: number; eligibleTotal: number; approvedTotal: number; paidTotal: number };
  }>({ items: [], summary: { pendingVestingTotal: 0, pendingTotal: 0, eligibleTotal: 0, approvedTotal: 0, paidTotal: 0 } });
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [followUpLeadId, setFollowUpLeadId] = useState<string | null>(null);
  const [drawerFocus, setDrawerFocus] = useState<'followup' | null>(null);
  const [drawerAction, setDrawerAction] = useState<'follow_up' | ''>('');
  const [viewBatch, setViewBatch] = useState<number | null>(null);
  const [viewReferrals, setViewReferrals] = useState(false);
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

  const [refModalOpen, setRefModalOpen] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const [refConsent, setRefConsent] = useState(false);
  const [refResume, setRefResume] = useState<File | null>(null);
  const [refResumeRequired, setRefResumeRequired] = useState(false);
  const [myTeam, setMyTeam] = useState<Team | null>(null);
  const [refForm, setRefForm] = useState({
    full_name: '',
    phone: '',
    email: '',
    education: '',
    city: '',
    preferred_language: user?.languages[0] || 'English',
    occupation: '',
    region: '',
    job_opening_id: '',
    remark: '',
  });

  // PII protection: at most ONE revealed contact at a time, never persisted
  const [revealedContact, setRevealedContact] = useState<{ leadId: string; phone: string; email: string } | null>(null);
  const [contactBusy, setContactBusy] = useState(false);

  const loadAll = useCallback(async () => {
    const [ws, pool, jb, fu, nt, er, ann, allAnn, myTeams] = await Promise.all([
      portalApi.getFreelancerWorkspace(),
      portalApi.getSharedPool({}),
      portalApi.getJobs(),
      portalApi.getFollowUps(),
      portalApi.getNotifications(),
      portalApi.getEarnings(),
      portalApi.getPendingAnnouncements().catch(() => [] as Announcement[]),
      portalApi.getActiveAnnouncements().catch(() => [] as Announcement[]),
      portalApi.getTeams().catch(() => []),
    ]);
    setWorkspace(ws);
    setSharedPool(pool);
    setJobs(jb);
    setFollowUps(fu);
    setNotifications(nt);
    setEarnings(er);
    setAnnouncements(ann);
    setAllAnnouncements(allAnn);
    setMyTeam(myTeams[0] ?? null);
    setRefResumeRequired(Boolean(myTeams[0]?.resume_required));
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Poll for new team-lead updates so popups appear without a manual refresh
  useEffect(() => {
    const timer = setInterval(() => {
      portalApi.getPendingAnnouncements().then(setAnnouncements).catch(() => undefined);
      portalApi.getActiveAnnouncements().then(setAllAnnouncements).catch(() => undefined);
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

  // Close any open modal/drawer when switching tabs
  useEffect(() => {
    setRefModalOpen(false);
    setSelectedLeadId(null);
    setDrawerAction('');
    setDrawerFocus(null);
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
  const referralLeads = useMemo(() => workspace?.referralLeads || [], [workspace]);
  const claimedPoolLeads = useMemo(() => workspace?.poolLeads || [], [workspace]);
  const batches = useMemo(() => workspace?.batches || [], [workspace]);
  const pendingFollowUps = followUps.filter((f) => !f.is_completed);

  const followUpCandidates = useMemo(() => {
    const terminal = new Set(['Joined', 'Selected', 'Offer Released', 'Rejected', 'Not Interested']);
    return [...leads, ...claimedPoolLeads, ...referralLeads]
      .filter((l) => !terminal.has(l.status) && (l.status === 'Follow-up' || Boolean(l.next_follow_up_at)))
      .sort((a, b) => (a.next_follow_up_at || '9999').localeCompare(b.next_follow_up_at || '9999') || a.full_name.localeCompare(b.full_name));
  }, [leads, claimedPoolLeads, referralLeads]);

  const activeBatch = useMemo(() => {
    return batches.find((b) => b.unlocked && b.processed < b.total) || null;
  }, [batches]);

  // Locked batches are hidden entirely — they appear only after the previous batch is finished
  const visibleBatches = useMemo(() => batches.filter((b) => b.unlocked), [batches]);

  const completedBatches = batches.filter(b => b.total > 0 && b.processed >= b.total).length;
  const [celebrate, setCelebrate] = useState(false);
  const previousCompleted = React.useRef<number | null>(null);
  useEffect(() => {
    if (!workspace) return;
    const previous = previousCompleted.current;
    previousCompleted.current = completedBatches;
    if (previous !== null && completedBatches > previous) {
      setCelebrate(true);
      const timer = window.setTimeout(() => setCelebrate(false), 3500);
      return () => window.clearTimeout(timer);
    }
  }, [workspace, completedBatches]);
  const displayBatchNumber =
    viewBatch && visibleBatches.some((b) => b.batch_number === viewBatch)
      ? viewBatch
      : activeBatch?.batch_number ?? visibleBatches[visibleBatches.length - 1]?.batch_number ?? 0;
  const displayLeads = useMemo(
    () => leads.filter((l) => l.batch_number === displayBatchNumber && l.batch_unlocked).sort((a, b) => a.full_name.localeCompare(b.full_name)),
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
  const myReferrals = useMemo(
    () => (referralLeads.length > 0 ? referralLeads : leads.filter((l) => l.lead_kind === 'self_referral' || l.slot === 'slot3_referral' || (l.referred_by && l.referred_by === user?.id))),
    [referralLeads, leads, user?.id]
  );
  const pendingReferrals = useMemo(() => workspace?.pendingReferralLeads || [], [workspace]);
  const referralsLocked = Boolean(workspace?.referralsLocked);

  const navItems: NavItem[] = [
    { id: 'batch', label: 'My Work', icon: LayoutDashboard, badge: activeBatch ? `${activeBatch.processed}/${activeBatch.total}` : undefined },
    { id: 'pool', label: 'Slot 2', icon: Users, badge: sharedPool.length },
    { id: 'referrals', label: 'Referrals', icon: Users, badge: myReferrals.length + pendingReferrals.length },
    { id: 'wallet', label: 'Wallet & Incentives', icon: Wallet, badge: earnings.items.length },
    { id: 'followups', label: 'Follow-up Calendar', icon: CalendarClock, badge: pendingFollowUps.length },
    { id: 'announcements', label: 'Announcements', icon: Megaphone, badge: announcements.length || undefined },
  ];

  const showToast = (msg: string) => {
    setCallToast(msg);
    setTimeout(() => setCallToast(null), 5000);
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

  const handleSubmitReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    setRefError(null);
    if (!refConsent) {
      setRefError('Candidate consent is required before submitting a referral.');
      return;
    }
    if (refResumeRequired && !refResume) {
      setRefError('Please upload the candidate resume (PDF/DOC/DOCX/JPG/PNG, max 10 MB).');
      return;
    }
    try {
      let resumeData: string | undefined;
      let resumeName: string | undefined;
      if (refResume) {
        if (refResume.size > 10 * 1024 * 1024) {
          setRefError('Resume must be 10 MB or smaller.');
          return;
        }
        resumeData = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Could not read the resume file'));
          reader.readAsDataURL(refResume);
        });
        resumeName = refResume.name;
      }
      await portalApi.submitSlot3Referral({
        ...refForm,
        job_opening_id: refForm.job_opening_id || null,
        consent_given: true,
        resume_data: resumeData,
        resume_name: resumeName,
      });
      setRefModalOpen(false);
      setRefConsent(false);
      setRefResume(null);
      setRefForm({
        full_name: '',
        phone: '',
        email: '',
        education: '',
        city: '',
        preferred_language: user?.languages[0] || 'English',
        occupation: '',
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

  const handleQuickFollowUp = async (lead: CandidateLead) => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    try {
      await portalApi.updateLeadStatus(lead.id, {
        status: 'Follow-up',
        remark: 'Follow-up scheduled',
        callOutcome: 'Follow-up',
        followUpAt: d.toISOString(),
        followUpNote: 'Follow-up scheduled',
      });
      showToast(`Follow-up set for ${lead.full_name} — tomorrow 10:00 AM.`);
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleFollowUpDone = async (lead: CandidateLead) => {
    try {
      await portalApi.updateLeadStatus(lead.id, {
        status: lead.status === 'Follow-up' ? 'Contacted' : lead.status,
        remark: 'Follow-up call completed',
        callOutcome: 'Follow-up Done',
        followUpAt: '',
      });
      showToast(`Follow-up marked done for ${lead.full_name}.`);
      await loadAll();
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const walletPending = earnings.summary.pendingTotal || earnings.summary.pendingVestingTotal;
  const incentiveAmounts = workspace?.incentiveAmounts;

  const handleRevealContact = async (leadId: string) => {
    const lead = [...leads, ...referralLeads, ...claimedPoolLeads, ...sharedPool].find((l) => l.id === leadId);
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
    <div className={`rounded-xl border bg-white p-4 shadow-xs ${locked ? 'border-slate-200 opacity-70' : 'border-slate-200'}`}>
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
            {lead.lead_kind === 'shared_pool' && <span className="rounded-full bg-violet-50 px-2 py-0.5 text-violet-700 ring-1 ring-violet-200">Slot 2</span>}
            {lead.do_not_contact && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700 ring-1 ring-rose-200">DNC</span>}
          </div>
        </div>
        <StatusBadge status={lead.status} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-4">
        <span>Occupation: {lead.occupation || '—'}</span>
        <span>Region: {lead.region || lead.city || '—'}</span>
        <span>Follow-up: {lead.next_follow_up_at ? new Date(lead.next_follow_up_at).toLocaleDateString('en-IN') : '—'}</span>
      </div>
      {lead.last_remark && <p className="mt-2 line-clamp-2 text-[11px] text-slate-500">Last note: {lead.last_remark}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          onClick={() => setSelectedLeadId(lead.id)}
          disabled={locked}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          Update
        </button>
        <button
          onClick={() => handleQuickFollowUp(lead)}
          disabled={locked}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-40"
        >
          <Clock className="h-3.5 w-3.5" /> Follow-up
        </button>
      </div>
    </div>
  );

  return (
    <DashboardShell
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      title="Freelancer Workspace"
      subtitle={`${user?.full_name} • ${user?.team_name || 'Assigned Team'} • ${user?.region ? `Region: ${user.region} • ` : ''}Languages: ${user?.languages.join(', ') || '—'}`}
      notifications={notifications}
      onRefreshNotifications={loadAll}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs text-blue-900">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-blue-700" />
          <span>
            <span className="font-bold">Restricted candidate view:</span> You only see assigned leads, claimed pool leads, and your referrals. Bulk export is disabled.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-white px-3 py-1 font-semibold text-[#0a192f] ring-1 ring-blue-200">
            Slots: {workspace?.slots.used ?? 0}/{workspace?.slots.capacity ?? 10}
            {(workspace?.slots.hidden ?? 0) > 0 && <span className="ml-1 font-normal text-slate-500">(+{workspace?.slots.hidden} stored)</span>}
          </span>
          <span className="rounded-full bg-white px-3 py-1 font-semibold text-[#0a192f] ring-1 ring-blue-200">
            Today: {workspace?.dailyUsed ?? 0}/{workspace?.dailyLimit ?? 10} leads
          </span>
          <button
            onClick={() => { setRefResume(null); setRefError(null); setRefModalOpen(true); }}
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
        <div className="space-y-4">
          {celebrate && <div className="nt-celebrate" role="status">🎉 Batch completed! Great work.<button onClick={() => setCelebrate(false)} aria-label="Dismiss celebration">×</button>{Array.from({length: 20}, (_, i) => <i key={i} style={{left: `${i*5}%`, animationDelay: `${i%5*0.09}s`, background: ['#a78bfa','#34d399','#fbbf24','#60a5fa'][i%4]}}/>)}</div>}

          {myTeam?.lead_name && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-2.5 text-xs">
              <span className="font-bold text-[#0a192f]">Team Lead: {myTeam.lead_name}</span>
              {myTeam.lead_phone && (
                <a href={`tel:${myTeam.lead_phone}`} className="font-semibold text-blue-700 hover:underline">{myTeam.lead_phone}</a>
              )}
              {myTeam.lead_email && (
                <a href={`mailto:${myTeam.lead_email}`} className="font-semibold text-blue-700 hover:underline">{myTeam.lead_email}</a>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
            {visibleBatches.map((b) => (
              <button
                key={b.batch_number}
                onClick={() => { setViewBatch(b.batch_number); setViewReferrals(false); }}
                className={`rounded-xl border p-4 text-left shadow-xs transition ${
                  displayBatchNumber === b.batch_number ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-200' : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <p className="font-display text-sm font-bold text-[#0a192f]">Batch {b.batch_number}</p>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {b.processed}/{b.total} processed
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div className="h-full rounded-full bg-blue-600" style={{ width: `${(b.processed / Math.max(1, b.total)) * 100}%` }} />
                </div>
              </button>
            ))}
            {(myReferrals.length > 0 || pendingReferrals.length > 0 || referralsLocked) && (
              <button
                onClick={() => setViewReferrals(true)}
                className={`rounded-xl border p-4 text-left shadow-xs transition ${
                  viewReferrals ? 'border-violet-600 bg-violet-50/70 ring-1 ring-violet-200' : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <p className="font-display text-sm font-bold text-[#0a192f]">Referral</p>
                  {referralsLocked && <Lock className="h-3.5 w-3.5 text-slate-400" />}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {myReferrals.length} to contact{pendingReferrals.length > 0 ? ` • ${pendingReferrals.length} pending` : ''}
                </p>
              </button>
            )}
            {visibleBatches.length === 0 && !viewReferrals && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-xs text-slate-500 md:col-span-2 xl:col-span-5">
                {batches.length > 0 ? 'Finish the current batch to reveal the next one.' : 'No assigned batches yet. Ask your Team Lead to assign leads.'}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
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
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-500">
              <span>{filteredLeads.length} candidates</span>
              <span>Batch {activeBatch ? `${activeBatch.processed}/${activeBatch.total}` : '—'}</span>
              <span>Today {workspace.dailyUsed}/{workspace.dailyLimit}</span>
              <span>Follow-ups {pendingFollowUps.length}</span>
              <span>Slot2 {claimedPoolLeads.length}</span>
              <span className="text-emerald-700">₹{(walletPending + earnings.summary.eligibleTotal + earnings.summary.approvedTotal + earnings.summary.paidTotal).toLocaleString('en-IN')}</span>
            </div>
          </div>

          {viewReferrals ? (
            <div className="space-y-4">
              {referralsLocked && (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-medium text-slate-500">
                  <Lock className="h-4 w-4 shrink-0" /> Approved referrals unlock after you finish your current batches.
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {myReferrals
                  .filter((l) => {
                    if (!search) return true;
                    const q = search.toLowerCase();
                    return l.full_name.toLowerCase().includes(q) || l.city.toLowerCase().includes(q) || l.phone.includes(q);
                  })
                  .map((lead) => renderLeadCard(lead))}
                {pendingReferrals.map((lead) => (
                  <div key={lead.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4 shadow-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="opacity-60">
                        <p className="font-display text-sm font-bold text-slate-500">{lead.full_name}</p>
                        <p className="mt-0.5 text-xs text-slate-400">{lead.city} • {lead.education || '—'}</p>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-[10px] font-bold text-slate-600 ring-1 ring-slate-300">
                        <Lock className="h-3 w-3" /> Pending TL Approval
                      </span>
                    </div>
                    <p className="mt-3 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-medium text-slate-500">
                      <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      Locked until your Team Lead approves — after approval you can update this candidate.
                    </p>
                  </div>
                ))}
                {myReferrals.length === 0 && pendingReferrals.length === 0 && (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-3">
                    {referralsLocked ? 'Finish your batches to unlock approved referrals.' : 'No referrals yet. Use "Add Personal Referral" to submit a candidate.'}
                  </div>
                )}
              </div>
            </div>
          ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredLeads.map((lead) => renderLeadCard(lead))}
            {filteredLeads.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-3">
                No candidates in this batch yet.
              </div>
            )}
          </div>
          )}

          {claimedPoolLeads.length > 0 && (
            <div>
              <h3 className="mb-3 font-display text-sm font-bold text-[#0a192f]">Claimed Slot 2 Leads ({claimedPoolLeads.length})</h3>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">{claimedPoolLeads.map((lead) => renderLeadCard(lead))}</div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'pool' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0a192f]">Slot 2</h3>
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

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
            {sharedPool.map((lead) => (
              <div key={lead.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-sm font-bold text-[#0a192f]">{lead.full_name}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{renderContactChip(lead)} • {lead.city} • {lead.education}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200">{lead.preferred_language}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 ring-1 ring-slate-200">Pending {lead.pending_since ? formatRelativeTime(lead.pending_since) : ''}</span>
                    </div>
                  </div>
                  <StatusBadge status={lead.status} />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-4">
                  <span>Occupation: {lead.occupation || '—'}</span>
                  <span>Region: {lead.region || lead.city}</span>
                  <span>Origin: {lead.client_name || lead.team_name || 'Slot 2'}</span>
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
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-3">No unclaimed Slot 2 leads match the current filters.</div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'referrals' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0a192f]">My Referrals</h3>
                <p className="mt-1 text-xs text-slate-500">Candidates you referred. Conversion pays ₹{incentiveAmounts?.selfReferral ?? 1000} after the {workspace?.retentionDays ?? 60}-day clause.</p>
              </div>
              <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700">{myReferrals.length + pendingReferrals.length} referred</span>
            </div>
          </div>

          {jobs.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Open Roles &amp; Job Descriptions</h3>
              <p className="mt-1 text-xs text-slate-500">Roles posted by your Team Lead — refer candidates who match these JDs.</p>
              <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
                {jobs.map((j) => (
                  <details key={j.id} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                    <summary className="cursor-pointer text-xs font-bold text-[#0a192f]">
                      {j.title}{j.client_name ? ` • ${j.client_name}` : ''}
                      <span className="ml-2 font-normal text-slate-400">{j.city}{j.department ? ` • ${j.department}` : ''}</span>
                    </summary>
                    <div className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-[11px] leading-relaxed text-slate-600 ring-1 ring-slate-100">
                      {j.description || 'No JD posted yet.'}
                    </div>
                  </details>
                ))}
              </div>
            </div>
          )}

          {referralsLocked && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-blue-800">
              Complete your current batches (Batch 1, Batch 2…) to unlock approved referrals. Pending referrals below are still awaiting Team Lead approval.
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
            {pendingReferrals.map((lead) => (
              <div key={lead.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="opacity-60">
                    <p className="font-display text-sm font-bold text-slate-500">{lead.full_name}</p>
                    <p className="mt-0.5 text-xs text-slate-400">{lead.city} • {lead.education || '—'}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-slate-500">{lead.preferred_language}</span>
                      <span className={`rounded-full px-2 py-0.5 ring-1 ${classificationBadgeClass(lead.classification)}`}>{CLASSIFICATION_LABELS[lead.classification]}</span>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-[10px] font-bold text-slate-600 ring-1 ring-slate-300">
                    <Lock className="h-3 w-3" /> Pending TL Approval
                  </span>
                </div>
                <p className="mt-3 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-medium text-slate-500">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  Locked until your Team Lead approves — after approval you can update this candidate{lead.created_at ? ` (submitted ${formatRelativeTime(lead.created_at)})` : ''}.
                </p>
              </div>
            ))}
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
                  <span>Referred: {lead.created_at ? formatRelativeTime(lead.created_at) : '—'}</span>
                  <span>Client: {lead.client_name || '—'}</span>
                </div>
                {lead.last_remark && <p className="mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">Latest: {lead.last_remark}</p>}
                <div className="mt-3 flex gap-2">
                  <button onClick={() => setSelectedLeadId(lead.id)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">Update</button>
                  <button onClick={() => handleQuickFollowUp(lead)} className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"><Clock className="h-3 w-3" /> Follow-up</button>
                </div>
              </div>
            ))}
            {myReferrals.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-3">No referrals yet. Use "Add Personal Referral" below to submit your first candidate.</div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="font-display text-sm font-bold text-[#0a192f]">Personal Referral</h3>
            <p className="mt-1 text-xs text-slate-500">Self-referral conversions earn ₹{incentiveAmounts?.selfReferral ?? 1000} after the configured retention period.</p>
            <button onClick={() => { setRefResume(null); setRefError(null); setRefModalOpen(true); }} className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white"><Plus className="h-3.5 w-3.5" /> Add Personal Referral</button>
          </div>
        </div>
      )}

      {activeTab === 'wallet' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Pending" value={`₹${walletPending.toLocaleString('en-IN')}`} subtitle={`Waiting for ${workspace?.retentionDays ?? 60}-day retention`} icon={Clock} accent="amber" />
            <KpiCard label="Eligible" value={`₹${earnings.summary.eligibleTotal.toLocaleString('en-IN')}`} subtitle="60-day clause met — ready for payout" icon={CheckCircle2} accent="blue" />
            <KpiCard label="Approved" value={`₹${earnings.summary.approvedTotal.toLocaleString('en-IN')}`} subtitle="Approved for month-end payout" icon={UserCheck} accent="violet" />
            <KpiCard label="Paid" value={`₹${earnings.summary.paidTotal.toLocaleString('en-IN')}`} subtitle="Disbursed to you" icon={Wallet} accent="emerald" />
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

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="font-display text-sm font-bold text-[#0a192f]">How You Get Paid</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="font-bold text-[#0a192f]">1. Mark the candidate</p>
                <p className="mt-1 text-slate-500">When you mark a lead as <span className="font-semibold">Joined</span>, the incentive is recorded automatically — ₹{incentiveAmounts?.regular ?? 500} regular • ₹{incentiveAmounts?.sharedPool ?? 700} pool • ₹{incentiveAmounts?.selfReferral ?? 1000} referral.</p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="font-bold text-[#0a192f]">2. Wait {workspace?.retentionDays ?? 60} days</p>
                <p className="mt-1 text-slate-500">The candidate must complete {workspace?.retentionDays ?? 60} days at the company. Until then it stays <span className="font-semibold text-amber-700">Pending</span>.</p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="font-bold text-[#0a192f]">3. Becomes Eligible</p>
                <p className="mt-1 text-slate-500">After {workspace?.retentionDays ?? 60} days it moves to <span className="font-semibold text-blue-700">Eligible</span> automatically — ready for payout.</p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="font-bold text-[#0a192f]">4. Month-end payout</p>
                <p className="mt-1 text-slate-500">Approved and paid out by your Team Lead at month end. Track every earning in the table below.</p>
              </div>
            </div>
            {workspace?.incentivesEnabled === false && (
              <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">Incentives are currently paused by the admin.</p>
            )}
          </div>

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
                        <td className="px-4 py-3"><span className="rounded-full bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">{incentiveLabel(item.incentive_type)}</span>{item.notes && <p className="mt-1 max-w-56 text-[10px] leading-snug text-slate-400">{item.notes}</p>}</td>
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
        <div className="space-y-4">
          {followUpLeadId && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <span className="font-semibold">
                Follow-ups for {followUps.find((f) => f.lead_id === followUpLeadId)?.lead_name || [...leads, ...referralLeads, ...claimedPoolLeads].find((l) => l.id === followUpLeadId)?.full_name || 'selected candidate'}
              </span>
              <button onClick={() => setFollowUpLeadId(null)} className="font-semibold text-amber-700 underline hover:text-amber-900">Show all</button>
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="mb-1 font-display text-sm font-bold text-[#0a192f]">Candidates Needing Follow-up ({followUpCandidates.length})</h3>
          <p className="mb-4 text-xs text-slate-500">Candidates marked “Follow-up” or with a scheduled next follow-up date are listed first.</p>
          <div className="space-y-3">
            {followUpCandidates.map((lead) => (
              <div key={lead.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-xs ${lead.id === followUpLeadId ? 'border-amber-300 bg-amber-50/60 ring-2 ring-amber-300' : 'border-slate-200 bg-white'}`}>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => setSelectedLeadId(lead.id)} className="font-bold text-[#0a192f] hover:text-blue-700">{lead.full_name}</button>
                    <StatusBadge status={lead.status} />
                    {(lead.status === 'Follow-up' || lead.next_follow_up_at) && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">Follow-up needed</span>
                    )}
                  </div>
                  <p className="mt-1 text-slate-500">{renderContactChip(lead)} • {lead.city} • {lead.preferred_language}</p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {lead.next_follow_up_at ? `Next follow-up: ${new Date(lead.next_follow_up_at).toLocaleString('en-IN')}` : 'No follow-up date set'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => handleFollowUpDone(lead)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Mark Done
                  </button>
                  <button onClick={() => { setDrawerAction('follow_up'); setDrawerFocus('followup'); setSelectedLeadId(lead.id); }} className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 font-semibold text-blue-700 hover:bg-blue-100">
                    Reschedule
                  </button>
                </div>
              </div>
            ))}
            {followUpCandidates.length === 0 && <p className="text-xs text-slate-500">No candidates need follow-up right now.</p>}
          </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="mb-4 font-display text-sm font-bold text-[#0a192f]">Follow-up Reminders ({followUps.length})</h3>
          <div className="space-y-3">
            {followUps.map((f) => (
              <div key={f.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-xs ${f.is_completed ? 'border-slate-100 bg-slate-50 opacity-70' : 'border-amber-200 bg-amber-50/30'} ${f.lead_id === followUpLeadId ? 'ring-2 ring-amber-400' : ''}`}>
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
            {followUpLeadId && !followUps.some((f) => f.lead_id === followUpLeadId) && (
              <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500">
                No follow-up scheduled for this candidate yet. Open the lead from My Work and use “Schedule Follow-up” in the drawer to create one.
              </p>
            )}
          </div>
          </div>
        </div>
      )}

      {activeTab === 'announcements' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-amber-600" />
            <div>
              <h3 className="font-display text-sm font-bold text-[#0a192f]">Team Announcements</h3>
              <p className="text-[11px] text-slate-500">All announcements from your Team Lead and Admin — they stay here permanently.</p>
            </div>
          </div>
          <div className="space-y-3">
            {allAnnouncements.map((a) => {
              const isNew = announcements.some((p) => p.id === a.id);
              return (
                <div key={a.id} className={`rounded-xl border p-4 text-xs ${isNew ? 'border-blue-300 bg-blue-50/50' : 'border-slate-200 bg-white'}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#0a192f]">{a.title}</span>
                      {isNew && <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">New</span>}
                    </div>
                    <span className="text-[11px] text-slate-400">{formatRelativeTime(a.created_at)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-slate-600">{a.message}</p>
                  <p className="mt-2 text-[11px] font-medium text-slate-400">
                    From {a.created_by_name}{a.team_name ? ` • ${a.team_name}` : ''}
                  </p>
                  {isNew && (
                    <button
                      onClick={() => handleAckAnnouncement(a.id)}
                      className="mt-3 rounded-lg bg-[#0a192f] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#16294d]"
                    >
                      Mark as Read
                    </button>
                  )}
                </div>
              );
            })}
            {allAnnouncements.length === 0 && (
              <p className="py-10 text-center text-xs text-slate-500">No announcements yet. Updates from your Team Lead will appear here.</p>
            )}
          </div>
        </div>
      )}

      {refModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-[#061020]/60 p-4 backdrop-blur-xs" onClick={() => setRefModalOpen(false)}>
          <form onSubmit={handleSubmitReferral} onClick={(e) => e.stopPropagation()} className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div><h3 className="font-display text-base font-bold text-[#0a192f]">Add Personal Referral</h3><p className="text-xs text-slate-500">Referral incentive: ₹{incentiveAmounts?.selfReferral ?? 1000} after retention.</p></div>
            {refError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{refError}</div>}
            {(() => {
              const jdJob = jobs.find((j) => j.id === refForm.job_opening_id) || jobs[0];
              if (!jdJob) return null;
              return (
                <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-blue-700">Job Description — {jdJob.title}{jdJob.client_name ? ` • ${jdJob.client_name}` : ''}</p>
                  <div className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white p-2.5 text-[11px] leading-relaxed text-slate-600 ring-1 ring-slate-100">
                    {jdJob.description || 'No JD posted yet — refer against the role title above.'}
                  </div>
                </div>
              );
            })()}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Candidate Name</label><input required value={refForm.full_name} onChange={(e) => setRefForm({ ...refForm, full_name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Phone</label><input required value={refForm.phone} onChange={(e) => setRefForm({ ...refForm, phone: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Email *</label><input required type="email" value={refForm.email} onChange={(e) => setRefForm({ ...refForm, email: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Language</label><select value={refForm.preferred_language} onChange={(e) => setRefForm({ ...refForm, preferred_language: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs">{COMMON_LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}</select></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Education</label><input value={refForm.education} onChange={(e) => setRefForm({ ...refForm, education: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">City</label><input value={refForm.city} onChange={(e) => setRefForm({ ...refForm, city: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Occupation</label><input value={refForm.occupation} onChange={(e) => setRefForm({ ...refForm, occupation: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Region</label><input value={refForm.region} onChange={(e) => setRefForm({ ...refForm, region: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-slate-700">Job Opening</label><select value={refForm.job_opening_id} onChange={(e) => setRefForm({ ...refForm, job_opening_id: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">Team default opening</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title} ({j.client_name})</option>)}</select></div>
            </div>
            <div><label className="mb-1 block text-xs font-semibold text-slate-700">Note</label><input value={refForm.remark} onChange={(e) => setRefForm({ ...refForm, remark: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" /></div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Candidate Resume {refResumeRequired && '*'} <span className="font-normal text-slate-400">(PDF/DOC/DOCX/JPG/PNG, max 10 MB{refResumeRequired ? '' : ', optional'})</span></label>
              <input
                required={refResumeRequired}
                type="file"
                accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  if (f && f.size > 10 * 1024 * 1024) {
                    setRefError('Resume must be 10 MB or smaller.');
                    e.target.value = '';
                    setRefResume(null);
                    return;
                  }
                  setRefError(null);
                  setRefResume(f);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-slate-700"
              />
              {refResume && <p className="mt-1 text-[11px] text-emerald-700">Attached: {refResume.name} ({(refResume.size / 1024 / 1024).toFixed(2)} MB)</p>}
            </div>
            <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700"><input type="checkbox" checked={refConsent} onChange={(e) => setRefConsent(e.target.checked)} className="mt-0.5" /><span>I confirm the candidate consented to be contacted and referred.</span></label>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setRefModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button><button type="submit" className="rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white">Submit Referral</button></div>
          </form>
        </div>
      )}

      {announcements.length > 0 && (() => {
        const current = announcements[announcements.length - 1];
        return (
          <div className="fixed inset-0 z-[100] flex items-start justify-center bg-[#061020]/70 p-4 backdrop-blur-sm">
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
        onClose={() => {
          setSelectedLeadId(null);
          setDrawerFocus(null);
          setDrawerAction('');
        }}
        focusSection={drawerFocus}
        initialAction={drawerAction || undefined}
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
