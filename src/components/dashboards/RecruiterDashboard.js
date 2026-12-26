import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, CalendarClock, CheckCircle2, Clock, LayoutDashboard, Lock, Plus, Search, ShieldAlert, UserCheck, Users, Wallet, Eye, EyeOff, Flame, Megaphone, } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { portalApi } from '../../services/dataProvider';
import { CLASSIFICATION_LABELS } from '../../types/portal';
import { DashboardShell } from '../layout/DashboardShell';
import { KpiCard } from '../common/KpiCard';
import { StatusBadge } from '../common/StatusBadge';
import { LeadDetailDrawer } from '../common/LeadDetailDrawer';
import { formatRelativeTime } from '../../utils/statusStyles';
const COMMON_LANGUAGES = ['English', 'Hindi', 'Marathi', 'Gujarati', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Punjabi'];
const CLASSIFICATIONS = ['unclassified', 'interested', 'pending', 'rejected'];
function classificationBadgeClass(c) {
    if (c === 'interested')
        return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
    if (c === 'pending')
        return 'bg-amber-50 text-amber-800 ring-amber-200';
    if (c === 'rejected')
        return 'bg-rose-50 text-rose-700 ring-rose-200';
    return 'bg-slate-100 text-slate-600 ring-slate-200';
}
function incentiveLabel(type) {
    switch (type) {
        case 'shared_pool':
            return 'Slot 2 Conversion';
        case 'self_referral':
            return 'Referral Conversion';
        case 'cross_team_origin':
            return 'Cross-Team Referral (You Referred)';
        case 'cross_team_converting':
            return 'Cross-Team Referral (You Closed)';
        case 'login_bonus':
            return 'Login Streak + Conversion Reward';
        default:
            return 'Fresh Lead Conversion';
    }
}
export function RecruiterDashboard() {
    const { user } = useAuth();
    const TAB_KEY = 'reqra_recruiter_tab';
    const VALID_TABS = ['batch', 'pool', 'jds', 'referrals', 'wallet', 'followups'];
    const [activeTab, setActiveTabState] = useState(() => {
        const saved = typeof window !== 'undefined' ? localStorage.getItem(TAB_KEY) : null;
        return saved && VALID_TABS.includes(saved) ? saved : 'batch';
    });
    const setActiveTab = (id) => {
        setActiveTabState(id);
        try {
            localStorage.setItem(TAB_KEY, id);
        }
        catch { /* ignore */ }
    };
    const [workspace, setWorkspace] = useState(null);
    const [sharedPool, setSharedPool] = useState([]);
    const [jobs, setJobs] = useState([]);
    const [followUps, setFollowUps] = useState([]);
    const [notifications, setNotifications] = useState([]);
    const [announcements, setAnnouncements] = useState([]);
    const [allAnnouncements, setAllAnnouncements] = useState([]);
    const [earnings, setEarnings] = useState({ items: [], summary: { pendingVestingTotal: 0, pendingTotal: 0, eligibleTotal: 0, approvedTotal: 0, paidTotal: 0 } });
    const [selectedLeadId, setSelectedLeadId] = useState(null);
    const [followUpLeadId, setFollowUpLeadId] = useState(null);
    const [drawerFocus, setDrawerFocus] = useState(null);
    const [drawerAction, setDrawerAction] = useState('');
    const [viewBatch, setViewBatch] = useState(null);
    const [viewReferrals, setViewReferrals] = useState(false);
    const [search, setSearch] = useState('');
    const [languageFilter, setLanguageFilter] = useState('all');
    const [callToast, setCallToast] = useState(null);
    const [batchRequesting, setBatchRequesting] = useState(false);
    const [assignPopup, setAssignPopup] = useState(null);
    const [poolSearch, setPoolSearch] = useState('');
    const [poolLanguage, setPoolLanguage] = useState('all');
    const [poolCity, setPoolCity] = useState('all');
    const [poolRegion, setPoolRegion] = useState('all');
    const [claimingId, setClaimingId] = useState(null);
    const [refModalOpen, setRefModalOpen] = useState(false);
    const [refError, setRefError] = useState(null);
    const [refConsent, setRefConsent] = useState(false);
    const [refResume, setRefResume] = useState(null);
    const [refResumeRequired, setRefResumeRequired] = useState(false);
    const [myTeam, setMyTeam] = useState(null);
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
    const [revealedContact, setRevealedContact] = useState(null);
    const [contactBusy, setContactBusy] = useState(false);
    const loadAll = useCallback(async () => {
        const [ws, pool, jb, fu, nt, er, ann, allAnn, myTeams] = await Promise.all([
            portalApi.getFreelancerWorkspace(),
            portalApi.getSharedPool({}),
            portalApi.getJobs(),
            portalApi.getFollowUps(),
            portalApi.getNotifications(),
            portalApi.getEarnings(),
            portalApi.getPendingAnnouncements().catch(() => []),
            portalApi.getActiveAnnouncements().catch(() => []),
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
        const unreadAssign = nt.filter((n) => !n.is_read && n.title === 'Assigned to Team');
        setAssignPopup((prev) => prev ?? unreadAssign[0] ?? null);
    }, []);
    useEffect(() => {
        loadAll();
    }, [loadAll]);
    // Poll for new team-lead updates so popups appear without a manual refresh
    useEffect(() => {
        const refreshRecruiterResults = () => {
            portalApi.getFreelancerWorkspace().then(setWorkspace).catch(() => undefined);
            portalApi.getEarnings().then(setEarnings).catch(() => undefined);
        };
        const resultsTimer = setInterval(refreshRecruiterResults, 15_000);
        const timer = setInterval(() => {
            portalApi.getJobs().then(setJobs).catch(() => undefined);
            portalApi.getTeams().then((teams) => {
                setMyTeam(teams[0] ?? null);
                setRefResumeRequired(Boolean(teams[0]?.resume_required));
            }).catch(() => undefined);
            portalApi.getPendingAnnouncements().then(setAnnouncements).catch(() => undefined);
            portalApi.getActiveAnnouncements().then(setAllAnnouncements).catch(() => undefined);
        }, 60_000);
        return () => {
            clearInterval(resultsTimer);
            clearInterval(timer);
        };
    }, []);
    const handleAckAnnouncement = async (id) => {
        try {
            await portalApi.ackAnnouncement(id);
        }
        finally {
            setAnnouncements((prev) => prev.filter((a) => a.id !== id));
        }
    };
    const dismissAssignPopup = async (requestNow = false) => {
        const ids = notifications.filter((n) => !n.is_read && n.title === 'Assigned to Team').map((n) => n.id);
        setAssignPopup(null);
        setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, is_read: true } : n)));
        await Promise.all(ids.map((id) => portalApi.markNotificationRead(id).catch(() => undefined)));
        if (requestNow)
            handleRequestBatch();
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
            if (document.hidden)
                setRevealedContact(null);
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);
    // Copy / print / right-click / drag / text-selection protection with suspicious-activity reporting.
    // NOTE: browser-level screenshot prevention is not technically possible; watermark + logging are the mitigations.
    useEffect(() => {
        const reported = new Set();
        const report = (type, note) => {
            if (reported.has(type))
                return;
            reported.add(type);
            portalApi.reportSecurityEvent(type, { page: 'freelancer-dashboard', note });
        };
        const prevent = (type, note) => (e) => {
            e.preventDefault();
            e.stopPropagation();
            report(type, note);
        };
        const onKeyDown = (e) => {
            const mod = e.ctrlKey || e.metaKey;
            if (!mod)
                return;
            const k = e.key.toLowerCase();
            if (k === 'c') {
                e.preventDefault();
                e.stopPropagation();
                report('copy_attempt', 'Ctrl+C blocked');
            }
            else if (k === 'x') {
                e.preventDefault();
                e.stopPropagation();
                report('cut_attempt', 'Ctrl+X blocked');
            }
            else if (k === 'p') {
                e.preventDefault();
                e.stopPropagation();
                report('print_attempt', 'Ctrl+P blocked');
            }
            else if (k === 's') {
                e.preventDefault();
                e.stopPropagation();
                report('print_attempt', 'Ctrl+S download blocked');
            }
        };
        const inFormField = (e) => {
            const t = e.target;
            return Boolean(t && t.closest('input, textarea, [contenteditable="true"]'));
        };
        const onCopy = (e) => {
            if (inFormField(e))
                return;
            e.preventDefault();
            e.stopPropagation();
            report('copy_attempt', 'Copy blocked');
        };
        const onCut = (e) => {
            if (inFormField(e))
                return;
            e.preventDefault();
            e.stopPropagation();
            report('cut_attempt', 'Cut blocked');
        };
        const onDrag = prevent('drag_attempt', 'Drag-and-drop blocked');
        const onContext = (e) => {
            const t = e.target;
            if (t && t.closest('input, textarea'))
                return;
            e.preventDefault();
            e.stopPropagation();
            report('context_menu', 'Right-click blocked');
        };
        const onSelect = (e) => {
            if (inFormField(e))
                return;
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
    const previousCompleted = React.useRef(null);
    useEffect(() => {
        if (!workspace)
            return;
        const previous = previousCompleted.current;
        previousCompleted.current = completedBatches;
        if (previous !== null && completedBatches > previous) {
            setCelebrate(true);
            const timer = window.setTimeout(() => setCelebrate(false), 3500);
            return () => window.clearTimeout(timer);
        }
    }, [workspace, completedBatches]);
    const displayBatchNumber = viewBatch && visibleBatches.some((b) => b.batch_number === viewBatch)
        ? viewBatch
        : activeBatch?.batch_number ?? visibleBatches[visibleBatches.length - 1]?.batch_number ?? 0;
    const displayLeads = useMemo(() => leads.filter((l) => l.batch_number === displayBatchNumber && l.batch_unlocked).sort((a, b) => a.full_name.localeCompare(b.full_name)), [leads, displayBatchNumber]);
    const filteredLeads = useMemo(() => {
        return displayLeads.filter((l) => {
            if (languageFilter !== 'all' && l.preferred_language.toLowerCase() !== languageFilter.toLowerCase())
                return false;
            if (search) {
                const q = search.toLowerCase();
                return (l.full_name.toLowerCase().includes(q) ||
                    l.city.toLowerCase().includes(q) ||
                    l.education.toLowerCase().includes(q) ||
                    l.phone.includes(q) ||
                    l.preferred_language.toLowerCase().includes(q));
            }
            return true;
        });
    }, [displayLeads, languageFilter, search]);
    const distinctLanguages = useMemo(() => Array.from(new Set([...leads, ...sharedPool].map((l) => l.preferred_language))).sort(), [leads, sharedPool]);
    const poolCities = useMemo(() => Array.from(new Set(sharedPool.map((l) => l.city).filter(Boolean))).sort(), [sharedPool]);
    const poolRegions = useMemo(() => Array.from(new Set(sharedPool.map((l) => l.region).filter(Boolean))).sort(), [sharedPool]);
    const myReferrals = useMemo(() => (referralLeads.length > 0 ? referralLeads : leads.filter((l) => l.lead_kind === 'self_referral' || l.slot === 'slot3_referral' || (l.referred_by && l.referred_by === user?.id))), [referralLeads, leads, user?.id]);
    const pendingReferrals = useMemo(() => workspace?.pendingReferralLeads || [], [workspace]);
    const referralsLocked = Boolean(workspace?.referralsLocked);
    const openJobs = useMemo(() => jobs.filter((job) => job.status === 'open'), [jobs]);
    const hasActiveTeamLead = Boolean(workspace?.assignment);
    const canSubmitReferral = hasActiveTeamLead && openJobs.length > 0;
    const navItems = [
        { id: 'batch', label: 'My Work', icon: LayoutDashboard, badge: activeBatch ? `${activeBatch.processed}/${activeBatch.total}` : undefined },
        { id: 'pool', label: 'Shared Leads', icon: Users, badge: sharedPool.length },
        { id: 'jds', label: 'Jobs', icon: Briefcase, badge: openJobs.length || undefined },
        { id: 'referrals', label: 'Referrals', icon: Users, badge: myReferrals.length + pendingReferrals.length },
        { id: 'wallet', label: 'Earnings', icon: Wallet, badge: earnings.items.length },
        { id: 'followups', label: 'Follow-ups', icon: CalendarClock, badge: pendingFollowUps.length },
        { id: 'announcements', label: 'Updates', icon: Megaphone, badge: announcements.length || undefined },
    ];
    const showToast = (msg) => {
        setCallToast(msg);
        setTimeout(() => setCallToast(null), 5000);
    };
    const openReferralForm = (jobId) => {
        const assignedJobId = workspace?.assignment?.job?.id;
        const defaultJobId = (assignedJobId && openJobs.some((job) => job.id === assignedJobId) ? assignedJobId : '') ||
            openJobs[0]?.id ||
            '';
        setRefForm((current) => ({
            ...current,
            job_opening_id: jobId || defaultJobId,
        }));
        setRefResume(null);
        setRefConsent(false);
        setRefError(null);
        setRefModalOpen(true);
    };
    const handleClaim = async (lead) => {
        setClaimingId(lead.id);
        try {
            await portalApi.claimSharedLead(lead.id);
            showToast(`${lead.full_name} claimed exclusively. Previous call history is now in your workspace.`);
            await loadAll();
        }
        catch (err) {
            showToast(err.message);
        }
        finally {
            setClaimingId(null);
        }
    };
    const handleSubmitReferral = async (e) => {
        e.preventDefault();
        setRefError(null);
        if (!hasActiveTeamLead) {
            setRefError('A Team Lead must assign you to an active team before you can submit referrals.');
            return;
        }
        if (openJobs.length === 0) {
            setRefError('Your Team Lead must post an open job description before you can submit a referral.');
            return;
        }
        if (!refConsent) {
            setRefError('Candidate consent is required before submitting a referral.');
            return;
        }
        if (refResumeRequired && !refResume) {
            setRefError('Please upload the candidate resume (PDF/DOC/DOCX/JPG/PNG, max 10 MB).');
            return;
        }
        try {
            let resumeData;
            let resumeName;
            if (refResume) {
                if (refResume.size > 10 * 1024 * 1024) {
                    setRefError('Resume must be 10 MB or smaller.');
                    return;
                }
                resumeData = await new Promise((resolve, reject) => {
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
        }
        catch (err) {
            setRefError(err.message);
        }
    };
    const handleQuickFollowUp = async (lead) => {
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
        }
        catch (err) {
            showToast(err.message);
        }
    };
    const handleRequestBatch = async () => {
        setBatchRequesting(true);
        try {
            const res = await portalApi.requestLeadBatch();
            showToast(`Batch assigned: ${res.assigned} candidate(s)${res.shortfall ? ` — pool had only ${res.assigned} left` : ''}.`);
            await loadAll();
        }
        catch (err) {
            showToast(err.message);
        }
        finally {
            setBatchRequesting(false);
        }
    };
    const handleFollowUpDone = async (lead) => {
        try {
            await portalApi.updateLeadStatus(lead.id, {
                status: lead.status === 'Follow-up' ? 'Contacted' : lead.status,
                remark: 'Follow-up call completed',
                callOutcome: 'Follow-up Done',
                followUpAt: '',
            });
            showToast(`Follow-up marked done for ${lead.full_name}.`);
            await loadAll();
        }
        catch (err) {
            showToast(err.message);
        }
    };
    const walletPending = earnings.summary.pendingTotal || earnings.summary.pendingVestingTotal;
    const incentiveAmounts = workspace?.incentiveAmounts;
    const handleRevealContact = async (leadId) => {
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
        }
        catch (err) {
            showToast(err.message);
        }
        finally {
            setContactBusy(false);
        }
    };
    const handleHideContact = () => setRevealedContact(null);
    const renderContactChip = (lead) => {
        const isRevealed = revealedContact?.leadId === lead.id;
        const revealedPhone = isRevealed ? revealedContact.phone : null;
        const revealedEmail = isRevealed ? revealedContact.email : null;
        const canReveal = Boolean(lead.assigned_to);
        const eyeButton = revealedPhone ? (_jsx("button", { type: "button", onClick: handleHideContact, title: "Hide contact details", className: "rounded-md p-0.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700", children: _jsx(EyeOff, { className: "h-3.5 w-3.5" }) })) : (_jsx("button", { type: "button", onClick: () => handleRevealContact(lead.id), disabled: contactBusy || !canReveal, title: canReveal ? 'Reveal contact details (logged)' : 'Claim this lead to view contact', className: "rounded-md p-0.5 text-blue-500 transition hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-40", children: _jsx(Eye, { className: "h-3.5 w-3.5" }) }));
        return (_jsxs("span", { className: "inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5", children: [_jsxs("span", { className: "inline-flex items-center gap-1", children: [_jsx("span", { className: `font-mono ${revealedPhone ? 'font-semibold text-[#26374b]' : 'tracking-widest text-slate-400'}`, children: revealedPhone || '✕✕✕✕' }), eyeButton] }), lead.email ? (_jsx("span", { className: `font-mono text-[11px] ${revealedEmail ? 'font-semibold text-[#26374b]' : 'tracking-widest text-slate-400'}`, children: revealedEmail || '✕✕✕✕' })) : null] }));
    };
    const renderLeadCard = (lead, locked = false) => (_jsxs("div", { className: `rounded-xl border bg-white p-4 shadow-xs ${locked ? 'border-slate-200 opacity-70' : 'border-slate-200'}`, children: [_jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { children: [_jsx("button", { onClick: () => setSelectedLeadId(lead.id), className: "text-left font-display text-sm font-bold text-[#26374b] hover:text-blue-700", children: lead.full_name }), _jsxs("p", { className: "mt-0.5 text-xs text-slate-500", children: [renderContactChip(lead), " \u2022 ", lead.city, " \u2022 ", lead.education || 'Education not specified', lead.experience ? ` • Experience: ${lead.experience}` : ''] }), _jsxs("div", { className: "mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold", children: [lead.lead_kind === 'shared_pool' ? null : _jsx("span", { className: `rounded-full px-2 py-0.5 ring-1 ${classificationBadgeClass(lead.classification)}`, children: CLASSIFICATION_LABELS[lead.classification] }), _jsx("span", { className: "rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200", children: lead.preferred_language }), lead.batch_number > 0 && _jsxs("span", { className: "rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 ring-1 ring-slate-200", children: ["Batch ", lead.batch_number] }), lead.lead_kind === 'shared_pool' && _jsx("span", { className: "rounded-full bg-violet-50 px-2 py-0.5 text-violet-700 ring-1 ring-violet-200", children: "Slot 2" }), lead.do_not_contact && _jsx("span", { className: "rounded-full bg-rose-50 px-2 py-0.5 text-rose-700 ring-1 ring-rose-200", children: "DNC" })] })] }), _jsx(StatusBadge, { status: lead.original_recruiter_status || lead.status })] }), _jsxs("div", { className: "mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-4", children: [_jsxs("span", { children: ["Occupation: ", lead.occupation || '—'] }), _jsxs("span", { children: ["Area: ", lead.area || lead.region || lead.city || '—'] }), _jsxs("span", { children: ["Follow-up: ", lead.next_follow_up_at ? new Date(lead.next_follow_up_at).toLocaleDateString('en-IN') : '—'] })] }), lead.last_remark && _jsxs("p", { className: "mt-2 line-clamp-2 text-[11px] text-slate-500", children: ["Last note: ", lead.last_remark] }), _jsxs("div", { className: "mt-4 flex flex-wrap gap-2", children: [_jsx("button", { onClick: () => setSelectedLeadId(lead.id), disabled: locked, className: "inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40", children: "Update" }), _jsxs("button", { onClick: () => handleQuickFollowUp(lead), disabled: locked, className: "inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-40", children: [_jsx(Clock, { className: "h-3.5 w-3.5" }), " Follow-up"] })] })] }));
    return (_jsxs(DashboardShell, { navItems: navItems, activeTab: activeTab, onTabChange: setActiveTab, title: "Freelancer Workspace", subtitle: `${user?.full_name} • ${user?.team_name || 'Assigned Team'} • ${user?.region ? `Region: ${user.region} • ` : ''}Languages: ${user?.languages.join(', ') || '—'}`, notifications: notifications, onRefreshNotifications: loadAll, children: [_jsxs("div", { className: "mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs text-blue-900", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(ShieldAlert, { className: "h-4 w-4 shrink-0 text-blue-700" }), _jsxs("span", { children: [_jsx("span", { className: "font-bold", children: "Restricted candidate view:" }), " You only see assigned leads, claimed pool leads, and your referrals. Bulk export is disabled."] })] }), _jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsxs("span", { className: "rounded-full bg-white px-3 py-1 font-semibold text-[#26374b] ring-1 ring-blue-200", children: ["Slots: ", workspace?.slots.used ?? 0, "/", workspace?.slots.capacity ?? 10, (workspace?.slots.hidden ?? 0) > 0 && _jsxs("span", { className: "ml-1 font-normal text-slate-500", children: ["(+", workspace?.slots.hidden, " stored)"] })] }), _jsxs("span", { className: "rounded-full bg-white px-3 py-1 font-semibold text-[#26374b] ring-1 ring-blue-200", children: ["Today: ", workspace?.dailyUsed ?? 0, "/", workspace?.dailyLimit ?? 10, " leads"] }), canSubmitReferral ? (_jsxs("button", { onClick: () => openReferralForm(), className: "inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), " Add Referral"] })) : (_jsx("span", { className: "rounded-full bg-white px-3 py-1 font-semibold text-slate-600 ring-1 ring-blue-200", children: hasActiveTeamLead ? 'Referral access unlocks when your Team Lead posts an open JD' : 'Referral access unlocks after Team Lead assignment' }))] })] }), callToast && (_jsx("div", { className: "mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800", children: callToast })), assignPopup && (_jsx("div", { className: "fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4", children: _jsxs("div", { className: "w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl", children: [_jsxs("div", { className: "mb-1 flex items-center gap-2", children: [_jsx(UserCheck, { className: "h-5 w-5 text-emerald-600" }), _jsx("h3", { className: "font-display text-base font-bold text-[#26374b]", children: "You've been assigned to a team!" })] }), _jsx("p", { className: "text-xs leading-relaxed text-slate-600", children: assignPopup.message }), workspace?.assignment?.job && (_jsxs("div", { className: "mt-3 rounded-lg border border-slate-100 bg-slate-50 p-3 text-[11px]", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: workspace.assignment.job.title }), _jsx("p", { className: "mt-0.5 text-slate-500", children: [workspace.assignment.job.department, workspace.assignment.job.city, workspace.assignment.job.salary_range].filter(Boolean).join(' • ') }), workspace.assignment.job.required_languages.length > 0 && (_jsxs("p", { className: "mt-0.5 text-slate-500", children: ["Languages: ", workspace.assignment.job.required_languages.join(', ')] }))] })), _jsxs("p", { className: "mt-3 text-[11px] font-semibold text-slate-500", children: ["Tap ", _jsx("span", { className: "text-emerald-700", children: "Request Leads" }), " to get your first batch of 5 matched candidates (you can request 2 batches)."] }), _jsxs("div", { className: "mt-4 flex gap-2", children: [_jsx("button", { onClick: () => dismissAssignPopup(true), disabled: batchRequesting, className: "flex-1 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50", children: batchRequesting ? 'Requesting…' : 'Request 5 Leads' }), _jsx("button", { onClick: () => dismissAssignPopup(false), className: "rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50", children: "Maybe later" })] })] }) })), activeTab === 'batch' && workspace && (_jsxs("div", { className: "space-y-4", children: [celebrate && _jsxs("div", { className: "nt-celebrate", role: "status", children: ["\uD83C\uDF89 Batch completed! Great work.", _jsx("button", { onClick: () => setCelebrate(false), "aria-label": "Dismiss celebration", children: "\u00D7" }), Array.from({ length: 20 }, (_, i) => _jsx("i", { style: { left: `${i * 5}%`, animationDelay: `${i % 5 * 0.09}s`, background: ['#a78bfa', '#34d399', '#fbbf24', '#60a5fa'][i % 4] } }, i))] }), myTeam?.lead_name && (_jsxs("div", { className: "flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-2.5 text-xs", children: [_jsxs("span", { className: "font-bold text-[#26374b]", children: ["Team Lead: ", myTeam.lead_name] }), myTeam.lead_phone && (_jsx("a", { href: `tel:${myTeam.lead_phone}`, className: "font-semibold text-blue-700 hover:underline", children: myTeam.lead_phone })), myTeam.lead_email && (_jsx("a", { href: `mailto:${myTeam.lead_email}`, className: "font-semibold text-blue-700 hover:underline", children: myTeam.lead_email }))] })), workspace.assignment?.job && (_jsxs("details", { className: "group rounded-xl border border-slate-200 bg-white shadow-xs", children: [_jsxs("summary", { className: "flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-xs", children: [_jsxs("span", { className: "font-bold text-[#26374b]", children: ["Your Assignment \u2014 ", workspace.assignment.job.title, workspace.assignment.team_name ? _jsxs("span", { className: "ml-1 font-semibold text-slate-500", children: ["\u2022 ", workspace.assignment.team_name] }) : null] }), _jsx("span", { className: "text-[10px] font-semibold text-slate-400 group-open:hidden", children: "View JD \u25B8" }), _jsx("span", { className: "hidden text-[10px] font-semibold text-slate-400 group-open:inline", children: "Hide \u25BE" })] }), _jsxs("div", { className: "border-t border-slate-100 px-4 py-3", children: [_jsxs("div", { className: "flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-500", children: [workspace.assignment.job.department && _jsxs("span", { children: ["Dept: ", workspace.assignment.job.department] }), workspace.assignment.job.city && _jsxs("span", { children: ["Location: ", workspace.assignment.job.city] }), workspace.assignment.job.salary_range && _jsxs("span", { children: ["Salary: ", workspace.assignment.job.salary_range] }), workspace.assignment.job.min_education && _jsxs("span", { children: ["Education: ", workspace.assignment.job.min_education] }), workspace.assignment.job.required_languages.length > 0 && _jsxs("span", { children: ["Languages: ", workspace.assignment.job.required_languages.join(', ')] }), workspace.assignment.job.positions_open > 0 && _jsxs("span", { children: ["Openings: ", workspace.assignment.job.positions_open] })] }), workspace.assignment.job.description && (_jsx("div", { className: "mt-2 max-h-44 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600", children: workspace.assignment.job.description }))] })] })), _jsxs("div", { className: "grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5", children: [visibleBatches.map((b) => (_jsxs("button", { onClick: () => { setViewBatch(b.batch_number); setViewReferrals(false); }, className: `rounded-xl border p-4 text-left shadow-xs transition ${displayBatchNumber === b.batch_number ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-200' : 'border-slate-200 bg-white hover:border-slate-300'}`, children: [_jsx("div", { className: "flex items-center justify-between", children: _jsxs("p", { className: "font-display text-sm font-bold text-[#26374b]", children: ["Batch ", b.batch_number] }) }), _jsxs("p", { className: "mt-1 text-xs text-slate-500", children: [b.processed, "/", b.total, " processed"] }), _jsx("div", { className: "mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200", children: _jsx("div", { className: "h-full rounded-full bg-blue-600", style: { width: `${(b.processed / Math.max(1, b.total)) * 100}%` } }) })] }, b.batch_number))), (myReferrals.length > 0 || pendingReferrals.length > 0 || referralsLocked) && (_jsxs("button", { onClick: () => setViewReferrals(true), className: `rounded-xl border p-4 text-left shadow-xs transition ${viewReferrals ? 'border-violet-600 bg-violet-50/70 ring-1 ring-violet-200' : 'border-slate-200 bg-white hover:border-slate-300'}`, children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsx("p", { className: "font-display text-sm font-bold text-[#26374b]", children: "Referral" }), referralsLocked && _jsx(Lock, { className: "h-3.5 w-3.5 text-slate-400" })] }), _jsxs("p", { className: "mt-1 text-xs text-slate-500", children: [myReferrals.length, " to contact", pendingReferrals.length > 0 ? ` • ${pendingReferrals.length} pending` : ''] })] })), visibleBatches.length === 0 && !viewReferrals && (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-4 text-xs text-slate-500 md:col-span-2 xl:col-span-5", children: batches.length > 0 ? 'Finish the current batch to reveal the next one.' : 'No assigned batches yet. Ask your Team Lead to assign leads.' }))] }), _jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsxs("div", { className: "relative", children: [_jsx(Search, { className: "absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" }), _jsx("input", { value: search, onChange: (e) => setSearch(e.target.value), placeholder: "Search candidates...", className: "rounded-lg border border-slate-200 py-1.5 pr-3 pl-8 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsxs("select", { value: languageFilter, onChange: (e) => setLanguageFilter(e.target.value), className: "rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium", children: [_jsx("option", { value: "all", children: "All Languages" }), distinctLanguages.map((l) => _jsx("option", { value: l, children: l }, l))] })] }), _jsxs("div", { className: "flex flex-wrap items-center gap-3", children: [_jsxs("button", { onClick: handleRequestBatch, disabled: batchRequesting, className: "inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50", title: "Pull the next batch of 5 matched candidates from the central pool (up to 2 fresh batches at a time)", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), " ", batchRequesting ? 'Requesting…' : 'Request Leads'] }), _jsxs("div", { className: "flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-500", children: [_jsx("span", { children: viewReferrals ? `${myReferrals.length + pendingReferrals.length} referrals` : `${filteredLeads.length} candidates` }), _jsxs("span", { children: ["Batch ", activeBatch ? `${activeBatch.processed}/${activeBatch.total}` : '—'] }), _jsxs("span", { children: ["Today ", workspace.dailyUsed, "/", workspace.dailyLimit] }), _jsxs("span", { children: ["Follow-ups ", pendingFollowUps.length] }), _jsxs("span", { children: ["Slot2 ", claimedPoolLeads.length] }), _jsxs("span", { className: "text-emerald-700", children: ["\u20B9", (walletPending + earnings.summary.eligibleTotal + earnings.summary.approvedTotal + earnings.summary.paidTotal).toLocaleString('en-IN')] })] })] })] }), viewReferrals ? (_jsxs("div", { className: "space-y-4", children: [referralsLocked && (_jsxs("div", { className: "flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-medium text-slate-500", children: [_jsx(Lock, { className: "h-4 w-4 shrink-0" }), " Approved referrals unlock after you finish your current batches."] })), _jsxs("div", { className: "grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3", children: [myReferrals
                                        .filter((l) => {
                                        if (!search)
                                            return true;
                                        const q = search.toLowerCase();
                                        return l.full_name.toLowerCase().includes(q) || l.city.toLowerCase().includes(q) || l.phone.includes(q);
                                    })
                                        .map((lead) => renderLeadCard(lead)), pendingReferrals.map((lead) => (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-slate-50 p-4 shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { className: "opacity-60", children: [_jsx("p", { className: "font-display text-sm font-bold text-slate-500", children: lead.full_name }), _jsxs("p", { className: "mt-0.5 text-xs text-slate-400", children: [lead.city, " \u2022 ", lead.education || '—'] })] }), _jsxs("span", { className: "inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-[10px] font-bold text-slate-600 ring-1 ring-slate-300", children: [_jsx(Lock, { className: "h-3 w-3" }), " Pending TL Approval"] })] }), _jsxs("p", { className: "mt-3 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-medium text-slate-500", children: [_jsx(Lock, { className: "h-3.5 w-3.5 shrink-0 text-slate-400" }), "Locked until your Team Lead approves \u2014 after approval you can update this candidate."] })] }, lead.id))), myReferrals.length === 0 && pendingReferrals.length === 0 && (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-3", children: referralsLocked ? 'Finish your batches to unlock approved referrals.' : 'No referrals yet. Use "Add Personal Referral" to submit a candidate.' }))] })] })) : (_jsxs("div", { className: "grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3", children: [filteredLeads.map((lead) => renderLeadCard(lead)), filteredLeads.length === 0 && (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-3", children: "No candidates in this batch yet." }))] })), claimedPoolLeads.length > 0 && (_jsxs("div", { children: [_jsxs("h3", { className: "mb-3 font-display text-sm font-bold text-[#26374b]", children: ["Claimed Slot 2 Leads (", claimedPoolLeads.length, ")"] }), _jsx("div", { className: "grid grid-cols-1 gap-3 xl:grid-cols-3", children: claimedPoolLeads.map((lead) => renderLeadCard(lead)) })] }))] })), activeTab === 'pool' && (_jsxs("div", { className: "space-y-4", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3", children: [_jsxs("div", { children: [_jsx("h3", { className: "font-display text-base font-bold text-[#26374b]", children: "Slot 2" }), _jsx("p", { className: "mt-1 text-xs text-slate-500", children: "Claim leads exclusively across teams. Call history and consent status are visible before claiming." })] }), _jsxs("span", { className: "rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700", children: [sharedPool.length, " available"] })] }), _jsxs("div", { className: "mt-4 grid grid-cols-1 gap-3 md:grid-cols-5", children: [_jsxs("div", { className: "relative md:col-span-2", children: [_jsx(Search, { className: "absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" }), _jsx("input", { value: poolSearch, onChange: (e) => setPoolSearch(e.target.value), placeholder: "Search name, phone, city...", className: "w-full rounded-lg border border-slate-200 py-2 pr-3 pl-8 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsxs("select", { value: poolLanguage, onChange: (e) => setPoolLanguage(e.target.value), className: "rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium", children: [_jsx("option", { value: "all", children: "All Languages" }), distinctLanguages.map((l) => _jsx("option", { value: l, children: l }, l))] }), _jsxs("select", { value: poolCity, onChange: (e) => setPoolCity(e.target.value), className: "rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium", children: [_jsx("option", { value: "all", children: "All Cities" }), poolCities.map((c) => _jsx("option", { value: c, children: c }, c))] }), _jsxs("select", { value: poolRegion, onChange: (e) => setPoolRegion(e.target.value), className: "rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium", children: [_jsx("option", { value: "all", children: "All Regions" }), poolRegions.map((r) => _jsx("option", { value: r, children: r }, r))] })] })] }), _jsxs("div", { className: "grid grid-cols-1 gap-3 xl:grid-cols-3", children: [sharedPool.map((lead) => (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-4 shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { children: [_jsx("p", { className: "font-display text-sm font-bold text-[#26374b]", children: lead.full_name }), _jsxs("p", { className: "mt-0.5 text-xs text-slate-500", children: [renderContactChip(lead), " \u2022 ", lead.city, " \u2022 ", lead.education] }), _jsxs("div", { className: "mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold", children: [_jsx("span", { className: "rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200", children: lead.preferred_language }), _jsxs("span", { className: "rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 ring-1 ring-slate-200", children: ["Pending ", lead.pending_since ? formatRelativeTime(lead.pending_since) : ''] })] })] }), _jsx(StatusBadge, { status: lead.status })] }), _jsxs("div", { className: "mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-4", children: [_jsxs("span", { children: ["Occupation: ", lead.occupation || '—'] }), _jsxs("span", { children: ["Area: ", lead.area || lead.region || lead.city || '—'] }), _jsxs("span", { children: ["Origin: ", lead.client_name || lead.team_name || 'Slot 2'] })] }), lead.last_remark && _jsxs("p", { className: "mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600", children: ["History: ", lead.last_remark] }), _jsxs("div", { className: "mt-4 flex flex-wrap gap-2", children: [_jsxs("button", { onClick: () => handleClaim(lead), disabled: claimingId === lead.id, className: "inline-flex items-center gap-1.5 rounded-lg bg-[#26374b] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#3d5d85] disabled:opacity-50", children: [_jsx(CheckCircle2, { className: "h-3.5 w-3.5" }), " ", claimingId === lead.id ? 'Claiming...' : 'Claim Exclusively'] }), _jsx("button", { onClick: () => setSelectedLeadId(lead.id), className: "rounded-lg border border-slate-200 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50", children: "View Summary" })] })] }, lead.id))), sharedPool.length === 0 && (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-3", children: "No unclaimed Slot 2 leads match the current filters." }))] })] })), activeTab === 'jds' && (_jsxs("div", { className: "space-y-4", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsx("h3", { className: "font-display text-base font-bold text-[#26374b]", children: workspace?.assignment?.team_name ? `${workspace.assignment.team_name} — Job Descriptions` : 'Team Lead Job Descriptions' }), _jsx("p", { className: "mt-1 text-xs text-slate-500", children: "Open roles posted by your currently assigned Team Lead. This list updates when your team assignment or the Team Lead\u2019s open JDs change." })] }), !hasActiveTeamLead ? (_jsx("div", { className: "rounded-xl border border-amber-200 bg-amber-50 p-5 text-xs font-medium text-amber-900", children: "Your Team Lead\u2019s JDs will appear here after you are assigned to an active team." })) : openJobs.length > 0 ? (_jsx("div", { className: "grid grid-cols-1 gap-3 xl:grid-cols-2", children: openJobs.map((job) => (_jsxs("article", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { children: [_jsx("h4", { className: "font-display text-sm font-bold text-[#26374b]", children: job.title }), _jsx("p", { className: "mt-1 text-xs text-slate-500", children: [job.client_name, job.city, job.department].filter(Boolean).join(' • ') })] }), _jsxs("span", { className: "rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700", children: [Math.max(0, job.positions_total - job.positions_filled), " openings"] })] }), _jsxs("div", { className: "mt-3 flex flex-wrap gap-1.5 text-[10px] font-semibold", children: [_jsx("span", { className: "rounded-full bg-blue-50 px-2 py-1 text-blue-700", children: job.min_education || 'Education not set' }), job.required_languages.map((language) => (_jsx("span", { className: "rounded-full bg-violet-50 px-2 py-1 text-violet-700", children: language }, language))), job.salary_range && _jsx("span", { className: "rounded-full bg-slate-100 px-2 py-1 text-slate-600", children: job.salary_range })] }), _jsx("div", { className: "mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600", children: job.description || 'No detailed job description was provided.' }), canSubmitReferral && (_jsxs("button", { type: "button", onClick: () => openReferralForm(job.id), className: "mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16294d]", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), " Refer for this JD"] }))] }, job.id))) })) : (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500", children: "No open JDs from your current Team Lead yet. They will appear here after the Team Lead posts a role." }))] })), activeTab === 'referrals' && (_jsxs("div", { className: "space-y-4", children: [_jsx("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: _jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3", children: [_jsxs("div", { children: [_jsx("h3", { className: "font-display text-base font-bold text-[#26374b]", children: "My Referrals" }), _jsxs("p", { className: "mt-1 text-xs text-slate-500", children: ["Candidates you referred. Conversion pays \u20B9", incentiveAmounts?.selfReferral ?? 1000, " after the ", workspace?.retentionDays ?? 60, "-day clause."] })] }), _jsxs("span", { className: "rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700", children: [myReferrals.length + pendingReferrals.length, " referred"] })] }) }), !canSubmitReferral && (_jsx("div", { className: "rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900", children: hasActiveTeamLead
                            ? 'You can view existing referrals, but your Team Lead must post an open JD before you can submit a new one.'
                            : 'You can view existing referrals, but you cannot submit new ones until a Team Lead assigns you to an active team.' })), referralsLocked && (_jsx("div", { className: "rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-blue-800", children: "Complete your current batches (Batch 1, Batch 2\u2026) to unlock approved referrals. Pending referrals below are still awaiting Team Lead approval." })), _jsxs("div", { className: "grid grid-cols-1 gap-3 xl:grid-cols-3", children: [pendingReferrals.map((lead) => (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-slate-50 p-4 shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { className: "opacity-60", children: [_jsx("p", { className: "font-display text-sm font-bold text-slate-500", children: lead.full_name }), _jsxs("p", { className: "mt-0.5 text-xs text-slate-400", children: [lead.city, " \u2022 ", lead.education || '—'] }), _jsxs("div", { className: "mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold", children: [_jsx("span", { className: "rounded-full bg-slate-200 px-2 py-0.5 text-slate-500", children: lead.preferred_language }), _jsx("span", { className: `rounded-full px-2 py-0.5 ring-1 ${classificationBadgeClass(lead.classification)}`, children: CLASSIFICATION_LABELS[lead.classification] })] })] }), _jsxs("span", { className: "inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-[10px] font-bold text-slate-600 ring-1 ring-slate-300", children: [_jsx(Lock, { className: "h-3 w-3" }), " Pending TL Approval"] })] }), _jsxs("p", { className: "mt-3 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-medium text-slate-500", children: [_jsx(Lock, { className: "h-3.5 w-3.5 shrink-0 text-slate-400" }), "Locked until your Team Lead approves \u2014 after approval you can update this candidate", lead.created_at ? ` (submitted ${formatRelativeTime(lead.created_at)})` : '', "."] })] }, lead.id))), myReferrals.map((lead) => (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-4 shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { children: [_jsx("p", { className: "font-display text-sm font-bold text-[#26374b]", children: lead.full_name }), _jsxs("p", { className: "mt-0.5 text-xs text-slate-500", children: [renderContactChip(lead), " \u2022 ", lead.city, " \u2022 ", lead.education || '—'] }), _jsxs("div", { className: "mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold", children: [_jsx("span", { className: "rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200", children: lead.preferred_language }), _jsx("span", { className: `rounded-full px-2 py-0.5 ring-1 ${classificationBadgeClass(lead.classification)}`, children: CLASSIFICATION_LABELS[lead.classification] }), lead.joined_company_at && _jsx("span", { className: "rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 ring-1 ring-emerald-200", children: "Joined \u2713" })] })] }), _jsx(StatusBadge, { status: lead.status })] }), _jsxs("div", { className: "mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-4", children: [_jsxs("span", { children: ["Occupation: ", lead.occupation || '—'] }), _jsxs("span", { children: ["Referred: ", lead.created_at ? formatRelativeTime(lead.created_at) : '—'] }), _jsxs("span", { children: ["Client: ", lead.client_name || '—'] })] }), lead.last_remark && _jsxs("p", { className: "mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600", children: ["Latest: ", lead.last_remark] }), _jsxs("div", { className: "mt-3 flex gap-2", children: [_jsx("button", { onClick: () => setSelectedLeadId(lead.id), className: "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50", children: "Update" }), _jsxs("button", { onClick: () => handleQuickFollowUp(lead), className: "inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100", children: [_jsx(Clock, { className: "h-3 w-3" }), " Follow-up"] })] })] }, lead.id))), myReferrals.length === 0 && (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-3", children: canSubmitReferral
                                    ? 'No referrals yet. Visit the JDs tab and choose a role to submit your first candidate.'
                                    : hasActiveTeamLead
                                        ? 'No referrals yet. Ask your Team Lead to post an open JD to enable referrals.'
                                        : 'No referrals yet. Ask your Team Lead to assign you to an active team to enable referrals.' }))] }), canSubmitReferral && (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Personal Referral" }), _jsxs("p", { className: "mt-1 text-xs text-slate-500", children: ["Self-referral conversions earn \u20B9", incentiveAmounts?.selfReferral ?? 1000, " after the configured retention period."] }), _jsxs("button", { onClick: () => openReferralForm(), className: "mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), " Add Personal Referral"] })] }))] })), activeTab === 'wallet' && (_jsxs("div", { className: "space-y-4", children: [_jsxs("div", { className: "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4", children: [_jsx(KpiCard, { label: "Pending", value: `₹${walletPending.toLocaleString('en-IN')}`, subtitle: `Waiting for Joined date or installment vesting`, icon: Clock, accent: "amber" }), _jsx(KpiCard, { label: "Eligible", value: `₹${earnings.summary.eligibleTotal.toLocaleString('en-IN')}`, subtitle: "Installment vested — ready for payout", icon: CheckCircle2, accent: "blue" }), _jsx(KpiCard, { label: "Approved", value: `₹${earnings.summary.approvedTotal.toLocaleString('en-IN')}`, subtitle: "Approved funds available to request", icon: UserCheck, accent: "violet" }), _jsx(KpiCard, { label: "Paid", value: `₹${earnings.summary.paidTotal.toLocaleString('en-IN')}`, subtitle: "Disbursed to you", icon: Wallet, accent: "emerald" })] }), workspace?.loginBonus?.enabled && (_jsx("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: _jsxs("div", { className: "flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between", children: [_jsxs("div", { className: "flex items-start gap-3", children: [_jsx("div", { className: "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-400 to-rose-500 text-white shadow-sm", children: _jsx(Flame, { className: "h-5 w-5" }) }), _jsxs("div", { children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Daily Login Streak" }), _jsxs("p", { className: "mt-0.5 text-xs text-slate-500", children: ["Log in ", workspace.loginBonus.maxDays, " consecutive days and get ", workspace.loginBonus.conversionTarget, " candidates to Joined during that streak to qualify for \u20B9", workspace.loginBonus.rewardAmount.toLocaleString('en-IN'), ". Paid as two 50% installments after 30 and 60 days."] })] })] }), _jsxs("div", { className: "flex items-center gap-3", children: [_jsx("div", { className: "flex items-center gap-1", children: Array.from({ length: workspace.loginBonus.maxDays }).map((_, i) => {
                                                const dayNum = i + 1;
                                                const filled = workspace.loginBonus.todayCredited ? dayNum <= workspace.loginBonus.currentDay : dayNum < workspace.loginBonus.currentDay;
                                                const isToday = !workspace.loginBonus.todayCredited && dayNum === workspace.loginBonus.currentDay;
                                                return (_jsx("div", { title: `Day ${dayNum}`, className: `flex h-8 w-8 items-center justify-center rounded-lg text-[11px] font-bold ${filled
                                                        ? 'bg-emerald-500 text-white'
                                                        : isToday
                                                            ? 'bg-[#4e78bb] text-white ring-2 ring-[#4e78bb]/30'
                                                            : 'bg-slate-100 text-slate-400'}`, children: dayNum }, dayNum));
                                            }) }), _jsxs("div", { className: "text-right", children: [workspace.loginBonus.rewardQualified ? (_jsxs("p", { className: "text-sm font-bold text-emerald-700", children: ["\u20B9", workspace.loginBonus.rewardAmount.toLocaleString('en-IN'), " reward qualified"] })) : workspace.loginBonus.streakComplete ? (_jsxs("p", { className: "text-sm font-bold text-emerald-700", children: [workspace.loginBonus.maxDays, "-day streak complete \\u00B7 ", workspace.loginBonus.conversionCount, "/", workspace.loginBonus.conversionTarget, " Joined"] })) : workspace.loginBonus.todayCredited ? (_jsxs("p", { className: "text-sm font-bold text-emerald-700", children: ["Day ", workspace.loginBonus.currentDay, " login recorded"] })) : (_jsxs("p", { className: "text-sm font-bold text-[#26374b]", children: ["Day ", workspace.loginBonus.currentDay, " ready \u2014 log in to claim"] })), _jsxs("p", { className: "text-[11px] text-slate-500", children: ["Joined during this streak: ", workspace.loginBonus.conversionCount, "/", workspace.loginBonus.conversionTarget] }), _jsxs("p", { className: "text-[11px] text-slate-500", children: ["Earned so far: \u20B9", workspace.loginBonus.totalEarned.toLocaleString('en-IN')] })] })] })] }) })), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "How You Get Paid" }), _jsxs("div", { className: "mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4", children: [_jsxs("div", { className: "rounded-lg bg-slate-50 p-3", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: "1. Mark the candidate" }), _jsxs("p", { className: "mt-1 text-slate-500", children: ["Selected is provisional; Joined starts two equal installments: 50% after 30 days and 50% after 60 days."] })] }), _jsxs("div", { className: "rounded-lg bg-slate-50 p-3", children: [_jsxs("p", { className: "font-bold text-[#26374b]", children: "2. Two 50% installments" }), _jsxs("p", { className: "mt-1 text-slate-500", children: ["The first half vests 30 days after the actual Joined date; the remaining half vests after 60 days."] })] }), _jsxs("div", { className: "rounded-lg bg-slate-50 p-3", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: "3. Becomes Eligible" }), _jsxs("p", { className: "mt-1 text-slate-500", children: ["Each installment becomes eligible on its own vesting date and is shown in your wallet."] })] }), _jsxs("div", { className: "rounded-lg bg-slate-50 p-3", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: "4. Request withdrawal" }), _jsx("p", { className: "mt-1 text-slate-500", children: "Request any amount from your eligible balance at any time. Admin or your Team Lead reviews it and records payment." })] })] }), workspace?.incentivesEnabled === false && (_jsx("p", { className: "mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700", children: "Incentives are currently paused by the admin." }))] }), _jsx("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-4 py-3", children: "Candidate" }), _jsx("th", { className: "px-4 py-3", children: "Incentive Type" }), _jsx("th", { className: "px-4 py-3", children: "Amount" }), _jsx("th", { className: "px-4 py-3", children: "Tenure" }), _jsx("th", { className: "px-4 py-3", children: "Status" }), _jsx("th", { className: "px-4 py-3", children: "Updated" })] }) }), _jsxs("tbody", { className: "divide-y divide-slate-100", children: [earnings.items.map((item) => {
                                                const pct = Math.min(100, Math.round(((item.candidate_days_worked ?? 0) / Math.max(1, item.vesting_days_required)) * 100));
                                                return (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsxs("td", { className: "px-4 py-3", children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: item.lead_name }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [item.client_name, " \u2022 ", item.job_title] }), item.referred_by_name && _jsxs("p", { className: "text-[10px] font-semibold text-violet-600", children: ["Referred by ", item.referred_by_name] })] }), _jsxs("td", { className: "px-4 py-3", children: [_jsx("span", { className: "rounded-full bg-blue-50 px-2 py-0.5 font-semibold text-blue-700", children: incentiveLabel(item.incentive_type) }), item.notes && _jsx("p", { className: "mt-1 max-w-56 text-[10px] leading-snug text-slate-400", children: item.notes })] }), _jsxs("td", { className: "px-4 py-3 font-display font-bold text-[#26374b]", children: [_jsxs("p", { children: ["\u20B9", item.amount] }), _jsxs("p", { className: "font-sans text-[10px] font-medium text-slate-500", children: ["\u20B9", item.available_amount ?? item.amount, " available"] })] }), _jsx("td", { className: "px-4 py-3", children: _jsxs("div", { className: "w-36", children: [_jsxs("div", { className: "flex justify-between text-[10px]", children: [_jsxs("span", { children: [item.candidate_days_worked ?? 0, "d"] }), _jsxs("span", { children: [item.vesting_days_required, "d"] })] }), _jsx("div", { className: "mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200", children: _jsx("div", { className: "h-full rounded-full bg-emerald-600", style: { width: `${pct}%` } }) })] }) }), _jsx("td", { className: "px-4 py-3", children: _jsx("span", { className: `rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${item.status === 'paid' ? 'bg-emerald-100 text-emerald-800' : item.status === 'approved' ? 'bg-violet-100 text-violet-800' : item.status === 'eligible' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`, children: item.status.replace('_', ' ') }) }), _jsx("td", { className: "px-4 py-3 text-slate-500", children: formatRelativeTime(item.paid_at || item.approved_at || item.created_at) })] }, item.id));
                                            }), earnings.items.length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 6, className: "p-8 text-center text-slate-500", children: "No incentive transactions yet. Join a referred or assigned candidate to start earning." }) })] })] }) }) })] })), activeTab === 'followups' && (_jsxs("div", { className: "space-y-4", children: [followUpLeadId && (_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900", children: [_jsxs("span", { className: "font-semibold", children: ["Follow-ups for ", followUps.find((f) => f.lead_id === followUpLeadId)?.lead_name || [...leads, ...referralLeads, ...claimedPoolLeads].find((l) => l.id === followUpLeadId)?.full_name || 'selected candidate'] }), _jsx("button", { onClick: () => setFollowUpLeadId(null), className: "font-semibold text-amber-700 underline hover:text-amber-900", children: "Show all" })] })), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("h3", { className: "mb-1 font-display text-sm font-bold text-[#26374b]", children: ["Candidates Needing Follow-up (", followUpCandidates.length, ")"] }), _jsx("p", { className: "mb-4 text-xs text-slate-500", children: "Candidates marked \u201CFollow-up\u201D or with a scheduled next follow-up date are listed first." }), _jsxs("div", { className: "space-y-3", children: [followUpCandidates.map((lead) => (_jsxs("div", { className: `flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-xs ${lead.id === followUpLeadId ? 'border-amber-300 bg-amber-50/60 ring-2 ring-amber-300' : 'border-slate-200 bg-white'}`, children: [_jsxs("div", { children: [_jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsx("button", { onClick: () => setSelectedLeadId(lead.id), className: "font-bold text-[#26374b] hover:text-blue-700", children: lead.full_name }), _jsx(StatusBadge, { status: lead.status }), (lead.status === 'Follow-up' || lead.next_follow_up_at) && (_jsx("span", { className: "rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700", children: "Follow-up needed" }))] }), _jsxs("p", { className: "mt-1 text-slate-500", children: [renderContactChip(lead), " \u2022 ", lead.city, " \u2022 ", lead.preferred_language] }), _jsx("p", { className: "mt-1 text-[11px] text-slate-400", children: lead.next_follow_up_at ? `Next follow-up: ${new Date(lead.next_follow_up_at).toLocaleString('en-IN')}` : 'No follow-up date set' })] }), _jsxs("div", { className: "flex items-center gap-2", children: [_jsxs("button", { onClick: () => handleFollowUpDone(lead), className: "inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700", children: [_jsx(CheckCircle2, { className: "h-3.5 w-3.5" }), " Mark Done"] }), _jsx("button", { onClick: () => { setDrawerAction('follow_up'); setDrawerFocus('followup'); setSelectedLeadId(lead.id); }, className: "rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 font-semibold text-blue-700 hover:bg-blue-100", children: "Reschedule" })] })] }, lead.id))), followUpCandidates.length === 0 && _jsx("p", { className: "text-xs text-slate-500", children: "No candidates need follow-up right now." })] })] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("h3", { className: "mb-4 font-display text-sm font-bold text-[#26374b]", children: ["Follow-up Reminders (", followUps.length, ")"] }), _jsxs("div", { className: "space-y-3", children: [followUps.map((f) => (_jsxs("div", { className: `flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-xs ${f.is_completed ? 'border-slate-100 bg-slate-50 opacity-70' : 'border-amber-200 bg-amber-50/30'} ${f.lead_id === followUpLeadId ? 'ring-2 ring-amber-400' : ''}`, children: [_jsxs("div", { children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx("span", { className: "font-bold text-[#26374b]", children: f.lead_name }), _jsx("span", { className: "rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700", children: f.lead_language })] }), _jsx("p", { className: "mt-1 text-slate-600", children: f.note }), _jsxs("p", { className: "mt-1 text-[11px] text-slate-400", children: ["Scheduled: ", new Date(f.scheduled_at).toLocaleString('en-IN')] })] }), _jsxs("div", { className: "flex items-center gap-2", children: [_jsx("button", { onClick: () => setSelectedLeadId(f.lead_id), className: "rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50", children: "Open Lead" }), !f.is_completed && _jsxs("button", { onClick: async () => { await portalApi.completeFollowUp(f.id); await loadAll(); }, className: "inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700", children: [_jsx(CheckCircle2, { className: "h-3.5 w-3.5" }), " Mark Done"] })] })] }, f.id))), followUps.length === 0 && _jsx("p", { className: "text-xs text-slate-500", children: "No follow-ups scheduled." }), followUpLeadId && !followUps.some((f) => f.lead_id === followUpLeadId) && (_jsx("p", { className: "rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500", children: "No follow-up scheduled for this candidate yet. Open the lead from My Work and use \u201CSchedule Follow-up\u201D in the drawer to create one." }))] })] })] })), activeTab === 'announcements' && (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-4 flex items-center gap-2", children: [_jsx(Megaphone, { className: "h-4 w-4 text-amber-600" }), _jsxs("div", { children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Team Announcements" }), _jsx("p", { className: "text-[11px] text-slate-500", children: "All announcements from your Team Lead and Admin \u2014 they stay here permanently." })] })] }), _jsxs("div", { className: "space-y-3", children: [allAnnouncements.map((a) => {
                                const isNew = announcements.some((p) => p.id === a.id);
                                return (_jsxs("div", { className: `rounded-xl border p-4 text-xs ${isNew ? 'border-blue-300 bg-blue-50/50' : 'border-slate-200 bg-white'}`, children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx("span", { className: "font-bold text-[#26374b]", children: a.title }), isNew && _jsx("span", { className: "rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white", children: "New" })] }), _jsx("span", { className: "text-[11px] text-slate-400", children: formatRelativeTime(a.created_at) })] }), _jsx("p", { className: "mt-1 whitespace-pre-wrap text-slate-600", children: a.message }), _jsxs("p", { className: "mt-2 text-[11px] font-medium text-slate-400", children: ["From ", a.created_by_name, a.team_name ? ` • ${a.team_name}` : ''] }), isNew && (_jsx("button", { onClick: () => handleAckAnnouncement(a.id), className: "mt-3 rounded-lg bg-[#26374b] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#16294d]", children: "Mark as Read" }))] }, a.id));
                            }), allAnnouncements.length === 0 && (_jsx("p", { className: "py-10 text-center text-xs text-slate-500", children: "No announcements yet. Updates from your Team Lead will appear here." }))] })] })), refModalOpen && canSubmitReferral && (_jsx("div", { className: "fixed inset-0 z-50 flex items-start justify-center bg-[#17283d]/60 p-4 backdrop-blur-xs", onClick: () => setRefModalOpen(false), children: _jsxs("form", { onSubmit: handleSubmitReferral, onClick: (e) => e.stopPropagation(), className: "max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl", children: [_jsxs("div", { children: [_jsx("h3", { className: "font-display text-base font-bold text-[#26374b]", children: "Add Personal Referral" }), _jsxs("p", { className: "text-xs text-slate-500", children: ["Referral incentive: \u20B9", incentiveAmounts?.selfReferral ?? 1000, " after retention."] })] }), refError && _jsx("div", { className: "rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700", children: refError }), (() => {
                            const jdJob = jobs.find((j) => j.id === refForm.job_opening_id) || jobs[0];
                            if (!jdJob)
                                return null;
                            return (_jsxs("div", { className: "rounded-xl border border-blue-100 bg-blue-50/50 p-3", children: [_jsxs("p", { className: "text-[11px] font-bold uppercase tracking-wide text-blue-700", children: ["Job Description \u2014 ", jdJob.title, jdJob.client_name ? ` • ${jdJob.client_name}` : ''] }), _jsx("div", { className: "mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white p-2.5 text-[11px] leading-relaxed text-slate-600 ring-1 ring-slate-100", children: jdJob.description || 'No JD posted yet — refer against the role title above.' })] }));
                        })(), _jsxs("div", { className: "grid grid-cols-1 gap-3 sm:grid-cols-3", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Candidate Name" }), _jsx("input", { required: true, value: refForm.full_name, onChange: (e) => setRefForm({ ...refForm, full_name: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Phone" }), _jsx("input", { required: true, value: refForm.phone, onChange: (e) => setRefForm({ ...refForm, phone: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Email *" }), _jsx("input", { required: true, type: "email", value: refForm.email, onChange: (e) => setRefForm({ ...refForm, email: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Language" }), _jsx("select", { value: refForm.preferred_language, onChange: (e) => setRefForm({ ...refForm, preferred_language: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs", children: COMMON_LANGUAGES.map((l) => _jsx("option", { value: l, children: l }, l)) })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Education" }), _jsx("input", { value: refForm.education, onChange: (e) => setRefForm({ ...refForm, education: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "City" }), _jsx("input", { value: refForm.city, onChange: (e) => setRefForm({ ...refForm, city: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Occupation" }), _jsx("input", { value: refForm.occupation, onChange: (e) => setRefForm({ ...refForm, occupation: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Region" }), _jsx("input", { value: refForm.region, onChange: (e) => setRefForm({ ...refForm, region: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Job Opening" }), _jsxs("select", { value: refForm.job_opening_id, onChange: (e) => setRefForm({ ...refForm, job_opening_id: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs", children: [_jsx("option", { value: "", children: "Team default opening" }), jobs.map((j) => _jsxs("option", { value: j.id, children: [j.title, " (", j.client_name, ")"] }, j.id))] })] })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Note" }), _jsx("input", { value: refForm.remark, onChange: (e) => setRefForm({ ...refForm, remark: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsxs("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: ["Candidate Resume ", refResumeRequired && '*', " ", _jsxs("span", { className: "font-normal text-slate-400", children: ["(PDF/DOC/DOCX/JPG/PNG, max 10 MB", refResumeRequired ? '' : ', optional', ")"] })] }), _jsx("input", { required: refResumeRequired, type: "file", accept: ".pdf,.doc,.docx,.jpg,.jpeg,.png", onChange: (e) => {
                                        const f = e.target.files?.[0] || null;
                                        if (f && f.size > 10 * 1024 * 1024) {
                                            setRefError('Resume must be 10 MB or smaller.');
                                            e.target.value = '';
                                            setRefResume(null);
                                            return;
                                        }
                                        setRefError(null);
                                        setRefResume(f);
                                    }, className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-slate-700" }), refResume && _jsxs("p", { className: "mt-1 text-[11px] text-emerald-700", children: ["Attached: ", refResume.name, " (", (refResume.size / 1024 / 1024).toFixed(2), " MB)"] })] }), _jsxs("label", { className: "flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700", children: [_jsx("input", { type: "checkbox", checked: refConsent, onChange: (e) => setRefConsent(e.target.checked), className: "mt-0.5" }), _jsx("span", { children: "I confirm the candidate consented to be contacted and referred." })] }), _jsxs("div", { className: "flex justify-end gap-2", children: [_jsx("button", { type: "button", onClick: () => setRefModalOpen(false), className: "rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700", children: "Cancel" }), _jsx("button", { type: "submit", className: "rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white", children: "Submit Referral" })] })] }) })), announcements.length > 0 && (() => {
                const current = announcements[announcements.length - 1];
                return (_jsx("div", { className: "fixed inset-0 z-[100] flex items-start justify-center bg-[#17283d]/70 p-4 backdrop-blur-sm", children: _jsxs("div", { className: "w-full max-w-md animate-scale-in overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10", children: [_jsxs("div", { className: "relative bg-gradient-to-br from-[#26374b] via-[#1e3a8a] to-[#4e78bb] px-6 pt-6 pb-8", children: [_jsx("div", { className: "pointer-events-none absolute -top-10 -right-10 h-32 w-32 rounded-full bg-violet-400/30 blur-2xl" }), _jsx("div", { className: "pointer-events-none absolute -bottom-12 -left-8 h-32 w-32 rounded-full bg-blue-400/30 blur-2xl" }), _jsxs("div", { className: "relative flex items-start gap-3", children: [_jsx("div", { className: "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/25 backdrop-blur", children: _jsx(Megaphone, { className: "h-5 w-5" }) }), _jsxs("div", { className: "min-w-0 pt-0.5", children: [_jsxs("p", { className: "text-[10px] font-bold tracking-[0.14em] text-blue-200 uppercase", children: ["Team Update", current.team_name ? ` • ${current.team_name}` : ''] }), _jsx("h3", { className: "mt-1 font-display text-lg leading-snug font-bold text-white", children: current.title })] })] }), _jsxs("p", { className: "relative mt-3 text-[11px] font-medium text-blue-100/90", children: ["From ", current.created_by_name, " \u2022 ", formatRelativeTime(current.created_at), announcements.length > 1 && _jsxs("span", { className: "ml-2 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white", children: ["+", announcements.length - 1, " more"] })] })] }), _jsxs("div", { className: "px-6 py-5", children: [_jsx("p", { className: "max-h-52 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-slate-700", children: current.message }), _jsx("button", { onClick: () => handleAckAnnouncement(current.id), className: "mt-5 w-full rounded-xl bg-gradient-to-r from-[#26374b] to-[#4e78bb] px-4 py-2.5 text-sm font-bold text-white shadow-md transition hover:opacity-90 active:scale-[0.99]", children: "OK, Got It" }), _jsx("p", { className: "mt-2.5 text-center text-[10px] font-medium text-slate-400", children: "Please acknowledge this update to continue" })] })] }) }));
            })(), _jsx(FreelancerWatermark, { name: user?.full_name || '', userId: user?.id || '' }), _jsx(LeadDetailDrawer, { leadId: selectedLeadId, userRole: "recruiter", jobs: jobs, onClose: () => {
                    setSelectedLeadId(null);
                    setDrawerFocus(null);
                    setDrawerAction('');
                }, focusSection: drawerFocus, initialAction: drawerAction || undefined, onUpdated: loadAll, revealedPhone: revealedContact?.leadId === selectedLeadId ? revealedContact.phone : null, revealedEmail: revealedContact?.leadId === selectedLeadId ? revealedContact.email : null, onRevealContact: () => selectedLeadId && handleRevealContact(selectedLeadId), onHideContact: handleHideContact, contactBusy: contactBusy })] }));
}
function FreelancerWatermark({ name, userId }) {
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
    return (_jsx("div", { className: "pointer-events-none fixed inset-0 z-40 overflow-hidden", "aria-hidden": "true", children: tiles.map((pos, i) => (_jsx("span", { className: "absolute whitespace-nowrap text-[11px] font-semibold text-[#26374b]/[0.045]", style: { left: pos.left, top: pos.top, transform: 'rotate(-18deg)' }, children: stamp }, i))) }));
}
