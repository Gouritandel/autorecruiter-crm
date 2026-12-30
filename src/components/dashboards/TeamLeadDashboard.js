import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, ArrowLeftRight, Briefcase, CheckCircle2, FileSpreadsheet, Gift, LayoutDashboard, Megaphone, PhoneCall, Search, TrendingUp, Trash2, Upload, Users, Wallet, } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../../context/AuthContext';
import { portalApi } from '../../services/dataProvider';
import { CLASSIFICATION_LABELS, SLOT_LABELS, } from '../../types/portal';
import { DashboardShell } from '../layout/DashboardShell';
import { KpiCard } from '../common/KpiCard';
import { StatusBadge } from '../common/StatusBadge';
import { LeadDetailDrawer } from '../common/LeadDetailDrawer';
import { WorkSessionsPanel } from '../common/WorkSessionsPanel';
import { exportTeamLeadsExcel, extractClientFeedbackFile, } from '../../utils/excelFeatures';
import { formatRelativeTime } from '../../utils/statusStyles';
const poolRequestKey = (teamId, jobId) => `${teamId}:${jobId}`;
export function TeamLeadDashboard() {
    const { user } = useAuth();
    const TL_TAB_KEY = 'reqra_tl_tab';
    const TL_VALID_TABS = ['overview', 'my-team', 'team-work', 'approvals', 'updates', 'referrals', 'announcements', 'circulation', 'pool', 'jobs', 'attendance', 'payouts'];
    const [activeTab, setActiveTabState] = useState(() => {
        const saved = typeof window !== 'undefined' ? localStorage.getItem(TL_TAB_KEY) : null;
        if (saved === 'pipeline')
            return 'team-work';
        if (saved === 'team')
            return 'my-team';
        return saved && TL_VALID_TABS.includes(saved) ? saved : 'overview';
    });
    const setActiveTab = (id) => {
        const tab = id === 'pipeline' ? 'team-work' : id === 'team' ? 'my-team' : id;
        setActiveTabState(tab);
        try {
            localStorage.setItem(TL_TAB_KEY, tab);
        }
        catch { /* ignore */ }
    };
    const [teams, setTeams] = useState([]);
    const [selectedTeamId, setSelectedTeamId] = useState('all');
    const [allTeamUsers, setTeamUsers] = useState([]);
    const [allPoolRecruiters, setPoolRecruiters] = useState([]);
    const [portalSettings, setPortalSettings] = useState(null);
    const [selectedRecruiterJobId, setSelectedRecruiterJobId] = useState('');
    const [reassignmentJobSelections, setReassignmentJobSelections] = useState({});
    const [reassigningRecruiterId, setReassigningRecruiterId] = useState(null);
    const [poolRecruiterRequestCounts, setPoolRecruiterRequestCounts] = useState({});
    const [poolRequestTargets, setPoolRequestTargets] = useState({});
    const [poolRequestClickCounts, setPoolRequestClickCounts] = useState({});
    const [poolRequesting, setPoolRequesting] = useState(false);
    const [allLeads, setLeads] = useState([]);
    const [allJobs, setJobs] = useState([]);
    const [allFollowUps, setFollowUps] = useState([]);
    const [analytics, setAnalytics] = useState(null);
    const [notifications, setNotifications] = useState([]);
    const [workSessions, setWorkSessions] = useState(null);
    const [wsPeriod, setWsPeriod] = useState('today');
    const [announcements, setAnnouncements] = useState([]);
    const [annTitle, setAnnTitle] = useState('');
    const [annMessage, setAnnMessage] = useState('');
    const [annSending, setAnnSending] = useState(false);
    // Slot 2 Cross-Client Circulation state
    const [slot2Scope, setSlot2Scope] = useState('other_clients');
    const [slot2Leads, setSlot2Leads] = useState([]);
    const [circulations, setCirculations] = useState([]);
    const [leadRequests, setLeadRequests] = useState([]);
    const [leadTransfers, setLeadTransfers] = useState([]);
    const [allTeamActivity, setTeamActivity] = useState([]);
    const [actDateFilter, setActDateFilter] = useState('');
    const [actRecruiterFilter, setActRecruiterFilter] = useState('all');
    const [sharedPool, setSharedPool] = useState([]);
    const [circulationTargets, setCirculationTargets] = useState([]);
    const [selectedSlot2Ids, setSelectedSlot2Ids] = useState([]);
    const [targetTeamId, setTargetTeamId] = useState('');
    const [selectedLeadId, setSelectedLeadId] = useState(null);
    const [search, setSearch] = useState('');
    const [assigneeFilter, setAssigneeFilter] = useState('all');
    const [workView, setWorkView] = useState('scheduled');
    const [exportFilter, setExportFilter] = useState('all');
    const [feedbackBusy, setFeedbackBusy] = useState(false);
    const feedbackFileRef = useRef(null);
    const [jobForm, setJobForm] = useState({
        team_id: '',
        job_code: '',
        title: '',
        city: '',
        salary_range: '',
        positions_total: '10',
        is_priority: false,
        description: '',
    });
    const [toast, setToast] = useState(null);
    const [errorMsg, setErrorMsg] = useState(null);
    const showToast = (msg) => {
        setToast(msg);
        setTimeout(() => setToast(null), 4000);
    };
    const handlePostAnnouncement = async (e) => {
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
        }
        catch (err) {
            setErrorMsg(err instanceof Error ? err.message : 'Failed to send update');
        }
        finally {
            setAnnSending(false);
        }
    };
    const loadAll = useCallback(async () => {
        const [tm, us, ld, jb, fu, an, nt, s2, circ, ct, reqs, trs, pool, ann, act, poolRecs, poolRecCounts, st] = await Promise.all([
            portalApi.getTeams(),
            portalApi.getUsers(),
            portalApi.getLeads({ teamId: selectedTeamId }),
            portalApi.getJobs(),
            portalApi.getFollowUps(),
            portalApi.getAnalytics('monthly', selectedTeamId),
            portalApi.getNotifications(),
            portalApi.getSlot2Pool(slot2Scope),
            portalApi.getCirculations(),
            portalApi.getCirculationTargets(),
            portalApi.getLeadRequests(),
            portalApi.getLeadTransfers(),
            portalApi.getSharedPool({}),
            portalApi.getAnnouncements().catch(() => []),
            portalApi.getTeamActivity().catch(() => []),
            portalApi.getPoolRecruiters().catch(() => []),
            portalApi.getPoolRecruiterRequestCounts(),
            portalApi.getSettings().catch(() => null),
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
        setPoolRecruiters(poolRecs);
        setPoolRecruiterRequestCounts(Object.fromEntries(poolRecCounts.map((count) => [poolRequestKey(count.team_id, count.job_opening_id), { requested: count.requested, assigned: count.assigned, waiting: count.waiting }])));
        setPortalSettings(st);
    }, [selectedTeamId, slot2Scope]);
    const loadWorkSessions = useCallback(async () => {
        const ws = await portalApi.getWorkSessions({
            period: wsPeriod,
            teamId: selectedTeamId === 'all' ? undefined : selectedTeamId,
        }).catch(() => null);
        setWorkSessions(ws);
    }, [selectedTeamId, wsPeriod]);
    useEffect(() => {
        loadWorkSessions();
    }, [loadWorkSessions]);
    // Live refresh notifications and team freelancer login/logout hours every 15s
    useEffect(() => {
        const interval = window.setInterval(() => {
            portalApi.getNotifications().then(setNotifications).catch(() => undefined);
            portalApi.getTeamActivity().then(setTeamActivity).catch(() => undefined);
            portalApi.getLeads({ teamId: selectedTeamId }).then(setLeads).catch(() => undefined);
            portalApi.getPoolRecruiterRequestCounts().then((counts) => setPoolRecruiterRequestCounts(Object.fromEntries(counts.map((count) => [poolRequestKey(count.team_id, count.job_opening_id), { requested: count.requested, assigned: count.assigned, waiting: count.waiting }])))).catch(() => undefined);
            portalApi.getPoolRecruiters().then(setPoolRecruiters).catch(() => undefined);
            portalApi.getUsers().then((users) => setTeamUsers(users.filter((u) => u.role === 'recruiter'))).catch(() => undefined);
            loadWorkSessions();
        }, 15000);
        return () => window.clearInterval(interval);
    }, [loadWorkSessions, selectedTeamId]);
    useEffect(() => {
        loadAll();
    }, [loadAll]);
    // Close the lead drawer when switching tabs
    useEffect(() => {
        setSelectedLeadId(null);
    }, [activeTab]);
    const activeClientTeams = teams.filter((team) => team.is_active && team.client_id);
    const selectedTeam = activeClientTeams.find((team) => team.id === selectedTeamId);
    const primaryTeam = selectedTeam || teams[0];
    const leads = allLeads;
    const teamUsers = selectedTeamId === 'all'
        ? allTeamUsers
        : allTeamUsers.filter((teamUser) => teamUser.team_id === selectedTeamId);
    const jobs = selectedTeamId === 'all'
        ? allJobs
        : allJobs.filter((job) => job.client_id === selectedTeam?.client_id || job.id === selectedTeam?.job_opening_id);
    const openRecruitmentJobs = jobs.filter((job) => job.status === 'open');
    const allOpenRecruitmentJobs = allJobs.filter((job) => job.status === 'open');
    const getRecruiterAssignmentTeam = (job, preferredTeamId) => {
        const eligibleTeams = activeClientTeams.filter((team) => team.client_id === job.client_id || team.job_opening_id === job.id);
        return eligibleTeams.find((team) => team.id === preferredTeamId) || eligibleTeams.find((team) => team.id === selectedTeamId) || eligibleTeams[0];
    };
    const selectedRecruitmentJob = openRecruitmentJobs.find((job) => job.id === selectedRecruiterJobId);
    const recruiterRequestTeam = selectedRecruitmentJob ? getRecruiterAssignmentTeam(selectedRecruitmentJob) : undefined;
    const selectedPoolRequestKey = selectedRecruitmentJob && recruiterRequestTeam
        ? poolRequestKey(recruiterRequestTeam.id, selectedRecruitmentJob.id)
        : "";
    const selectedJobRequestCounts = selectedPoolRequestKey
        ? poolRecruiterRequestCounts[selectedPoolRequestKey] || { requested: 0, assigned: 0, waiting: 0 }
        : { requested: 0, assigned: 0, waiting: 0 };
    const actualAssignedRecruiterCount = selectedRecruitmentJob && recruiterRequestTeam
        ? allPoolRecruiters.filter((recruiter) => recruiter.is_active &&
            recruiter.team_id === recruiterRequestTeam.id &&
            recruiter.job_opening_id === selectedRecruitmentJob.id).length
        : 0;
    const selectedJobRequestTarget = selectedRecruitmentJob
        ? Math.max(
            Number(poolRequestTargets[selectedPoolRequestKey] || 0),
            Number(selectedJobRequestCounts.requested || 0),
            Number(selectedJobRequestCounts.assigned || 0),
            actualAssignedRecruiterCount,
        )
        : 0;
    const selectedRecruiterClickCount = selectedRecruitmentJob
        ? Number(poolRequestClickCounts[selectedPoolRequestKey] || 0)
        : 0;
    const selectedRecruiterAssignedCount = selectedRecruitmentJob
        ? actualAssignedRecruiterCount
        : 0;
    const selectedLeadIds = new Set(leads.map((lead) => lead.id));
    const followUps = selectedTeamId === 'all'
        ? allFollowUps
        : allFollowUps.filter((followUp) => selectedLeadIds.has(followUp.lead_id));
    const teamActivity = selectedTeamId === 'all'
        ? allTeamActivity
        : allTeamActivity.filter((activity) => selectedLeadIds.has(activity.lead_id));
    const poolRecruiters = selectedTeamId === 'all'
        ? allPoolRecruiters
        : allPoolRecruiters.filter((recruiter) => recruiter.in_pool || recruiter.team_id === selectedTeamId);
    const activePoolRecruiterCount = poolRecruiters.filter((recruiter) => recruiter.in_pool && recruiter.is_active).length;
    const jobTargetTeam = activeClientTeams.find((team) => team.id === jobForm.team_id) || selectedTeam || activeClientTeams[0];
    const filteredJobs = jobs;
    const unassignedCount = leads.filter((l) => !l.assigned_to).length;
    const expiredCarryoverCount = leads.filter((l) => Boolean(l.assigned_to) &&
        Boolean(l.carryover_expires_at) &&
        new Date(l.carryover_expires_at).getTime() <= Date.now() &&
        ['New Lead', 'Contacted', 'Not Reachable', 'Follow-up'].includes(l.status)).length;
    const referralLeads = leads.filter((l) => l.slot === 'slot3_referral' || l.lead_kind === 'self_referral' || Boolean(l.referred_by));
    const navItems = [
        { id: 'overview', label: 'Overview', icon: LayoutDashboard },
        { id: 'my-team', label: 'My Team', icon: Users, badge: teamUsers.length },
        { id: 'team-work', label: 'My Work', icon: FileSpreadsheet, badge: leads.filter((l) => l.status === 'Interview Scheduled').length },
        { id: 'updates', label: 'Team Activity', icon: Activity },
        { id: 'announcements', label: 'Updates', icon: Megaphone, badge: announcements.filter((a) => a.is_active).length },
        { id: 'jobs', label: 'Jobs', icon: Briefcase, badge: jobs.filter((j) => j.status === 'open').length },
        { id: 'referrals', label: 'Referrals', icon: Gift, badge: referralLeads.length },
        { id: 'payouts', label: 'Incentives & Payouts', icon: Wallet },
    ];
    const handleExportWorkLeads = async () => {
        if (filteredLeads.length === 0)
            return;
        try {
            await exportTeamLeadsExcel(filteredLeads);
        }
        catch (error) {
            showToast(`Excel export failed: ${error.message}`);
            return;
        }
        try {
            await portalApi.markLeadsExported(filteredLeads.map((l) => l.id));
            showToast(`Exported ${filteredLeads.length} candidate(s) — marked as downloaded.`);
            await loadAll();
        }
        catch {
            showToast(`Exported ${filteredLeads.length} candidate(s).`);
        }
    };
    const handleFeedbackFile = async (file) => {
        setFeedbackBusy(true);
        setErrorMsg(null);
        try {
            const extracted = await extractClientFeedbackFile(file);
            if (extracted.rows.length === 0) {
                setErrorMsg('No feedback rows found. Include Candidate ID or Candidate Name/Phone, plus a Status column.');
                return;
            }
            if (!extracted.hasStatusColumn) {
                setErrorMsg('No Status/Result column found. Expected Candidate ID, Job ID, Status, and optional Remark columns.');
                return;
            }
            const res = await portalApi.importClientFeedback(extracted.rows);
            const unmatchedNote = res.unmatched.length > 0 ? ` • ${res.unmatched.length} not matched: ${res.unmatched.slice(0, 5).join(', ')}${res.unmatched.length > 5 ? '…' : ''}` : '';
            const ambiguousNote = res.ambiguous?.length ? ` • Ambiguous: ${res.ambiguous.slice(0, 5).join(', ')}${res.ambiguous.length > 5 ? '…' : ''}` : '';
            const unassignedNote = res.unassignedRecruiters?.length ? ` • Selected without recruiter: ${res.unassignedRecruiters.slice(0, 5).join(', ')}${res.unassignedRecruiters.length > 5 ? '…' : ''}` : '';
            showToast(`Interview outcomes imported: ${res.updated} updated, ${res.skipped} skipped, ${res.incentivesCreated ?? 0} new incentives, ${res.incentivesRemoved ?? 0} unpaid incentives removed${unmatchedNote}${ambiguousNote}${unassignedNote}`);
            await loadAll();
        }
        catch (err) {
            setErrorMsg(err.message);
        }
        finally {
            setFeedbackBusy(false);
            if (feedbackFileRef.current)
                feedbackFileRef.current.value = '';
        }
    };
    const handleCirculateSlot2 = async () => {
        const destId = slot2Scope === 'other_clients' ? primaryTeam?.id || '' : targetTeamId;
        if (!destId || selectedSlot2Ids.length === 0)
            return;
        try {
            const res = await portalApi.circulateSlot2Leads(selectedSlot2Ids, destId);
            showToast(`Circulated ${res.circulatedCount} Slot 2 candidate(s) for fresh language distribution.`);
            setSelectedSlot2Ids([]);
            await loadAll();
        }
        catch (err) {
            setErrorMsg(err.message);
        }
    };
    const handleDecideRequest = async (id, decision) => {
        try {
            const res = await portalApi.decideLeadRequest(id, decision);
            showToast(decision === 'approve' ? `Approved. Assigned ${res.assignedCount ?? 0} additional lead(s).` : 'Lead request rejected.');
            await loadAll();
        }
        catch (err) {
            setErrorMsg(err.message);
        }
    };
    const handleDeleteAnnouncement = async (id) => {
        try {
            await portalApi.deleteAnnouncement(id);
            showToast('Announcement deleted.');
            await loadAll();
        }
        catch (err) {
            setErrorMsg(err.message);
        }
    };
    const handleReferralDecision = async (leadId, decision) => {
        try {
            await portalApi.decideReferral(leadId, decision);
            showToast(decision === 'approve'
                ? 'Referral approved — the self-referral incentive is now eligible on conversion.'
                : 'Referral rejected.');
            await loadAll();
        }
        catch (err) {
            setErrorMsg(err.message);
        }
    };
    const handleDecideTransfer = async (id, decision) => {
        try {
            await portalApi.decideLeadTransfer(id, decision);
            showToast(decision === 'approve' ? 'Transfer approved and candidate reassigned.' : 'Transfer rejected.');
            await loadAll();
        }
        catch (err) {
            setErrorMsg(err.message);
        }
    };
    const handleCreateJob = async (e) => {
        e.preventDefault();
        if (!jobTargetTeam) {
            setErrorMsg('No active client team is assigned to you. Ask Admin to assign one before publishing a role.');
            return;
        }
        const positionsTotal = Number(jobForm.positions_total);
        if (!Number.isSafeInteger(positionsTotal) || positionsTotal < 1) {
            setErrorMsg('Openings must be a whole number greater than zero.');
            return;
        }
        try {
            const createdJob = await portalApi.createJob({
                ...jobForm,
                team_id: jobTargetTeam.id,
                department: 'Operations',
                city: jobForm.city.trim(),
                min_education: 'Any',
                positions_total: positionsTotal,
            });
            setJobForm({
                team_id: jobTargetTeam.id,
                job_code: '',
                title: '',
                city: '',
                salary_range: '',
                positions_total: '10',
                is_priority: false,
                description: '',
            });
            showToast(`Role "${jobForm.title}" published for ${jobTargetTeam.client_name || 'your client'}. Job ID: ${createdJob.job_code}.`);
            await loadAll();
        }
        catch (err) {
            setErrorMsg(err.message);
        }
    };
    const isReferralLead = (l) => l.slot === 'slot3_referral' || l.lead_kind === 'self_referral' || Boolean(l.referred_by);
    const filteredLeads = leads.filter((l) => {
        const isReferral = isReferralLead(l);
        if (workView === 'scheduled' && (l.status !== 'Interview Scheduled' || isReferral))
            return false;
        if (workView === 'referral' && !isReferral)
            return false;
        if (exportFilter === 'pending' && l.client_exported_at)
            return false;
        if (exportFilter === 'downloaded' && !l.client_exported_at)
            return false;
        if (assigneeFilter === 'unassigned' && l.assigned_to)
            return false;
        if (assigneeFilter !== 'all' && assigneeFilter !== 'unassigned' && l.assigned_to !== assigneeFilter)
            return false;
        if (search) {
            const q = search.toLowerCase();
            return (l.full_name.toLowerCase().includes(q) ||
                l.phone.toLowerCase().includes(q) ||
                l.city.toLowerCase().includes(q) ||
                l.preferred_language.toLowerCase().includes(q) ||
                l.slot2_reason.toLowerCase().includes(q));
        }
        return true;
    });
    const scheduledCount = leads.filter((l) => l.status === 'Interview Scheduled').length;
    const metrics = analytics?.metrics;
    const teamContextLabel = selectedTeam
        ? `${selectedTeam.client_name || 'Client Unassigned'} • ${selectedTeam.daily_recruiter_quota || 10} leads/recruiter/day (${selectedTeam.carryover_days || 2}-day carryover)`
        : teams.length > 1
            ? `All ${teams.length} client teams • shared recruiter pool with exclusive team assignment`
            : primaryTeam
                ? `${primaryTeam.client_name ? `${primaryTeam.client_name}` : 'Client Unassigned'}${primaryTeam.job_title ? ` • ${primaryTeam.job_title}` : ''} • ${primaryTeam.daily_recruiter_quota || 10} leads/recruiter/day (${primaryTeam.carryover_days || 2}-day carryover)`
                : `Lead: ${user?.full_name}`;
    return (_jsxs(DashboardShell, { navItems: navItems, activeTab: activeTab, onTabChange: setActiveTab, title: selectedTeam ? `${selectedTeam.name} — Team Lead Desk` : teams.length > 1 ? 'Team Lead Desk' : primaryTeam ? `${primaryTeam.name} — Team Lead Desk` : 'Team Lead Desk', subtitle: teamContextLabel, notifications: notifications, onRefreshNotifications: loadAll, children: [toast && (_jsxs("div", { className: "mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800", children: [_jsx(CheckCircle2, { className: "h-4 w-4 shrink-0" }), _jsx("span", { children: toast })] })), errorMsg && (_jsxs("div", { className: "mb-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700", children: [_jsx(AlertTriangle, { className: "h-4 w-4 shrink-0" }), _jsx("span", { children: errorMsg })] })), activeClientTeams.length > 1 && (_jsxs("div", { className: "mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3", children: [_jsxs("div", { children: [_jsx("p", { className: "text-xs font-bold text-[#26374b]", children: "Client team view" }), _jsx("p", { className: "text-[11px] text-slate-600", children: "Choose a client team to focus its JDs, recruiters, leads, and activity." })] }), _jsxs("select", { "aria-label": "Client team view", value: selectedTeamId, onChange: (e) => {
                            const teamId = e.target.value;
                            setSelectedTeamId(teamId);
                            if (teamId !== 'all')
                                setJobForm((form) => ({ ...form, team_id: teamId }));
                        }, className: "min-w-56 rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700", children: [_jsx("option", { value: "all", children: "All client teams" }), activeClientTeams.map((team) => (_jsxs("option", { value: team.id, children: [team.client_name || 'Client', " \u2014 ", team.name] }, team.id)))] })] })), activeTab === 'overview' && metrics && (_jsxs("div", { className: "space-y-6", children: [_jsxs("div", { className: "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5", children: [_jsx(KpiCard, { label: "Team Leads Pool", value: metrics.totalLeads, subtitle: `${unassignedCount} awaiting distribution`, icon: Users, accent: "navy", onClick: () => setActiveTab('pipeline') }), _jsx(KpiCard, { label: "Pending Calls", value: metrics.pendingCalls, subtitle: `${expiredCarryoverCount} past 2d • ${followUps.filter((f) => !f.is_completed).length} follow-ups`, icon: PhoneCall, accent: "amber", onClick: () => setActiveTab('updates') }), _jsx(KpiCard, { label: "Slot 1 (Yes)", value: leads.filter((l) => l.slot === 'slot1_yes').length, subtitle: "Confirmed client prospects", icon: CheckCircle2, accent: "emerald", onClick: () => setActiveTab('pipeline') }), _jsx(KpiCard, { label: "Slot 2 (Reason)", value: leads.filter((l) => l.slot === 'slot2_reason').length, subtitle: "Ready for cross-client pool", icon: ArrowLeftRight, accent: "violet", onClick: () => setActiveTab('pipeline') }), _jsx(KpiCard, { label: "Conversions", value: metrics.conversions, subtitle: `${metrics.joined} joined (${metrics.conversionRate}%)`, icon: TrendingUp, accent: "blue", progress: metrics.conversionRate, onClick: () => setActiveTab('updates') })] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsx("div", { className: "flex flex-wrap items-center justify-between gap-2", children: _jsxs("div", { children: [_jsxs("h3", { className: "flex items-center gap-2 font-display text-sm font-bold text-[#26374b]", children: [_jsx(Megaphone, { className: "h-4 w-4 text-[#4e78bb]" }), " Post Update to Freelancers"] }), _jsx("p", { className: "mt-0.5 text-xs text-slate-500", children: "Freelancers on your team will see this as a popup they must acknowledge with OK." })] }) }), _jsxs("form", { onSubmit: handlePostAnnouncement, className: "mt-4 grid grid-cols-1 gap-3 lg:grid-cols-12", children: [_jsx("input", { value: annTitle, onChange: (e) => setAnnTitle(e.target.value), placeholder: "Update title (e.g. New shift timings from Monday)", className: "rounded-lg border border-slate-300 px-3 py-2 text-xs lg:col-span-4", maxLength: 140 }), _jsx("input", { value: annMessage, onChange: (e) => setAnnMessage(e.target.value), placeholder: "Message shown in the popup...", className: "rounded-lg border border-slate-300 px-3 py-2 text-xs lg:col-span-7", maxLength: 2000 }), _jsx("button", { type: "submit", disabled: annSending, className: "rounded-lg bg-gradient-to-r from-[#26374b] to-[#4e78bb] px-4 py-2 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-60 lg:col-span-1", children: annSending ? 'Sending...' : 'Send' })] }), announcements.length > 0 && (_jsx("div", { className: "mt-4 space-y-2 border-t border-slate-100 pt-3", children: announcements.slice(0, 5).map((a) => (_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs", children: [_jsxs("div", { className: "min-w-0", children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: a.title }), _jsxs("p", { className: "truncate text-[11px] text-slate-500", children: [a.message, " \u2022 ", formatRelativeTime(a.created_at)] })] }), _jsxs("span", { className: "rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700", children: [a.acked_count ?? 0, "/", a.audience_size ?? 0, " acknowledged"] })] }, a.id))) }))] }), _jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-12", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-7", children: [_jsx("h3", { className: "mb-4 font-display text-sm font-bold text-[#26374b]", children: "Recruiter Workload & Conversion Chart" }), _jsx("div", { className: "h-72", children: _jsx(ResponsiveContainer, { width: "100%", height: "100%", children: _jsxs(BarChart, { data: analytics.recruiterPerformance, children: [_jsx(CartesianGrid, { strokeDasharray: "3 3", stroke: "#e2e8f0" }), _jsx(XAxis, { dataKey: "fullName", tick: { fontSize: 11, fill: '#64748b' } }), _jsx(YAxis, { tick: { fontSize: 11, fill: '#64748b' } }), _jsx(Tooltip, {}), _jsx(Legend, { wrapperStyle: { fontSize: 11 } }), _jsx(Bar, { dataKey: "assignedCount", name: "Assigned Leads", fill: "#26374b", radius: [4, 4, 0, 0] }), _jsx(Bar, { dataKey: "pendingCalls", name: "Pending Calls", fill: "#f59e0b", radius: [4, 4, 0, 0] }), _jsx(Bar, { dataKey: "conversions", name: "Conversions", fill: "#10b981", radius: [4, 4, 0, 0] })] }) }) })] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5", children: [_jsx("h3", { className: "mb-3 font-display text-sm font-bold text-[#26374b]", children: "Team Recruiter Activity" }), _jsxs("div", { className: "space-y-3", children: [analytics.recruiterPerformance.map((r) => (_jsxs("div", { className: "rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs", children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsxs("div", { children: [_jsx("p", { className: "font-bold text-[#26374b]", children: r.fullName }), _jsx("p", { className: "text-[11px] text-slate-500", children: r.languages.join(', ') })] }), _jsxs("span", { className: "rounded-full bg-blue-50 px-2 py-0.5 font-semibold text-blue-700", children: [r.assignedCount, " leads"] })] }), _jsxs("div", { className: "mt-2 flex items-center justify-between text-[11px] text-slate-600", children: [_jsxs("span", { children: ["Pending: ", r.pendingCalls] }), _jsxs("span", { children: ["Follow-ups: ", r.followUpsDue] }), _jsxs("span", { children: ["Conv: ", r.conversions] }), _jsxs("span", { children: ["Quota: ", r.dailyTarget, "/day"] })] }), _jsx("div", { className: "mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200", children: _jsx("div", { className: "h-full rounded-full bg-[#26374b]", style: { width: `${Math.min(100, (r.contactedCount / Math.max(1, r.dailyTarget)) * 100)}%` } }) })] }, r.recruiterId))), analytics.recruiterPerformance.length === 0 && (_jsx("p", { className: "text-xs text-slate-500", children: "No HR recruiters assigned to this team yet." }))] })] })] })] })), activeTab === 'team-work' && (_jsxs("div", { className: "space-y-4", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsxs("div", { className: "relative", children: [_jsx(Search, { className: "absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" }), _jsx("input", { type: "text", placeholder: "Search candidate, city, reason...", value: search, onChange: (e) => setSearch(e.target.value), className: "rounded-lg border border-slate-200 py-1.5 pr-3 pl-8 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsx("button", { type: "button", onClick: () => setWorkView('scheduled'), className: `rounded-lg px-3 py-1.5 text-xs font-semibold ${workView === 'scheduled' ? 'bg-[#26374b] text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`, children: "Scheduled Interview" }), _jsx("button", { type: "button", onClick: () => setWorkView('referral'), className: `rounded-lg px-3 py-1.5 text-xs font-semibold ${workView === 'referral' ? 'bg-[#26374b] text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`, children: ["Referral (", referralLeads.length, ")"] }), _jsxs("select", { value: assigneeFilter, onChange: (e) => setAssigneeFilter(e.target.value), className: "rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium", children: [_jsx("option", { value: "all", children: "All Recruiters" }), _jsx("option", { value: "unassigned", children: "Unassigned Only" }), teamUsers.map((r) => (_jsx("option", { value: r.id, children: r.full_name }, r.id)))] }), _jsxs("select", { value: exportFilter, onChange: (e) => setExportFilter(e.target.value), className: "rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium", children: [_jsx("option", { value: "pending", children: "Not Downloaded" }), _jsx("option", { value: "downloaded", children: "Downloaded" }), _jsx("option", { value: "all", children: "All" })] })] }), _jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsxs("button", { type: "button", onClick: handleExportWorkLeads, disabled: filteredLeads.length === 0, className: "inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40", children: [_jsx(FileSpreadsheet, { className: "h-3.5 w-3.5" }), "Export Excel (", filteredLeads.length, ")"] }), _jsxs("button", { type: "button", onClick: () => feedbackFileRef.current?.click(), disabled: feedbackBusy, className: "inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-40", children: [_jsx(Upload, { className: "h-3.5 w-3.5" }), feedbackBusy ? 'Importing…' : 'Import Client Feedback'] }), _jsx("input", { ref: feedbackFileRef, type: "file", accept: ".xlsx,.xls,.csv", className: "hidden", onChange: (e) => {
                                            const f = e.target.files?.[0];
                                            if (f)
                                                handleFeedbackFile(f);
                                        } })] })] }), _jsx("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: _jsxs("div", { className: "overflow-x-auto", children: [_jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-3 py-3", children: "Candidate Name" }), _jsx("th", { className: "px-3 py-3", children: "Slot" }), _jsx("th", { className: "px-3 py-3", children: "Noted Reason" }), _jsx("th", { className: "px-3 py-3", children: "Assigned Recruiter" }), _jsx("th", { className: "px-3 py-3", children: "Status" }), _jsx("th", { className: "px-3 py-3", children: "Source" }), _jsx("th", { className: "px-3 py-3", children: "2-Day Window" })] }) }), _jsx("tbody", { className: "divide-y divide-slate-100", children: filteredLeads.map((l) => {
                                                const expMs = l.carryover_expires_at ? new Date(l.carryover_expires_at).getTime() - Date.now() : null;
                                                const sourceLabel = isReferralLead(l) ? 'Referral' : 'AutoRecruiter';
                                                return (_jsxs("tr", { className: "hover:bg-blue-50/40", children: [_jsxs("td", { onClick: () => setSelectedLeadId(l.id), className: "cursor-pointer px-3 py-2.5", children: [_jsx("p", { className: "font-semibold text-[#26374b] hover:text-blue-700", children: l.full_name }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [l.phone, " \u2022 ", l.city] })] }), _jsxs("td", { className: "px-3 py-2.5", children: [_jsx("span", { className: `inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${l.slot === 'slot1_yes'
                                                                        ? 'bg-emerald-50 text-emerald-700'
                                                                        : l.slot === 'slot2_reason'
                                                                            ? 'bg-amber-50 text-amber-800'
                                                                            : l.slot === 'slot3_referral'
                                                                                ? 'bg-blue-50 text-blue-800'
                                                                                : SLOT_LABELS[l.slot] ? 'bg-slate-100 text-slate-600' : 'hidden'}`, children: SLOT_LABELS[l.slot] }), l.batch_number > 0 && _jsxs("span", { className: "ml-1 rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-bold text-violet-700", children: ["B", l.batch_number] })] }), _jsxs("td", { className: "max-w-44 px-3 py-2.5 text-[11px] text-slate-600", children: [l.slot2_reason && _jsx("p", { children: l.slot2_reason }), l.rejection_reason && _jsxs("p", { className: "text-rose-700", children: ["Reject: ", l.rejection_reason] }), !l.slot2_reason && !l.rejection_reason && _jsx("span", { className: "text-slate-400", children: "\u2014" })] }), _jsx("td", { className: "px-3 py-2.5 font-medium text-slate-700", children: l.assigned_to_name || _jsx("span", { className: "text-amber-600", children: "Unassigned" }) }), _jsxs("td", { className: "px-3 py-2.5", children: [_jsx(StatusBadge, { status: l.status }), l.interview_at && (_jsx("p", { className: "mt-0.5 text-[10px] text-slate-400", children: new Date(l.interview_at).toLocaleString('en-IN') }))] }), _jsx("td", { className: "px-3 py-2.5", children: _jsx("span", { className: `inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${sourceLabel === 'Referral'
                                                                    ? 'bg-fuchsia-50 text-fuchsia-700'
                                                                    : 'bg-slate-100 text-slate-600'}`, children: sourceLabel }) }), _jsx("td", { className: "px-3 py-2.5 text-[11px] text-slate-500", children: expMs === null
                                                                ? '—'
                                                                : expMs <= 0
                                                                    ? 'Expired'
                                                                    : `${Math.ceil(expMs / (1000 * 60 * 60))}h left` })] }, l.id));
                                            }) })] }), filteredLeads.length === 0 && (_jsxs("p", { className: "px-3 py-10 text-center text-xs text-slate-500", children: [workView === 'referral' ? 'No referral' : 'No scheduled interview', " candidates", search || assigneeFilter !== 'all' || exportFilter !== 'all' ? ' match the current filters.' : ' yet.'] }))] }) })] })), activeTab === 'approvals' && (_jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-2", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-3 flex items-center justify-between", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Additional Lead Requests" }), _jsxs("span", { className: "rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800", children: [leadRequests.filter((r) => r.status === 'pending').length, " pending"] })] }), _jsxs("div", { className: "space-y-2", children: [leadRequests.map((r) => (_jsxs("div", { className: "rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-xs", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [_jsxs("div", { children: [_jsxs("p", { className: "font-bold text-[#26374b]", children: [r.freelancer_name, " \u2022 ", r.freelancer_email] }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [r.team_name || 'Team', " \u2022 requested ", r.requested_count, " leads \u2022 ", formatRelativeTime(r.created_at)] }), r.note && _jsxs("p", { className: "mt-1 text-[11px] text-slate-600", children: ["Note: ", r.note] })] }), _jsx("span", { className: `rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${r.status === 'approved' || r.status === 'fulfilled' ? 'bg-emerald-100 text-emerald-800' : r.status === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`, children: r.status })] }), r.status === 'pending' && (_jsxs("div", { className: "mt-2 flex gap-2", children: [_jsxs("button", { onClick: () => handleDecideRequest(r.id, 'approve'), className: "rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700", children: ["Approve +", r.requested_count] }), _jsx("button", { onClick: () => handleDecideRequest(r.id, 'reject'), className: "rounded-md border border-rose-200 bg-white px-3 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50", children: "Reject" })] })), r.fulfilled_count > 0 && _jsxs("p", { className: "mt-1 text-[10px] text-slate-500", children: ["Fulfilled ", r.fulfilled_count, "/", r.requested_count, " leads"] })] }, r.id))), leadRequests.length === 0 && _jsx("p", { className: "text-xs text-slate-500", children: "No lead requests yet." })] })] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-3 flex items-center justify-between", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Candidate Transfer Requests" }), _jsxs("span", { className: "rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-bold text-violet-700", children: [leadTransfers.filter((t) => t.status === 'pending').length, " pending"] })] }), _jsxs("div", { className: "space-y-2", children: [leadTransfers.map((t) => (_jsxs("div", { className: "rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-xs", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [_jsxs("div", { children: [_jsxs("p", { className: "font-bold text-[#26374b]", children: [t.lead_name, " \u2192 ", t.to_team_name] }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [t.from_user_name, " (", t.from_team_name || 'Freelancer', ")", t.referred_by_name && t.referred_by_name !== t.from_user_name ? ` • Referred by ${t.referred_by_name}` : '', " \u2022 ", t.lead_language || '—', " \u2022 ", formatRelativeTime(t.created_at)] }), t.note && _jsxs("p", { className: "mt-1 text-[11px] text-slate-600", children: ["Note: ", t.note] }), _jsx("p", { className: "mt-1 text-[10px] font-semibold text-violet-600", children: "On conversion: referrer gets 30% \u2022 converting recruiter gets 70%" })] }), _jsx("span", { className: `rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${t.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : t.status === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`, children: t.status })] }), t.status === 'pending' && (_jsxs("div", { className: "mt-2 flex gap-2", children: [_jsx("button", { onClick: () => handleDecideTransfer(t.id, 'approve'), className: "rounded-md bg-[#26374b] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#3d5d85]", children: "Approve Transfer" }), _jsx("button", { onClick: () => handleDecideTransfer(t.id, 'reject'), className: "rounded-md border border-rose-200 bg-white px-3 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50", children: "Reject" })] }))] }, t.id))), leadTransfers.length === 0 && _jsx("p", { className: "text-xs text-slate-500", children: "No transfer requests yet." })] })] })] })), activeTab === 'updates' && (() => {
                const activityRecruiters = Array.from(new Set(teamActivity.map((a) => a.actor).filter(Boolean))).sort();
                const filteredActivity = teamActivity.filter((a) => {
                    if (actRecruiterFilter !== 'all' && a.actor !== actRecruiterFilter)
                        return false;
                    if (actDateFilter && !a.at.startsWith(actDateFilter))
                        return false;
                    return true;
                });
                return (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-4 flex flex-wrap items-center justify-between gap-3", children: [_jsxs("div", { children: [_jsxs("h3", { className: "flex items-center gap-2 font-display text-sm font-bold text-[#26374b]", children: [_jsx(Activity, { className: "h-4 w-4 text-blue-600" }), " Team Updates"] }), _jsx("p", { className: "mt-0.5 text-xs text-slate-500", children: "Latest status changes and call remarks from recruiters under your teams." })] }), _jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsx("input", { type: "date", value: actDateFilter, onChange: (e) => setActDateFilter(e.target.value), className: "rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium" }), _jsxs("select", { value: actRecruiterFilter, onChange: (e) => setActRecruiterFilter(e.target.value), className: "rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium", children: [_jsx("option", { value: "all", children: "All Recruiters" }), activityRecruiters.map((r) => (_jsx("option", { value: r, children: r }, r)))] })] })] }), _jsxs("div", { className: "space-y-2", children: [filteredActivity.map((a) => (_jsxs("button", { type: "button", onClick: () => setSelectedLeadId(a.lead_id), className: "flex w-full items-start gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2.5 text-left text-xs transition hover:border-blue-200 hover:bg-blue-50/40", children: [_jsx("span", { className: `mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${a.kind === 'status' ? 'bg-blue-50 text-blue-700' : 'bg-violet-50 text-violet-700'}`, children: a.kind === 'status' ? 'Status' : 'Remark' }), _jsx("span", { className: `mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${a.source === 'Referral' ? 'bg-fuchsia-50 text-fuchsia-700' : 'bg-slate-100 text-slate-600'}`, children: a.source || 'Assigned Lead' }), _jsxs("div", { className: "min-w-0 flex-1", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-1", children: [_jsxs("span", { className: "font-semibold text-[#26374b]", children: [a.lead_name, " ", _jsxs("span", { className: "font-normal text-slate-400", children: ["\u2022 ", a.actor] })] }), _jsx("span", { className: "shrink-0 text-[11px] text-slate-400", children: formatRelativeTime(a.at) })] }), _jsxs("p", { className: "mt-0.5 line-clamp-2 whitespace-pre-line text-slate-600", children: [_jsx("span", { className: "font-medium text-slate-700", children: a.title }), a.detail ? ` — ${a.detail}` : ''] }), a.kind === 'status' && a.lead_status === 'Interview Scheduled' && (_jsx("span", { className: "mt-1 inline-block text-[10px] font-bold text-blue-700", children: "Review interview outcome \u2192" }))] })] }, a.id))), filteredActivity.length === 0 && (_jsx("p", { className: "py-10 text-center text-xs text-slate-500", children: teamActivity.length === 0 ? 'No updates yet from your team recruiters.' : 'No updates match the selected filters.' }))] })] }));
            })(), activeTab === 'announcements' && (_jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-12", children: [_jsxs("form", { onSubmit: handlePostAnnouncement, className: "space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(Megaphone, { className: "h-4 w-4 text-amber-600" }), _jsxs("div", { children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Post Team Announcement" }), _jsxs("p", { className: "text-[11px] text-slate-500", children: ["Visible as a pop-up to the freelancers of", ' ', _jsx("span", { className: "font-semibold", children: primaryTeam?.name || 'your team' }), " only."] })] })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Title *" }), _jsx("input", { required: true, value: annTitle, onChange: (e) => setAnnTitle(e.target.value), placeholder: "e.g. New batch dropping tomorrow", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Message *" }), _jsx("textarea", { required: true, rows: 4, value: annMessage, onChange: (e) => setAnnMessage(e.target.value), placeholder: "Write the announcement for your freelancers...", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("button", { type: "submit", disabled: annSending, className: "inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#3d5d85] disabled:opacity-60", children: [_jsx(Megaphone, { className: "h-4 w-4" }), " ", annSending ? 'Sending...' : 'Post to My Team'] })] }), _jsxs("div", { className: "space-y-3 xl:col-span-7", children: [_jsxs("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: ["Announcements (", announcements.length, ")"] }), announcements.map((a) => (_jsx("div", { className: "rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs", children: _jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { className: "min-w-0", children: [_jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: a.title }), _jsx("span", { className: "rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600", children: a.audience === 'all'
                                                                ? 'Everyone'
                                                                : a.audience === 'team_lead'
                                                                    ? 'Team Leads'
                                                                    : a.audience === 'recruiter'
                                                                        ? 'Recruiters'
                                                                        : `Team: ${a.team_name || '—'}` }), !a.is_active && (_jsx("span", { className: "rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600", children: "Inactive" }))] }), _jsx("p", { className: "mt-1.5 leading-relaxed text-slate-600", children: a.message }), _jsxs("p", { className: "mt-1.5 text-[11px] text-slate-400", children: ["Posted by ", a.created_by_name, a.created_by_role ? ` (${a.created_by_role.replace('_', ' ')})` : '', " \u2022", ' ', formatRelativeTime(a.created_at)] })] }), a.can_manage && (_jsx("button", { onClick: () => handleDeleteAnnouncement(a.id), className: "shrink-0 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50", children: "Delete" }))] }) }, a.id))), announcements.length === 0 && (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500", children: "No announcements yet. Post one to notify your freelancers." }))] })] })), activeTab === 'referrals' && (_jsxs("div", { className: "space-y-6", children: [_jsx("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: _jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3", children: [_jsxs("div", { children: [_jsx("h3", { className: "font-display text-base font-bold text-[#26374b]", children: "Team Referrals" }), _jsx("p", { className: "mt-1 text-xs text-slate-500", children: "Candidates referred by your recruiters. Each conversion earns the configured self-referral incentive after the retention period." })] }), _jsxs("span", { className: "rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700", children: [referralLeads.length, " referred"] })] }) }), _jsxs("div", { className: "grid grid-cols-1 gap-4 xl:grid-cols-2", children: [referralLeads.map((l) => (_jsxs("div", { onClick: () => setSelectedLeadId(l.id), className: "cursor-pointer rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-blue-300", children: [_jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { children: [_jsx("p", { className: "font-display text-sm font-bold text-[#26374b]", children: l.full_name }), _jsxs("p", { className: "mt-0.5 text-xs text-slate-500", children: [l.phone, " \u2022 ", l.city, " \u2022 ", l.education || '—'] }), _jsxs("div", { className: "mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold", children: [_jsx("span", { className: "rounded-full bg-blue-50 px-2 py-0.5 text-blue-700 ring-1 ring-blue-200", children: l.preferred_language }), _jsx("span", { className: `rounded-full px-2 py-0.5 ring-1 ${l.classification === 'interested'
                                                                    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                                                    : l.classification === 'pending'
                                                                        ? 'bg-amber-50 text-amber-700 ring-amber-200'
                                                                        : l.classification === 'rejected'
                                                                            ? 'bg-rose-50 text-rose-700 ring-rose-200'
                                                                            : CLASSIFICATION_LABELS[l.classification] ? 'bg-slate-50 text-slate-600 ring-slate-200' : 'hidden'}`, children: CLASSIFICATION_LABELS[l.classification] }), l.consent_given && (_jsx("span", { className: "rounded-full bg-teal-50 px-2 py-0.5 text-teal-700 ring-1 ring-teal-200", children: "Consent \u2713" })), l.joined_company_at && (_jsx("span", { className: "rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 ring-1 ring-emerald-200", children: "Joined \u2713" }))] })] }), _jsx(StatusBadge, { status: l.status })] }), _jsxs("div", { className: "mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-3", children: [_jsxs("span", { children: ["Referred By: ", l.referred_by_name || l.assigned_to_name || '—'] }), _jsxs("span", { children: ["Occupation: ", l.occupation || '—'] }), _jsxs("span", { children: ["Job Preference: ", l.job_preference || '—'] }), _jsxs("span", { children: ["Region: ", l.region || '—'] }), _jsxs("span", { children: ["Client: ", l.client_name || '—'] }), _jsxs("span", { children: ["Role: ", l.job_title || '—'] }), _jsxs("span", { children: ["Submitted: ", l.created_at ? formatRelativeTime(l.created_at) : '—'] }), _jsxs("span", { children: ["Incentive: ", l.joined_company_at ? 'Eligible' : 'On conversion'] })] }), _jsxs("div", { className: "mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3", children: [_jsx("span", { className: `rounded-full px-2.5 py-0.5 text-[10px] font-bold ${(l.referral_status || 'pending') === 'approved'
                                                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                                                    : (l.referral_status || 'pending') === 'rejected'
                                                        ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                                                        : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'}`, children: (l.referral_status || 'pending') === 'approved'
                                                    ? 'Approved'
                                                    : (l.referral_status || 'pending') === 'rejected'
                                                        ? 'Rejected'
                                                        : 'Awaiting Approval' }), _jsxs("div", { className: "flex items-center gap-2", onClick: (e) => e.stopPropagation(), children: [l.resume_file && (_jsxs("button", { onClick: () => portalApi.downloadLeadResume(l.id).catch((err) => showToast(err.message)), className: "inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-3 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100", children: [_jsx(FileSpreadsheet, { className: "h-3 w-3" }), "Resume", l.resume_name ? ` (${l.resume_name.split('.').pop()})` : ''] })), (l.referral_status || 'pending') === 'pending' && (_jsxs("div", { className: "flex gap-2", children: [_jsx("button", { onClick: () => handleReferralDecision(l.id, 'approve'), className: "rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700", children: "Approve" }), _jsx("button", { onClick: () => handleReferralDecision(l.id, 'reject'), className: "rounded-md border border-rose-200 bg-white px-3 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50", children: "Reject" })] }))] })] }), l.last_remark && (_jsxs("p", { className: "mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600", children: ["Note: ", l.last_remark] }))] }, l.id))), referralLeads.length === 0 && (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 xl:col-span-2", children: "No referrals yet. Referrals submitted by your recruiters will appear here." }))] })] })), activeTab === 'pool' && (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-4 flex flex-wrap items-center justify-between gap-2", children: [_jsxs("div", { children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Slot 2 \u2014 Pending & Unclaimed" }), _jsx("p", { className: "text-xs text-slate-500", children: "Pending candidates move here after the configured working-day window. Freelancers claim exclusively." })] }), _jsxs("span", { className: "rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-violet-700", children: [sharedPool.length, " available"] })] }), _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-3 py-2.5", children: "Candidate" }), _jsx("th", { className: "px-3 py-2.5", children: "Language / City" }), _jsx("th", { className: "px-3 py-2.5", children: "Origin Team" }), _jsx("th", { className: "px-3 py-2.5", children: "Pending Since" }), _jsx("th", { className: "px-3 py-2.5", children: "Prior Calls" }), _jsx("th", { className: "px-3 py-2.5", children: "Last Note" })] }) }), _jsxs("tbody", { className: "divide-y divide-slate-100", children: [sharedPool.map((l) => (_jsxs("tr", { className: "hover:bg-violet-50/30", children: [_jsxs("td", { onClick: () => setSelectedLeadId(l.id), className: "cursor-pointer px-3 py-2.5", children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: l.full_name }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [l.phone, " \u2022 ", l.education] })] }), _jsxs("td", { className: "px-3 py-2.5", children: [_jsx("span", { className: "rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700", children: l.preferred_language }), ' ', _jsxs("span", { className: "text-slate-500", children: ["\u2022 ", l.city] })] }), _jsx("td", { className: "px-3 py-2.5 text-slate-600", children: l.client_name || l.team_name || 'Slot 2' }), _jsx("td", { className: "px-3 py-2.5 text-slate-500", children: l.pending_since ? formatRelativeTime(l.pending_since) : '—' }), _jsx("td", { className: "px-3 py-2.5 font-semibold text-amber-700", children: l.call_count ?? 0 }), _jsx("td", { className: "max-w-xs truncate px-3 py-2.5 text-slate-600", children: l.last_remark || '—' })] }, l.id))), sharedPool.length === 0 && (_jsx("tr", { children: _jsx("td", { colSpan: 6, className: "p-8 text-center text-slate-500", children: "No unclaimed shared-pool leads right now." }) }))] })] }) })] })), activeTab === 'circulation' && (_jsxs("div", { className: "space-y-6", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx("button", { onClick: () => {
                                            setSlot2Scope('other_clients');
                                            setSelectedSlot2Ids([]);
                                        }, className: `rounded-lg px-3 py-1.5 text-xs font-semibold ${slot2Scope === 'other_clients' ? 'bg-[#26374b] text-white' : 'bg-slate-100 text-slate-600'}`, children: "Other Clients' Slot 2 Pool" }), _jsx("button", { onClick: () => {
                                            setSlot2Scope('own_team');
                                            setSelectedSlot2Ids([]);
                                        }, className: `rounded-lg px-3 py-1.5 text-xs font-semibold ${slot2Scope === 'own_team' ? 'bg-[#26374b] text-white' : 'bg-slate-100 text-slate-600'}`, children: "My Team's Slot 2 Leads" })] }), _jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [slot2Scope === 'own_team' && (_jsxs("select", { value: targetTeamId, onChange: (e) => setTargetTeamId(e.target.value), className: "rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium", children: [_jsx("option", { value: "", children: "\u2014 Select Destination Client / TL \u2014" }), circulationTargets
                                                .filter((t) => !t.is_own)
                                                .map((t) => (_jsxs("option", { value: t.id, children: [t.client_name, " (", t.job_title, ") \u2014 TL: ", t.lead_name] }, t.id)))] })), _jsxs("button", { onClick: handleCirculateSlot2, disabled: selectedSlot2Ids.length === 0 || (slot2Scope === 'own_team' && !targetTeamId), className: "inline-flex items-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#3d5d85] disabled:opacity-40", children: [_jsx(ArrowLeftRight, { className: "h-3.5 w-3.5" }), slot2Scope === 'other_clients'
                                                ? `Claim ${selectedSlot2Ids.length} to ${primaryTeam?.client_name || 'My Team'}`
                                                : `Circulate ${selectedSlot2Ids.length} to Selected TL`] })] })] }), _jsx("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-3 py-3", children: _jsx("input", { type: "checkbox", checked: slot2Leads.length > 0 && selectedSlot2Ids.length === slot2Leads.length, onChange: (e) => setSelectedSlot2Ids(e.target.checked ? slot2Leads.map((l) => l.id) : []) }) }), _jsx("th", { className: "px-3 py-3", children: "Candidate" }), _jsx("th", { className: "px-3 py-3", children: "Previous Client & Role" }), _jsx("th", { className: "px-3 py-3", children: "Language & City" }), _jsx("th", { className: "px-3 py-3", children: "Noted Slot 2 Reason" }), _jsx("th", { className: "px-3 py-3", children: "Circulations" })] }) }), _jsxs("tbody", { className: "divide-y divide-slate-100", children: [slot2Leads.map((l) => (_jsxs("tr", { className: "hover:bg-amber-50/30", children: [_jsx("td", { className: "px-3 py-2.5", children: _jsx("input", { type: "checkbox", checked: selectedSlot2Ids.includes(l.id), onChange: (e) => setSelectedSlot2Ids((prev) => e.target.checked ? [...prev, l.id] : prev.filter((id) => id !== l.id)) }) }), _jsxs("td", { onClick: () => setSelectedLeadId(l.id), className: "cursor-pointer px-3 py-2.5", children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: l.full_name }), _jsx("p", { className: "text-[11px] text-slate-500", children: l.education })] }), _jsxs("td", { className: "px-3 py-2.5 text-slate-600", children: [l.client_name || l.team_name || 'Prior Pool', " ", l.job_title ? `• ${l.job_title}` : ''] }), _jsxs("td", { className: "px-3 py-2.5", children: [_jsx("span", { className: "rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700", children: l.preferred_language }), ' ', _jsxs("span", { className: "text-slate-500", children: ["\u2022 ", l.city] })] }), _jsx("td", { className: "px-3 py-2.5 font-medium text-amber-900", children: l.slot2_reason || l.last_remark }), _jsxs("td", { className: "px-3 py-2.5 text-slate-500", children: [l.circulation_count, "x"] })] }, l.id))), slot2Leads.length === 0 && (_jsx("tr", { children: _jsx("td", { colSpan: 6, className: "p-8 text-center text-slate-500", children: "No Slot 2 candidates available in this view." }) }))] })] }) }) }), circulations.length > 0 && (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsx("h3", { className: "mb-3 font-display text-sm font-bold text-[#26374b]", children: "Recent Cross-Client Circulations" }), _jsx("div", { className: "space-y-2 text-xs", children: circulations.slice(0, 10).map((c) => (_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2", children: [_jsxs("div", { children: [_jsx("span", { className: "font-bold text-[#26374b]", children: c.lead_name }), ":", ' ', _jsxs("span", { className: "text-slate-600", children: [c.from_client_name || c.from_team_name || 'Origin', " \u2192", ' ', _jsx("span", { className: "font-semibold text-blue-700", children: c.to_client_name || c.to_team_name })] }), _jsxs("p", { className: "text-[11px] text-amber-800", children: ["Reason: ", c.reason_summary] })] }), _jsxs("span", { className: "text-[11px] text-slate-400", children: ["by ", c.circulated_by_name, " \u2022 ", formatRelativeTime(c.circulated_at)] })] }, c.id))) })] }))] })), activeTab === 'jobs' && (_jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-12", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs xl:col-span-12", children: [_jsxs("div", { children: [_jsx("p", { className: "text-xs font-bold text-[#26374b]", children: "Your client teams" }), _jsx("p", { className: "text-[11px] text-slate-500", children: "Publish roles for a selected client team and review its JDs." })] }), _jsxs("p", { className: "text-xs font-semibold text-blue-700", children: ["Showing ", selectedTeam ? selectedTeam.client_name || selectedTeam.name : 'all clients'] })] }), _jsxs("form", { onSubmit: handleCreateJob, className: "space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-12", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(Briefcase, { className: "h-4 w-4 text-blue-600" }), _jsxs("div", { children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Publish a Client Role / JD" }), _jsx("p", { className: "text-[11px] text-slate-500", children: "Enter the Job ID from your client or calling platform." })] })] }), _jsxs("div", { className: "grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Job ID *" }), _jsx("input", { required: true, maxLength: 100, value: jobForm.job_code, onChange: (e) => setJobForm({ ...jobForm, job_code: e.target.value }), placeholder: "Enter the client/platform Job ID", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Client / Team *" }), _jsxs("select", { required: true, value: jobTargetTeam?.id || '', onChange: (e) => {
                                            setJobForm({ ...jobForm, team_id: e.target.value });
                                            setSelectedTeamId(e.target.value);
                                        }, className: "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs", children: [activeClientTeams.length === 0 && _jsx("option", { value: "", children: "No active client teams assigned" }), activeClientTeams.map((team) => (_jsxs("option", { value: team.id, children: [team.client_name || 'Client', " \u2014 ", team.name] }, team.id)))] })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Role Title *" }), _jsx("input", { required: true, value: jobForm.title, onChange: (e) => setJobForm({ ...jobForm, title: e.target.value }), placeholder: "e.g. Paytm Field Sales Executive", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] })] }), _jsxs("div", { className: "grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Cities / Locations" }), _jsx("textarea", { value: jobForm.city, onChange: (e) => setJobForm({ ...jobForm, city: e.target.value }), rows: 2, placeholder: "Enter one or more cities, separated by commas", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "CTC Range" }), _jsx("input", { type: "text", value: jobForm.salary_range, onChange: (e) => setJobForm({ ...jobForm, salary_range: e.target.value }), placeholder: "\u20B928,000 - \u20B945,000 CTC", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Openings" }), _jsx("input", { type: "number", min: 1, step: 1, required: true, value: jobForm.positions_total, onChange: (e) => setJobForm({ ...jobForm, positions_total: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] })] }),                                         _jsx("div", { className: "flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5", children: _jsxs("label", { className: "flex cursor-pointer items-center gap-2.5", children: [_jsx("input", { type: "checkbox", checked: jobForm.is_priority, onChange: (e) => setJobForm({ ...jobForm, is_priority: e.target.checked }), className: "h-4 w-4 rounded border-amber-300 text-amber-600" }), _jsxs("span", { children: [_jsx("span", { className: "block text-xs font-bold text-amber-900", children: "High-priority JD" }), _jsx("span", { className: "block text-[11px] text-amber-700", children: "Recruiters are assigned here first. Normal JDs wait until this JD is filled." })] })] }) }),
                                        _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Role Description / JD *" }), _jsx("textarea", { required: true, rows: 12, value: jobForm.description, onChange: (e) => setJobForm({ ...jobForm, description: e.target.value }), placeholder: "Paste the full job description here \u2014 responsibilities, targets, work mode, payout cycle, eligibility, skills required...", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm leading-relaxed" })] }), _jsxs("button", { type: "submit", className: "inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#3d5d85]", children: [_jsx(Briefcase, { className: "h-4 w-4" }), " Publish Role to My Freelancers"] })] }), _jsx("div", { className: "space-y-4 xl:col-span-12", children: _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("h3", { className: "mb-3 font-display text-sm font-bold text-[#26374b]", children: ["Roles for ", selectedTeam ? selectedTeam.client_name || selectedTeam.name : 'All Clients', " (", filteredJobs.length, ")"] }), _jsxs("div", { className: "space-y-3", children: [filteredJobs.map((j) => (_jsxs("div", { className: "rounded-xl border border-slate-100 bg-slate-50/70 p-4 text-xs", children: [_jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { children: [                                        _jsxs("div", { className: "flex items-center gap-2", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: j.title }), j.is_priority && _jsx("span", { className: "rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800", children: "HIGH PRIORITY" })] }), _jsxs("p", { className: "text-[10px] font-semibold text-blue-700", children: ["Job ID: ", j.job_code || '—'] }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [j.client_name || 'Client', " \u2022 ", j.city, " \u2022 ", j.salary_range, " \u2022 ", j.positions_filled, "/", j.positions_total, " filled"] })] }),                                         _jsxs("div", { className: "flex items-center gap-2", children: [_jsxs("label", { className: "flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-800", children: [_jsx("input", { type: "checkbox", checked: Boolean(j.is_priority), onChange: async (e) => { await portalApi.updateJob(j.id, { is_priority: e.target.checked }); loadAll(); }, className: "h-3 w-3" }), "Priority"] }), _jsxs("select", { value: j.status, onChange: async (e) => { await portalApi.updateJob(j.id, { status: e.target.value }); loadAll(); }, className: "rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold", children: [_jsx("option", { value: "open", children: "Open" }), _jsx("option", { value: "paused", children: "Paused" }), _jsx("option", { value: "closed", children: "Closed" })] }), _jsx("button", { type: "button", title: "Delete role", onClick: async () => {
                                                                        if (!window.confirm(`Delete role "${j.title}"? This cannot be undone.`))
                                                                            return;
                                                                        try {
                                                                            await portalApi.deleteJob(j.id);
                                                                            showToast(`Role "${j.title}" deleted.`);
                                                                            loadAll();
                                                                        }
                                                                        catch (err) {
                                                                            showToast(err.message);
                                                                        }
                                                                    }, className: "rounded-lg border border-rose-200 bg-white p-1.5 text-rose-600 transition hover:bg-rose-50", children: _jsx(Trash2, { className: "h-3.5 w-3.5" }) })] })] }), j.description && _jsx("p", { className: "mt-2 line-clamp-3 rounded-lg bg-white p-2.5 text-[11px] text-slate-600 ring-1 ring-slate-100", children: j.description })] }, j.id))), filteredJobs.length === 0 && _jsx("p", { className: "text-xs text-slate-500", children: "No roles for this client filter yet. Create a role above so freelancers can pitch candidates." })] })] }) })] })), activeTab === 'my-team' && (_jsxs("div", { id: "team-recruiter-management", className: "space-y-4", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-1 flex items-center justify-between", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(Users, { className: "h-4 w-4 text-violet-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Recruiter Pool \u2014 Request & Assign" })] }), _jsxs("span", { className: "text-[11px] font-semibold text-slate-400", children: [activePoolRecruiterCount, " available / ", poolRecruiters.length, " visible"] })] }), _jsx("p", { className: "mb-3 text-xs text-slate-500", children: "Choose an open JD and click Add Recruiter once for each additional recruiter. Counts and queued requests are tracked separately for each JD and team. Matching active recruiters are assigned automatically as they enter the pool." }), jobs.filter((j) => j.status === 'open').length === 0 && (_jsxs("p", { className: "mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800", children: ["No open JDs yet \u2014 post roles in ", _jsx("button", { type: "button", onClick: () => setActiveTab('jobs'), className: "underline", children: "Client Roles & JDs" }), " first. Recruiters are assigned per JD."] })), _jsxs("div", { className: "grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end", children: [_jsxs("label", { className: "block text-xs font-semibold text-slate-700", children: ["Select Job Description", _jsxs("select", { value: selectedRecruiterJobId, onChange: (event) => setSelectedRecruiterJobId(event.target.value), disabled: openRecruitmentJobs.length === 0, className: "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700", children: [_jsx("option", { value: "", children: "Choose an open JD\u2026" }), openRecruitmentJobs.map((job) => (_jsxs("option", { value: job.id, children: [job.title, " \u2014 ", job.job_code || 'No Job ID', " (", job.client_name || 'Client', ")"] }, job.id)))] })] }), _jsxs("div", { className: "flex items-end gap-2", children: [_jsx("span", { className: "text-xs font-semibold text-slate-700", children: selectedRecruiterClickCount > 0 ? `Add Recruiter clicks: ${selectedRecruiterClickCount} | Recruiters assigned: ${selectedRecruiterAssignedCount}` : "" }), _jsx("button", { type: "button", disabled: poolRequesting || !selectedRecruitmentJob || !recruiterRequestTeam || selectedJobRequestTarget >= 500, onClick: async () => {
                                                    if (!selectedRecruitmentJob || !recruiterRequestTeam || selectedJobRequestTarget >= 500)
                                                        return;
                                                    setPoolRequesting(true);
                                                    try {
                                                        const res = await portalApi.requestPoolRecruiters(selectedRecruitmentJob.id, recruiterRequestTeam.id, selectedJobRequestTarget + 1);
                                                        setPoolRequestTargets((targets) => ({ ...targets, [selectedPoolRequestKey]: res.requested }));
                                                        setPoolRequestClickCounts((counts) => ({ ...counts, [selectedPoolRequestKey]: (counts[selectedPoolRequestKey] || 0) + 1 }));
                                                        await loadAll();
                                                        setSelectedTeamId(recruiterRequestTeam.id);
                                                        showToast(`This click: ${res.assigned_this_request || 0} assigned; ${res.shortfall} waiting for a matching recruiter.`);
                                                    }
                                                    catch (e) {
                                                        setErrorMsg(e.message);
                                                    }
                                                    finally {
                                                        setPoolRequesting(false);
                                                    }
                                                }, className: "rounded-lg bg-violet-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-violet-700 disabled:opacity-50", children: poolRequesting ? 'Adding...' : 'Add Recruiter' })] })] }), poolRecruiters.length > 0 && (_jsx("div", { className: "mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3", children: poolRecruiters.map((r) => (_jsxs("div", { className: "rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 text-[11px]", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: r.full_name }), _jsx("p", { className: "text-slate-500", children: r.languages.join(', ') || 'Languages not set' }), _jsx("p", { className: "text-slate-500", children: [r.city, r.region].filter(Boolean).join(', ') || 'City not set' }), _jsxs("p", { className: `mt-1 font-semibold ${!r.is_active ? 'text-slate-500' : r.in_pool ? 'text-emerald-700' : 'text-blue-700'}`, children: [!r.is_active
                                                    ? `○ Inactive${r.in_pool ? ' · In Pool' : r.team_name ? ` · ${r.team_name}` : ''}`
                                                    : r.in_pool
                                                        ? '● Available in Pool'
                                                        : r.team_name
                                                            ? `◐ Assigned to ${r.team_name}`
                                                            : '◐ Assigned', r.job_title ? ` • ${r.job_title}` : ''] })] }, r.id))) }))] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-1 flex items-center gap-2", children: [_jsx(Users, { className: "h-4 w-4 text-blue-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Team Recruiters & Daily Quotas" })] }), _jsx("p", { className: "mb-3 text-xs text-slate-500", children: "Adjust each recruiter's daily lead quota based on their performance \u2014 increase it for recruiters closing more interviews." }), _jsx("div", { className: "space-y-3", children: teamUsers.map((r) => {
                                    const destinationJobs = allOpenRecruitmentJobs.filter((job) => job.id !== r.job_opening_id && Boolean(getRecruiterAssignmentTeam(job, r.team_id)));
                                    const destinationJob = destinationJobs.find((job) => job.id === reassignmentJobSelections[r.id]);
                                    const destinationTeam = destinationJob ? getRecruiterAssignmentTeam(destinationJob, r.team_id) : undefined;
                                    return (_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 text-xs", children: [_jsxs("div", { children: [_jsx("p", { className: "font-bold text-[#26374b]", children: r.full_name }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [r.email, " \u2022 ", r.languages.join(', '), r.team_name ? ` • ${r.team_name}` : ''] }), _jsxs("p", { className: "mt-0.5 text-[10px] font-semibold text-blue-700", children: ["Current JD: ", r.job_title || 'Not set', r.job_opening_id ? ` • ${allJobs.find((job) => job.id === r.job_opening_id)?.job_code || ''}` : ''] }), (() => {
                                                        const mine = leads.filter((l) => l.assigned_to === r.id);
                                                        const interviews = mine.filter((l) => l.status === 'Interview Scheduled').length;
                                                        const converted = mine.filter((l) => ['Submitted to Client', 'Selected', 'Joined'].includes(l.status)).length;
                                                        return (_jsxs("p", { className: "mt-0.5 text-[10px] font-semibold text-slate-400", children: [mine.length, " leads \u2022 ", interviews, " interviews \u2022 ", converted, " selected/joined"] }));
                                                    })()] }), _jsxs("div", { className: "flex items-center gap-2", children: [_jsx("span", { className: "text-[11px] font-semibold text-slate-500", children: "Leads/Day:" }), _jsxs("div", { className: "flex items-center rounded-md border border-slate-300 bg-white", children: [_jsx("button", { type: "button", onClick: async () => {
                                                                    const val = Math.max(1, r.daily_target - 1);
                                                                    await portalApi.updateUser(r.id, { daily_target: val });
                                                                    showToast(`Daily quota for ${r.full_name} set to ${val}`);
                                                                    loadAll();
                                                                }, className: "px-2 py-1 text-sm font-bold text-slate-600 hover:bg-slate-100", children: "\u2212" }), _jsx("span", { className: "w-8 text-center text-xs font-bold text-[#26374b]", children: r.daily_target }), _jsx("button", { type: "button", onClick: async () => {
                                                                    const val = r.daily_target + 1;
                                                                    await portalApi.updateUser(r.id, { daily_target: val });
                                                                    showToast(`Daily quota for ${r.full_name} increased to ${val}`);
                                                                    loadAll();
                                                                }, className: "px-2 py-1 text-sm font-bold text-emerald-600 hover:bg-emerald-50", children: "+" })] }), _jsx("button", { onClick: async () => {
                                                            await portalApi.updateUser(r.id, { is_active: !r.is_active });
                                                            showToast(`${r.full_name} ${r.is_active ? 'paused' : 'activated'}`);
                                                            loadAll();
                                                        }, className: `rounded-md px-2.5 py-1 text-[11px] font-semibold ${r.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`, children: r.is_active ? 'Active' : 'Inactive' })] }), _jsxs("div", { className: "flex w-full flex-wrap items-center gap-2 border-t border-slate-200 pt-2", children: [_jsxs("select", { "aria-label": `Choose a new JD for ${r.full_name}`, value: reassignmentJobSelections[r.id] || '', onChange: (event) => setReassignmentJobSelections((selections) => ({ ...selections, [r.id]: event.target.value })), disabled: destinationJobs.length === 0 || reassigningRecruiterId === r.id, className: "min-w-52 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs", children: [_jsx("option", { value: "", children: destinationJobs.length > 0 ? "Choose another open JD\u2026" : "No other open JDs available" }), destinationJobs.map((job) => (_jsxs("option", { value: job.id, children: [job.title, " \u2014 ", job.job_code || 'No Job ID'] }, job.id)))] }), _jsx("button", { type: "button", disabled: !destinationJob || !destinationTeam || reassigningRecruiterId === r.id, onClick: async () => {
                                                            if (!destinationJob || !destinationTeam)
                                                                return;
                                                            if (!window.confirm(`Move ${r.full_name} to ${destinationJob.title} (${destinationJob.job_code || 'No Job ID'})? Existing leads assigned to this recruiter will stay on their worklist.`))
                                                                return;
                                                            setReassigningRecruiterId(r.id);
                                                            try {
                                                                const res = await portalApi.reassignPoolRecruiter(r.id, destinationJob.id, destinationTeam.id);
                                                                setPoolRequestTargets((targets) => ({ ...targets, [poolRequestKey(r.team_id, r.job_opening_id)]: Number(res.source_request_target || 0) }));
                                                                await loadAll();
                                                                setReassignmentJobSelections((selections) => {
                                                                    const next = { ...selections };
                                                                    delete next[r.id];
                                                                    return next;
                                                                });
                                                                showToast(`${r.full_name} moved to ${destinationJob.title} (${destinationJob.job_code || 'No Job ID'}).`);
                                                            }
                                                            catch (error) {
                                                                setErrorMsg(error.message);
                                                            }
                                                            finally {
                                                                setReassigningRecruiterId(null);
                                                            }
                                                        }, className: "rounded-md bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50", children: reassigningRecruiterId === r.id ? 'Moving…' : 'Move to JD' }), _jsx("button", { type: "button", disabled: reassigningRecruiterId === r.id, onClick: async () => {
                                                            if (!window.confirm(`Release ${r.full_name} to the recruiter pool? Existing leads assigned to this recruiter will stay on their worklist.`))
                                                                return;
                                                            setReassigningRecruiterId(r.id);
                                                            try {
                                                                const res = await portalApi.releasePoolRecruiter(r.id);
                                                                setPoolRequestTargets((targets) => ({ ...targets, [poolRequestKey(r.team_id, r.job_opening_id)]: Number(res.source_request_target || 0) }));
                                                                await loadAll();
                                                                showToast(`${r.full_name} released to the recruiter pool.`);
                                                            }
                                                            catch (error) {
                                                                setErrorMsg(error.message);
                                                            }
                                                            finally {
                                                                setReassigningRecruiterId(null);
                                                            }
                                                        }, className: "rounded-md border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50", children: "Release to Pool" })] })] }, r.id));
                                }) })] }), portalSettings && (_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-3 flex items-center justify-between", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(Wallet, { className: "h-4 w-4 text-emerald-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Budget & Incentives" })] }), _jsx("span", { className: `rounded-full px-2.5 py-0.5 text-[10px] font-bold ${portalSettings.incentives_enabled === 'true' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`, children: portalSettings.incentives_enabled === 'true' ? 'Incentives ON' : 'Incentives OFF' })] }), _jsx("div", { className: "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6", children: [
                                    ['Fresh Lead', `₹${portalSettings.regular_incentive}`],
                                    ['Slot 2', `₹${portalSettings.shared_pool_incentive}`],
                                    ['Self Referral', `₹${portalSettings.self_referral_incentive}`],
                                    ['Cross-Team Total', `₹${portalSettings.cross_team_referral_total}`],
                                    ['Batch Size', portalSettings.batch_size],
                                    ['Daily Lead Limit', portalSettings.daily_lead_limit],
                                    ['Retention', `${portalSettings.retention_days} days`],
                                    ['Pending → Pool', `${portalSettings.pending_pool_days} days`],
                                    ['Stale → Pool', `${portalSettings.stale_pool_days} days`],
                                ].map(([label, value]) => (_jsxs("div", { className: "rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2", children: [_jsx("p", { className: "text-[10px] font-bold uppercase tracking-wide text-slate-400", children: label }), _jsx("p", { className: "mt-0.5 text-sm font-bold text-[#26374b]", children: value })] }, label))) }), _jsx("p", { className: "mt-3 text-[11px] text-slate-400", children: "Set by Admin under Budget & Incentives \u2014 changes apply to your recruiters immediately." })] }))] })), activeTab === 'attendance' && (_jsx(WorkSessionsPanel, { data: workSessions, period: wsPeriod, onPeriodChange: setWsPeriod, onRefresh: loadWorkSessions, scopeLabel: primaryTeam?.name ? `Team: ${primaryTeam.name}` : 'Your team freelancers' })), _jsx(LeadDetailDrawer, { leadId: selectedLeadId, userRole: "team_lead", jobs: jobs, onClose: () => setSelectedLeadId(null), onUpdated: loadAll })] }));
}
