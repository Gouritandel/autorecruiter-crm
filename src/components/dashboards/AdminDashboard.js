import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Briefcase, Building2, CheckCircle2, Clock, Download, FileSpreadsheet, LayoutDashboard, Megaphone, PhoneCall, Plus, Search, Shield, TrendingUp, UserCheck, Users, CalendarClock, Database, Edit3, Power, Wallet, Lock, History, MonitorSmartphone, KeyRound, Eye, } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis, Area, AreaChart, } from 'recharts';
import { portalApi } from '../../services/dataProvider';
import { DashboardShell } from '../layout/DashboardShell';
import { KpiCard } from '../common/KpiCard';
import { StatusBadge } from '../common/StatusBadge';
import { LeadDetailDrawer } from '../common/LeadDetailDrawer';
import { MultiSelectDropdown } from '../common/MultiSelectDropdown';
import { WorkSessionsPanel } from '../common/WorkSessionsPanel';
import { downloadBlankCandidateTemplate, exportAdminRecruitmentExcel, extractAndCleanCandidateFile } from '../../utils/excelFeatures';
import { formatRelativeTime } from '../../utils/statusStyles';
const COMMON_LANGUAGES = ['English', 'Hindi', 'Marathi', 'Gujarati', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Punjabi'];
const INDIAN_STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Andaman & Nicobar', 'Chandigarh', 'Dadra & Nagar Haveli and Daman & Diu', 'Delhi', 'Jammu & Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'];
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
function securityEventLabel(type) {
    return type.replace(/^client_/, '').replace(/_/g, ' ');
}
export function AdminDashboard() {
    const ADMIN_TAB_KEY = 'reqra_admin_tab';
    const ADMIN_VALID_TABS = ['overview', 'users', 'pools', 'attendance', 'clients', 'referrals', 'announcements', 'budget', 'reports', 'audit', 'security'];
    const [activeTab, setActiveTabState] = useState(() => {
        const saved = typeof window !== 'undefined' ? localStorage.getItem(ADMIN_TAB_KEY) : null;
        return saved && ADMIN_VALID_TABS.includes(saved) ? saved : 'overview';
    });
    const setActiveTab = (id) => {
        setActiveTabState(id);
        try {
            localStorage.setItem(ADMIN_TAB_KEY, id);
        }
        catch { /* ignore */ }
    };
    const [period, setPeriod] = useState('monthly');
    const [teamFilter, setTeamFilter] = useState('all');
    const [analytics, setAnalytics] = useState(null);
    const [teams, setTeams] = useState([]);
    const [users, setUsers] = useState([]);
    const [clients, setClients] = useState([]);
    const [jobs, setJobs] = useState([]);
    const [leads, setLeads] = useState([]);
    const [addType, setAddType] = useState('');
    const [addBusy, setAddBusy] = useState(false);
    const [addForm, setAddForm] = useState({
        name: '', email: '', password: '', phone: '',
        city: '', recruiterCity: '', industry: '', contact_person: '', contact_email: '', contact_phone: '',
        education: '', town: '', language: 'English',
    });
    const [addLangs, setAddLangs] = useState(['English', 'Hindi']);
    const [earnings, setEarnings] = useState({ items: [], summary: { pendingVestingTotal: 0, pendingTotal: 0, eligibleTotal: 0, approvedTotal: 0, paidTotal: 0 } });
    const [settings, setSettings] = useState(null);
    const [settingsForm, setSettingsForm] = useState({
        batch_size: '5',
        daily_lead_limit: '10',
        retention_days: '60',
        pending_pool_days: '2',
        stale_pool_days: '3',
        incentives_enabled: 'true',
        regular_incentive: '700',
        shared_pool_incentive: '500',
        self_referral_incentive: '1000',
        cross_team_referral_total: '1000',
        cross_team_origin_percent: '30',
        cross_team_converting_percent: '70',
    });
    const [auditLogs, setAuditLogs] = useState([]);
    const [announcements, setAnnouncements] = useState([]);
    const [annForm, setAnnForm] = useState({
        title: '',
        message: '',
        audience: 'all',
        team_id: '',
    });
    const [notifications, setNotifications] = useState([]);
    const [security, setSecurity] = useState(null);
    const [secFilter, setSecFilter] = useState('suspicious');
    const [workSessions, setWorkSessions] = useState(null);
    const [wsPeriod, setWsPeriod] = useState('today');
    const [wsTeamFilter, setWsTeamFilter] = useState('');
    const [selectedLeadId, setSelectedLeadId] = useState(null);
    const [auditSearch, setAuditSearch] = useState('');
    const [toast, setToast] = useState(null);
    const poolFileRef = useRef(null);
    const [poolUpload, setPoolUpload] = useState(null);
    const [poolUploadJobCode, setPoolUploadJobCode] = useState('');
    const [poolUploadConsent, setPoolUploadConsent] = useState(false);
    const [poolUploadBusy, setPoolUploadBusy] = useState(false);
    // User & Team Modal State
    const [userModalOpen, setUserModalOpen] = useState(false);
    const [editingUser, setEditingUser] = useState(null);
    const [userSaving, setUserSaving] = useState(false);
    const [userForm, setUserForm] = useState({
        full_name: '',
        email: '',
        password: '',
        phone: '',
        role: 'recruiter',
        team_id: '',
        team_ids: [],
        languages: ['English', 'Hindi'],
        city: '',
        region: '',
        daily_target: 10,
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
    const [teamForm, setTeamForm] = useState({
        name: '',
        region: 'Pan India',
        client_id: '',
        lead_ids: [],
    });
    const teamCreateInProgress = useRef(false);
    const showToast = (msg) => {
        setToast(msg);
        setTimeout(() => setToast(null), 3500);
    };
    const handlePoolFileSelected = async (file) => {
        if (!file)
            return;
        try {
            if (file.size > 10 * 1024 * 1024)
                throw new Error('Excel file must be 10 MB or smaller');
            const extracted = await extractAndCleanCandidateFile(file);
            const validRows = extracted.cleanedRows
                .filter((row) => row.full_name.trim() &&
                row.phone_valid)
                .map(({ external_candidate_id, job_code, full_name, phone, email, education, experience, city, area, preferred_language, occupation, ai_call_details, }) => ({
                external_candidate_id,
                job_code,
                full_name,
                phone,
                email,
                education,
                experience,
                city,
                area,
                preferred_language,
                occupation,
                ai_call_details,
            }));
            if (validRows.length === 0) {
                setPoolUpload(null);
                throw new Error('No candidate rows found. Include Candidate Name and Phone Number columns; a Candidate ID and Job ID can be added later or mapped to an open job.');
            }
            if (validRows.length > 5000) {
                setPoolUpload(null);
                throw new Error('Upload is limited to 5,000 valid candidates per file.');
            }
            setPoolUpload({
                fileName: file.name,
                rows: validRows,
                skippedRowCount: extracted.cleanedRows.length - validRows.length,
                needsJobMapping: validRows.some((row) => !row.job_code.trim()),
            });
            setPoolUploadJobCode('');
            setPoolUploadConsent(false);
        }
        catch (error) {
            showToast(error.message);
        }
    };
    const handlePoolUpload = async () => {
        if (!poolUpload || !poolUploadConsent)
            return;
        setPoolUploadBusy(true);
        try {
            const result = await portalApi.uploadPoolCandidates(poolUpload.rows.map((row) => ({
                ...row,
                job_code: row.job_code.trim() || poolUploadJobCode,
            })), `Admin Excel upload: ${poolUpload.fileName}`, true);
            const firstInvalid = result.invalidDetails?.[0];
            showToast(`Pool upload complete: ${result.insertedCount} added, ${result.duplicateCount} duplicates, ${result.invalidCount + poolUpload.skippedRowCount} invalid/skipped` +
                (firstInvalid ? ` • ${firstInvalid.candidate_id}: ${firstInvalid.reason}` : ''));
            setPoolUpload(null);
            setPoolUploadConsent(false);
            await loadAll();
        }
        catch (error) {
            showToast(error.message);
        }
        finally {
            setPoolUploadBusy(false);
        }
    };
    const resetAddForm = () => {
        setAddForm({ name: '', email: '', password: '', phone: '', city: '', recruiterCity: '', industry: '', contact_person: '', contact_email: '', contact_phone: '', education: '', town: '', language: 'English' });
        setAddLangs(['English', 'Hindi']);
        setAddType('');
    };
    const handleQuickAdd = async () => {
        if (!addType)
            return;
        setAddBusy(true);
        try {
            if (addType === 'candidate') {
                if (!addForm.name.trim() || !addForm.phone.trim())
                    throw new Error('Candidate name and phone are required');
                const res = await portalApi.uploadPoolCandidates([{
                        full_name: addForm.name.trim(),
                        phone: addForm.phone.trim(),
                        email: addForm.email.trim(),
                        education: addForm.education.trim(),
                        city: addForm.city.trim() || addForm.town.trim(),
                        region: addForm.town.trim(),
                        preferred_language: addForm.language,
                    }], 'Manual pool add');
                if (res.insertedCount === 0)
                    throw new Error(res.duplicateCount > 0 ? 'This phone already exists in the pool' : 'Invalid candidate row');
                showToast(`${addForm.name.trim()} added to the candidate pool`);
            }
            else {
                const role = addType;
                if (!addForm.name.trim() || !addForm.email.trim() || addForm.password.length < 8) {
                    throw new Error('Name, email and a password of 8+ characters are required');
                }
                await portalApi.createUser({
                    full_name: addForm.name.trim(),
                    email: addForm.email.trim().toLowerCase(),
                    password: addForm.password,
                    phone: addForm.phone.trim(),
                    role,
                    team_id: null,
                    languages: role === 'admin' ? [] : addLangs,
                    city: role === 'recruiter' ? addForm.recruiterCity.trim() : '',
                    region: addForm.city.trim(),
                    daily_target: role === 'recruiter' ? 10 : 0,
                });
                showToast(role === 'recruiter'
                    ? `${addForm.name.trim()} added to the individual recruiter pool — unassigned until a TL requests them`
                    : `${addForm.name.trim()} created as ${role === 'admin' ? 'Admin' : 'Team Lead'}`);
            }
            resetAddForm();
            loadAll();
        }
        catch (e) {
            showToast(e.message);
        }
        finally {
            setAddBusy(false);
        }
    };
    const loadAll = useCallback(async () => {
        const [an, tm, us, cl, jb, ld, er, au, nt, st, sec, ann] = await Promise.all([
            portalApi.getAnalytics(period, teamFilter),
            portalApi.getTeams(),
            portalApi.getUsers(),
            portalApi.getClients(),
            portalApi.getJobs(),
            portalApi.getLeads({ teamId: teamFilter }),
            portalApi.getEarnings(),
            portalApi.getAuditLogs(),
            portalApi.getNotifications(),
            portalApi.getSettings(),
            portalApi.getSecurityOverview().catch(() => null),
            portalApi.getAnnouncements().catch(() => []),
        ]);
        setAnalytics(an);
        setTeams(tm);
        setUsers(us);
        setClients(cl);
        setJobs(jb);
        setLeads(ld);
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
            stale_pool_days: String(st.stale_pool_days ?? 3),
            incentives_enabled: String(st.incentives_enabled ?? 'true'),
            regular_incentive: String(st.regular_incentive ?? 700),
            shared_pool_incentive: String(st.shared_pool_incentive ?? 500),
            self_referral_incentive: String(st.self_referral_incentive ?? 1000),
            cross_team_referral_total: String(st.cross_team_referral_total ?? 1000),
            cross_team_origin_percent: String(st.cross_team_origin_percent ?? 30),
            cross_team_converting_percent: String(st.cross_team_converting_percent ?? 70),
        });
    }, [period, teamFilter]);
    const loadWorkSessions = useCallback(async () => {
        const ws = await portalApi.getWorkSessions({
            period: wsPeriod,
            teamId: wsTeamFilter || undefined,
        }).catch(() => null);
        setWorkSessions(ws);
    }, [wsPeriod, wsTeamFilter]);
    useEffect(() => {
        loadWorkSessions();
    }, [loadWorkSessions]);
    // Live refresh notifications and freelancer login/logout hours every 15s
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
    // Close any open modal/drawer when switching tabs
    useEffect(() => {
        setUserModalOpen(false);
        setSelectedLeadId(null);
    }, [activeTab]);
    const navItems = [
        { id: 'overview', label: 'Overview', icon: LayoutDashboard },
        { id: 'users', label: 'Users', icon: Users },
        { id: 'pools', label: 'Pools', icon: Database },
        { id: 'attendance', label: 'Attendance', icon: Clock, badge: workSessions?.totals.activeNow || undefined },
        { id: 'clients', label: 'Clients & Jobs', icon: Building2, badge: jobs.filter((j) => j.status === 'open').length },
        { id: 'announcements', label: 'Updates', icon: Megaphone, badge: announcements.filter((a) => a.is_active).length },
        { id: 'budget', label: 'Incentives & Payouts', icon: Wallet, badge: earnings.items.length },
        { id: 'reports', label: 'Reports', icon: FileSpreadsheet },
        { id: 'audit', label: 'Audit Log', icon: Shield },
        { id: 'security', label: 'Security', icon: Lock, badge: security?.events.filter((e) => SUSPICIOUS_EVENT_TYPES.has(e.event_type)).length },
    ];
    const openEditUser = (u) => {
        setEditingUser(u);
        setUserForm({
            full_name: u.full_name,
            email: u.email,
            password: '',
            phone: u.phone,
            role: u.role,
            team_id: u.team_id || '',
            team_ids: teams.filter((team) => team.lead_ids?.includes(u.id) || team.lead_id === u.id).map((team) => team.id)
                .concat(teams.some((team) => team.lead_ids?.includes(u.id) || team.lead_id === u.id) || !u.team_id ? [] : [u.team_id]),
            languages: u.languages,
            city: u.city || '',
            region: u.region || '',
            daily_target: u.daily_target,
        });
        setUserModalOpen(true);
    };
    const handleSaveUser = async (e) => {
        e.preventDefault();
        const isAdmin = userForm.role === 'admin';
        const isTeamLead = userForm.role === 'team_lead';
        const roleFields = isAdmin
            ? {
                team_id: null,
                team_ids: [],
                languages: [],
                daily_target: 0,
                notice_period_days: 0,
            }
            : isTeamLead
                ? {
                    team_id: userForm.team_ids[0] || null,
                    team_ids: userForm.team_ids,
                    languages: userForm.languages,
                    city: userForm.city.trim(),
                    region: userForm.region.trim(),
                    daily_target: 0,
                    notice_period_days: 0,
                }
                : {
                    team_id: userForm.team_id || null,
                    languages: userForm.languages,
                    city: userForm.city.trim(),
                    region: userForm.region.trim(),
                    daily_target: isTeamLead ? 0 : Number(userForm.daily_target),
                    notice_period_days: 0,
                };
        setUserSaving(true);
        try {
            try {
                if (editingUser) {
                    await portalApi.updateUser(editingUser.id, {
                        full_name: userForm.full_name,
                        phone: userForm.phone,
                        role: userForm.role,
                        ...roleFields,
                        ...(userForm.password ? { new_password: userForm.password } : {}),
                    });
                }
                else {
                    await portalApi.createUser({
                        full_name: userForm.full_name,
                        email: userForm.email,
                        password: userForm.password,
                        phone: userForm.phone,
                        role: userForm.role,
                        ...roleFields,
                    });
                }
            }
            catch (error) {
                showToast(`Unable to save user: ${error instanceof Error ? error.message : 'Please try again.'}`);
                return;
            }
            const savedName = userForm.full_name;
            const wasEditing = Boolean(editingUser);
            setUserModalOpen(false);
            setEditingUser(null);
            try {
                setUsers(await portalApi.getUsers());
            }
            catch (error) {
                showToast(`User saved, but the list could not refresh: ${error instanceof Error ? error.message : 'Please refresh the page.'}`);
                return;
            }
            showToast(`${wasEditing ? 'Updated' : 'Created'} account for ${savedName}`);
            try {
                await loadAll();
            }
            catch (error) {
                showToast(`User saved and listed, but other dashboard data could not refresh: ${error instanceof Error ? error.message : 'Please refresh the page.'}`);
            }
        }
        finally {
            setUserSaving(false);
        }
    };
    const handleToggleUserActive = async (u) => {
        await portalApi.updateUser(u.id, { is_active: !u.is_active });
        showToast(`${u.full_name} ${u.is_active ? 'deactivated' : 'activated'}`);
        await loadAll();
    };
    const handleCreateClient = async (e) => {
        e.preventDefault();
        const client = await portalApi.createClient(clientForm);
        setTeamForm((form) => ({ ...form, client_id: client.id }));
        setClientForm({ name: '', industry: '', contact_person: '', contact_email: '', contact_phone: '', city: '' });
        showToast('Client company added.');
        await loadAll();
    };
    const handleCreateTeam = async (e) => {
        e.preventDefault();
        if (teamCreateInProgress.current)
            return;
        teamCreateInProgress.current = true;
        try {
            await portalApi.createTeam({
                ...teamForm,
                description: '',
            });
            setTeamForm({ name: '', region: 'Pan India', client_id: '', lead_ids: [] });
            showToast('Client team created.');
        }
        catch (error) {
            showToast(`Unable to create team: ${error instanceof Error ? error.message : 'Please try again.'}`);
            return;
        }
        finally {
            teamCreateInProgress.current = false;
        }
        try {
            await loadAll();
        }
        catch (error) {
            showToast(`Team created, but the list could not refresh: ${error instanceof Error ? error.message : 'Please refresh the page.'}`);
        }
    };
    const handleSaveSettings = async (e) => {
        e.preventDefault();
        await portalApi.updateSettings({
            batch_size: settingsForm.batch_size,
            daily_lead_limit: settingsForm.daily_lead_limit,
            retention_days: settingsForm.retention_days,
            pending_pool_days: settingsForm.pending_pool_days,
            stale_pool_days: settingsForm.stale_pool_days,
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
    const handlePostAnnouncement = async (e) => {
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
        }
        catch (err) {
            showToast(err.message);
        }
    };
    const handleToggleAnnouncement = async (id, isActive) => {
        try {
            await portalApi.setAnnouncementActive(id, isActive);
            await loadAll();
        }
        catch (err) {
            showToast(err.message);
        }
    };
    const handleDeleteAnnouncement = async (id) => {
        try {
            await portalApi.deleteAnnouncement(id);
            showToast('Announcement deleted.');
            await loadAll();
        }
        catch (err) {
            showToast(err.message);
        }
    };
    const handleExportExcel = async () => {
        if (!analytics)
            return;
        try {
            const exportLeads = await portalApi.getAdminExportLeads();
            await exportAdminRecruitmentExcel({
                periodLabel: period.toUpperCase(),
                metrics: analytics.metrics,
                teams: analytics.teamPerformance,
                recruiters: analytics.recruiterPerformance,
                leads: exportLeads,
            });
        }
        catch (error) {
            showToast(`Report export failed: ${error.message}`);
            return;
        }
        showToast('Recruitment report exported to Excel (.xlsx)');
        await loadAll();
    };
    const handleDownloadTemplate = async () => {
        try {
            await downloadBlankCandidateTemplate();
        }
        catch (error) {
            showToast(`Template download failed: ${error.message}`);
        }
    };
    const toggleLang = (lang, current, setter) => {
        if (current.includes(lang)) {
            setter(current.filter((l) => l !== lang));
        }
        else {
            setter([...current, lang]);
        }
    };
    const metrics = analytics?.metrics;
    const filteredAudit = auditLogs.filter((a) => a.actor_name.toLowerCase().includes(auditSearch.toLowerCase()) ||
        a.action.toLowerCase().includes(auditSearch.toLowerCase()) ||
        a.entity_type.toLowerCase().includes(auditSearch.toLowerCase()));
    return (_jsxs(DashboardShell, { navItems: navItems, activeTab: activeTab, onTabChange: setActiveTab, title: "Admin Governance Console", subtitle: "Organization-wide recruiter oversight, client openings & audit controls", notifications: notifications, onRefreshNotifications: loadAll, children: [toast && (_jsxs("div", { className: "mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800 shadow-xs", children: [_jsx(CheckCircle2, { className: "h-4 w-4 shrink-0" }), _jsx("span", { children: toast })] })), (activeTab === 'overview' || activeTab === 'reports') && (_jsxs("div", { className: "mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs", children: [_jsx("div", { className: "flex flex-wrap items-center gap-2", children: ['daily', 'weekly', 'monthly', 'all'].map((p) => (_jsx("button", { onClick: () => setPeriod(p), className: `rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${period === p ? 'bg-[#26374b] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`, children: p === 'all' ? 'All Time' : p }, p))) }), _jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsxs("select", { value: teamFilter, onChange: (e) => setTeamFilter(e.target.value), className: "rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none", children: [_jsx("option", { value: "all", children: "All Teams" }), teams.map((t) => (_jsx("option", { value: t.id, children: t.name }, t.id)))] }), _jsxs("button", { onClick: handleExportExcel, className: "inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700", children: [_jsx(Download, { className: "h-3.5 w-3.5" }), "Export Excel"] })] })] })), activeTab === 'overview' && metrics && (_jsxs("div", { className: "space-y-6", children: [_jsxs("div", { className: "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6", children: [_jsx(KpiCard, { label: "Total Leads", value: metrics.totalLeads, subtitle: `${metrics.unassignedLeads} unassigned`, icon: Users, accent: "navy" }), _jsx(KpiCard, { label: "Assigned Leads", value: metrics.assignedLeads, subtitle: `${metrics.totalLeads ? Math.round((metrics.assignedLeads / metrics.totalLeads) * 100) : 0}% allocated`, icon: UserCheck, accent: "blue", progress: metrics.totalLeads ? (metrics.assignedLeads / metrics.totalLeads) * 100 : 0 }), _jsx(KpiCard, { label: "Pending Calls", value: metrics.pendingCalls, subtitle: "New, Follow-up, Retry", icon: PhoneCall, accent: "amber" }), _jsx(KpiCard, { label: "Interviews", value: metrics.interviews, subtitle: "Scheduled rounds", icon: CalendarClock, accent: "violet" }), _jsx(KpiCard, { label: "Conversions", value: metrics.conversions, subtitle: `${metrics.conversionRate}% conversion rate`, icon: TrendingUp, accent: "cyan", progress: metrics.conversionRate }), _jsx(KpiCard, { label: "Joined Candidates", value: metrics.joined, subtitle: "Confirmed hires", icon: CheckCircle2, accent: "emerald" })] }), _jsxs("div", { children: [_jsx("h3", { className: "mb-3 font-display text-xs font-bold uppercase tracking-wider text-slate-400", children: "Pool & Operations" }), _jsxs("div", { className: "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6", children: [_jsx(KpiCard, { label: "Recruiters in Pool", value: users.filter((u) => u.role === 'recruiter' && u.is_active && !u.team_id).length, subtitle: "Unassigned \u2014 waiting for TL request", icon: Users, accent: "navy" }), _jsx(KpiCard, { label: "Recruiters Assigned", value: users.filter((u) => u.role === 'recruiter' && u.is_active && u.team_id).length, subtitle: "Working under a Team Lead", icon: UserCheck, accent: "blue" }), _jsx(KpiCard, { label: "Candidate Pool", value: leads.filter((l) => l.is_central_pool && !l.assigned_to).length, subtitle: "Auto Recruiter leads awaiting request", icon: Database, accent: "cyan" }), _jsx(KpiCard, { label: "Open JDs", value: jobs.filter((j) => j.status === 'open').length, subtitle: `${clients.length} client${clients.length === 1 ? '' : 's'} live`, icon: Briefcase, accent: "violet" }), _jsx(KpiCard, { label: "Active Now", value: workSessions?.totals.activeNow ?? 0, subtitle: "Users online in last 15 min", icon: MonitorSmartphone, accent: "amber" }), _jsx(KpiCard, { label: "Approved Payouts", value: `₹${(earnings.summary?.approvedTotal ?? 0).toLocaleString('en-IN')}`, subtitle: `₹${(earnings.summary?.pendingTotal ?? 0).toLocaleString('en-IN')} pending vesting`, icon: Wallet, accent: "emerald" })] })] }), _jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-2", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-4 flex items-center justify-between", children: [_jsxs("div", { children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Activity & Conversion Trend" }), _jsx("p", { className: "text-xs text-slate-500", children: "Status updates, interviews & conversions over time" })] }), _jsx(Activity, { className: "h-4 w-4 text-blue-600" })] }), _jsx("div", { className: "h-72", children: _jsx(ResponsiveContainer, { width: "100%", height: "100%", children: _jsxs(AreaChart, { data: analytics.trendSeries, children: [_jsx(CartesianGrid, { strokeDasharray: "3 3", stroke: "#e2e8f0" }), _jsx(XAxis, { dataKey: "date", tick: { fontSize: 11, fill: '#64748b' } }), _jsx(YAxis, { tick: { fontSize: 11, fill: '#64748b' } }), _jsx(Tooltip, {}), _jsx(Legend, { wrapperStyle: { fontSize: 11 } }), _jsx(Area, { type: "monotone", dataKey: "calls", name: "Calls/Updates", stroke: "#1e3a8a", fill: "#dbeafe", strokeWidth: 2 }), _jsx(Area, { type: "monotone", dataKey: "interviews", name: "Interviews", stroke: "#7387d8", fill: "#ede9fe", strokeWidth: 2 }), _jsx(Area, { type: "monotone", dataKey: "conversions", name: "Conversions", stroke: "#059669", fill: "#d1fae5", strokeWidth: 2 })] }) }) })] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-4 flex items-center justify-between", children: [_jsxs("div", { children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Team Performance Comparison" }), _jsx("p", { className: "text-xs text-slate-500", children: "Total leads vs interviews vs joined candidates" })] }), _jsx(Users, { className: "h-4 w-4 text-[#26374b]" })] }), _jsx("div", { className: "h-72", children: _jsx(ResponsiveContainer, { width: "100%", height: "100%", children: _jsxs(BarChart, { data: analytics.teamPerformance, children: [_jsx(CartesianGrid, { strokeDasharray: "3 3", stroke: "#e2e8f0" }), _jsx(XAxis, { dataKey: "teamName", tick: { fontSize: 11, fill: '#64748b' } }), _jsx(YAxis, { tick: { fontSize: 11, fill: '#64748b' } }), _jsx(Tooltip, {}), _jsx(Legend, { wrapperStyle: { fontSize: 11 } }), _jsx(Bar, { dataKey: "totalLeads", name: "Total Leads", fill: "#26374b", radius: [4, 4, 0, 0] }), _jsx(Bar, { dataKey: "interviews", name: "Interviews", fill: "#4688be", radius: [4, 4, 0, 0] }), _jsx(Bar, { dataKey: "conversions", name: "Conversions", fill: "#0d9488", radius: [4, 4, 0, 0] }), _jsx(Bar, { dataKey: "joined", name: "Joined", fill: "#10b981", radius: [4, 4, 0, 0] })] }) }) })] })] }), _jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-12", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Team Performance Summary" }), _jsx("div", { className: "mt-4 space-y-3", children: analytics.teamPerformance.map((t) => (_jsxs("div", { className: "rounded-xl border border-slate-100 bg-slate-50/70 p-3.5", children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsxs("div", { children: [_jsx("p", { className: "text-xs font-bold text-[#26374b]", children: t.teamName }), _jsxs("p", { className: "text-[11px] text-slate-500", children: ["Lead: ", t.leadName, " \u2022 ", t.recruiterCount, " recruiters"] })] }), _jsxs("span", { className: "rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700", children: [t.conversionRate, "% conv"] })] }), _jsxs("div", { className: "mt-2.5 flex items-center justify-between text-[11px] text-slate-600", children: [_jsxs("span", { children: ["Leads: ", t.totalLeads] }), _jsxs("span", { children: ["Pending: ", t.pendingCalls] }), _jsxs("span", { children: ["Joined: ", t.joined] })] }), _jsx("div", { className: "mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200", children: _jsx("div", { className: "h-full rounded-full bg-blue-600", style: { width: `${Math.min(100, (t.assignedLeads / Math.max(1, t.dailyTarget)) * 100)}%` } }) })] }, t.teamId))) })] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-7", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "HR Recruiter Leaderboard" }), _jsx("div", { className: "mt-4 overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { children: _jsxs("tr", { className: "border-b border-slate-200 text-[11px] font-bold tracking-wider text-slate-500 uppercase", children: [_jsx("th", { className: "pb-2.5", children: "Recruiter" }), _jsx("th", { className: "pb-2.5", children: "Team" }), _jsx("th", { className: "pb-2.5 text-right", children: "Leads" }), _jsx("th", { className: "pb-2.5 text-right", children: "Pending" }), _jsx("th", { className: "pb-2.5 text-right", children: "Conv." }), _jsx("th", { className: "pb-2.5 text-right", children: "Joined" }), _jsx("th", { className: "pb-2.5 text-right", children: "Rate" })] }) }), _jsx("tbody", { className: "divide-y divide-slate-100", children: analytics.recruiterPerformance.map((r, idx) => (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsx("td", { className: "py-2.5", children: _jsxs("div", { className: "flex items-center gap-2", children: [_jsx("span", { className: "flex h-5 w-5 items-center justify-center rounded-full bg-[#26374b]/10 text-[10px] font-bold text-[#26374b]", children: idx + 1 }), _jsxs("div", { children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: r.fullName }), _jsx("p", { className: "text-[10px] text-slate-400", children: r.languages.join(', ') })] })] }) }), _jsx("td", { className: "py-2.5 text-slate-600", children: r.teamName }), _jsx("td", { className: "py-2.5 text-right font-semibold", children: r.assignedCount }), _jsx("td", { className: "py-2.5 text-right text-amber-700", children: r.pendingCalls }), _jsx("td", { className: "py-2.5 text-right font-semibold text-blue-700", children: r.conversions }), _jsx("td", { className: "py-2.5 text-right font-bold text-emerald-700", children: r.joined }), _jsx("td", { className: "py-2.5 text-right", children: _jsxs("span", { className: "rounded-md bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700", children: [r.conversionRate, "%"] }) })] }, r.recruiterId))) })] }) })] })] })] })), activeTab === 'clients' && (_jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-12", children: [_jsxs("div", { className: "space-y-6 xl:col-span-5", children: [_jsxs("form", { onSubmit: handleCreateClient, className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3", children: [_jsxs("h3", { className: "flex items-center gap-2 font-display text-sm font-bold text-[#26374b]", children: [_jsx(Building2, { className: "h-4 w-4 text-blue-600" }), "Add Client Company"] }), _jsx("input", { required: true, placeholder: "Company Name", value: clientForm.name, onChange: (e) => setClientForm({ ...clientForm, name: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" }), _jsxs("div", { className: "grid grid-cols-2 gap-2", children: [_jsx("input", { required: true, placeholder: "Industry (e.g. FinTech)", value: clientForm.industry, onChange: (e) => setClientForm({ ...clientForm, industry: e.target.value }), className: "rounded-lg border border-slate-300 px-3 py-2 text-xs" }), _jsx("input", { placeholder: "City", value: clientForm.city, onChange: (e) => setClientForm({ ...clientForm, city: e.target.value }), className: "rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { className: "grid grid-cols-2 gap-2", children: [_jsx("input", { placeholder: "Contact Person", value: clientForm.contact_person, onChange: (e) => setClientForm({ ...clientForm, contact_person: e.target.value }), className: "rounded-lg border border-slate-300 px-3 py-2 text-xs" }), _jsx("input", { placeholder: "Contact Email", value: clientForm.contact_email, onChange: (e) => setClientForm({ ...clientForm, contact_email: e.target.value }), className: "rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("button", { type: "submit", className: "inline-flex items-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), "Add Client"] })] }), _jsxs("form", { onSubmit: handleCreateTeam, className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3", children: [_jsxs("h3", { className: "flex items-center gap-2 font-display text-sm font-bold text-[#26374b]", children: [_jsx(Users, { className: "h-4 w-4 text-violet-600" }), "Create Client Team"] }), _jsxs("select", { required: true, value: teamForm.client_id, onChange: (e) => setTeamForm({ ...teamForm, client_id: e.target.value }), className: "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs", children: [_jsx("option", { value: "", children: "Select client" }), clients.map((client) => _jsx("option", { value: client.id, children: client.name }, client.id))] }), _jsx("input", { required: true, placeholder: "Team name", value: teamForm.name, onChange: (e) => setTeamForm({ ...teamForm, name: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" }), _jsx("input", { placeholder: "Region (e.g. Pan India)", value: teamForm.region, onChange: (e) => setTeamForm({ ...teamForm, region: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" }), _jsx(MultiSelectDropdown, { label: "Team Leads (optional)", options: users.filter((user) => user.role === 'team_lead' && user.is_active).map((lead) => ({ value: lead.id, label: lead.full_name })), value: teamForm.lead_ids, onChange: (lead_ids) => setTeamForm({ ...teamForm, lead_ids }) }), _jsxs("button", { type: "submit", className: "inline-flex items-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), "Create Team"] })] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3", children: [_jsxs("h3", { className: "flex items-center gap-2 font-display text-sm font-bold text-[#26374b]", children: [_jsx(Briefcase, { className: "h-4 w-4 text-blue-600" }), "Role Postings (Team Lead Managed)"] }), _jsx("p", { className: "text-xs leading-relaxed text-slate-600", children: "Each Team Lead publishes roles and job descriptions for their own client (e.g., Apala \u2192 Paytm). Freelancers only see and pitch roles from their assigned client team. You have read-only visibility here." }), _jsxs("div", { className: "rounded-lg bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900", children: [jobs.filter((j) => j.status === 'open').length, " open roles across ", clients.length, " clients."] })] })] }), _jsxs("div", { className: "space-y-4 xl:col-span-7", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("h3", { className: "mb-3 font-display text-sm font-bold text-[#26374b]", children: ["Active Job Openings (", jobs.length, ")"] }), _jsx("div", { className: "space-y-3", children: jobs.map((j) => (_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5", children: [_jsxs("div", { children: [_jsx("p", { className: "text-xs font-bold text-[#26374b]", children: j.title }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [j.client_name, " \u2022 ", j.city, " \u2022 ", j.salary_range, " \u2022 ", j.positions_filled, "/", j.positions_total, " filled"] }), _jsx("div", { className: "mt-1.5 flex flex-wrap gap-1", children: j.required_languages.map((l) => (_jsx("span", { className: "rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700", children: l }, l))) }), j.description && _jsx("p", { className: "mt-1.5 line-clamp-2 text-[11px] text-slate-500", children: j.description })] }), _jsxs("select", { value: j.status, onChange: async (e) => {
                                                        await portalApi.updateJob(j.id, { status: e.target.value });
                                                        loadAll();
                                                    }, className: "rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold", children: [_jsx("option", { value: "open", children: "Open" }), _jsx("option", { value: "paused", children: "Paused" }), _jsx("option", { value: "closed", children: "Closed" })] })] }, j.id))) })] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("h3", { className: "mb-3 font-display text-sm font-bold text-[#26374b]", children: ["Client Directory (", clients.length, ")"] }), _jsx("div", { className: "grid gap-3 sm:grid-cols-2", children: clients.map((c) => (_jsxs("div", { className: "rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: c.name }), _jsxs("p", { className: "text-slate-500", children: [c.industry, " \u2022 ", c.city] }), _jsxs("p", { className: "mt-1 text-[11px] text-slate-600", children: [c.contact_person, " (", c.contact_email, ")"] })] }, c.id))) })] })] })] })), activeTab === 'budget' && (_jsxs("form", { onSubmit: handleSaveSettings, className: "mb-6 grid grid-cols-1 gap-6 xl:grid-cols-12", children: [_jsxs("div", { className: "space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-6", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Lead Allocation Rules" }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Batch Size" }), _jsx("input", { type: "number", min: 1, max: 25, value: settingsForm.batch_size, onChange: (e) => setSettingsForm({ ...settingsForm, batch_size: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Daily Lead Limit" }), _jsx("input", { type: "number", min: 1, max: 100, value: settingsForm.daily_lead_limit, onChange: (e) => setSettingsForm({ ...settingsForm, daily_lead_limit: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Retention Days" }), _jsx("input", { type: "number", min: 1, max: 365, value: settingsForm.retention_days, onChange: (e) => setSettingsForm({ ...settingsForm, retention_days: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Pending \u2192 Pool Days" }), _jsx("input", { type: "number", min: 0, max: 30, value: settingsForm.pending_pool_days, onChange: (e) => setSettingsForm({ ...settingsForm, pending_pool_days: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "No Response \u2192 Pool Days" }), _jsx("input", { type: "number", min: 1, max: 30, value: settingsForm.stale_pool_days, onChange: (e) => setSettingsForm({ ...settingsForm, stale_pool_days: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] })] }), _jsxs("label", { className: "flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700", children: [_jsx("input", { type: "checkbox", checked: settingsForm.incentives_enabled === 'true', onChange: (e) => setSettingsForm({ ...settingsForm, incentives_enabled: e.target.checked ? 'true' : 'false' }) }), "Incentive eligibility enabled"] })] }), _jsxs("div", { className: "space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-6", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Incentive Amounts (\u20B9)" }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Fresh Lead" }), _jsx("input", { type: "number", min: 0, value: settingsForm.regular_incentive, onChange: (e) => setSettingsForm({ ...settingsForm, regular_incentive: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Slot 2" }), _jsx("input", { type: "number", min: 0, value: settingsForm.shared_pool_incentive, onChange: (e) => setSettingsForm({ ...settingsForm, shared_pool_incentive: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Self Referral" }), _jsx("input", { type: "number", min: 0, value: settingsForm.self_referral_incentive, onChange: (e) => setSettingsForm({ ...settingsForm, self_referral_incentive: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Cross-Team Total" }), _jsx("input", { type: "number", min: 0, value: settingsForm.cross_team_referral_total, onChange: (e) => setSettingsForm({ ...settingsForm, cross_team_referral_total: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Origin %" }), _jsx("input", { type: "number", min: 0, max: 100, value: settingsForm.cross_team_origin_percent, onChange: (e) => setSettingsForm({ ...settingsForm, cross_team_origin_percent: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Converting %" }), _jsx("input", { type: "number", min: 0, max: 100, value: settingsForm.cross_team_converting_percent, onChange: (e) => setSettingsForm({ ...settingsForm, cross_team_converting_percent: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] })] }), _jsxs("p", { className: "rounded-lg bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900", children: ["Cross-team split must total 100%. Current saved settings: batch ", settings?.batch_size ?? '—', ", retention ", settings?.retention_days ?? '—', " days, incentives ", settings?.incentives_enabled ?? '—', "."] })] }), _jsx("div", { className: "xl:col-span-12", children: _jsxs("button", { type: "submit", className: "inline-flex items-center gap-1.5 rounded-lg bg-[#26374b] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#3d5d85]", children: [_jsx(CheckCircle2, { className: "h-4 w-4" }), " Save Portal Settings"] }) })] })), activeTab === 'budget' && (_jsxs("div", { className: "space-y-6", children: [_jsxs("div", { className: "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5", children: [_jsx(KpiCard, { label: "Pending Wallet", value: `₹${(earnings.summary.pendingTotal || earnings.summary.pendingVestingTotal).toLocaleString('en-IN')}`, subtitle: "Awaiting Joined date or installment vesting", icon: CalendarClock, accent: "amber" }), _jsx(KpiCard, { label: "Eligible", value: `₹${earnings.summary.eligibleTotal.toLocaleString('en-IN')}`, subtitle: "Retention completed", icon: CheckCircle2, accent: "blue" }), _jsx(KpiCard, { label: "Approved", value: `₹${earnings.summary.approvedTotal.toLocaleString('en-IN')}`, subtitle: "Ready for payment", icon: UserCheck, accent: "violet" }), _jsx(KpiCard, { label: "Paid", value: `₹${earnings.summary.paidTotal.toLocaleString('en-IN')}`, subtitle: "Disbursed incentives", icon: Wallet, accent: "emerald" }), _jsx(KpiCard, { label: "Retention Rule", value: `${settings?.retention_days ?? '60'}d`, subtitle: settings?.incentives_enabled === 'false' ? 'Incentives paused' : 'Admin configurable', icon: Shield, accent: "navy" })] }), _jsx("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-4 py-3", children: "Recruiter" }), _jsx("th", { className: "px-4 py-3", children: "Candidate & Client" }), _jsx("th", { className: "px-4 py-3", children: "Incentive Type" }), _jsx("th", { className: "px-4 py-3", children: "Amount" }), _jsx("th", { className: "px-4 py-3", children: "Installment Tenure" }), _jsx("th", { className: "px-4 py-3", children: "Status" }), _jsx("th", { className: "px-4 py-3 text-right", children: "Actions" })] }) }), _jsxs("tbody", { className: "divide-y divide-slate-100", children: [earnings.items.map((item) => (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsx("td", { className: "px-4 py-3 font-semibold text-[#26374b]", children: item.recruiter_name }), _jsxs("td", { className: "px-4 py-3", children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: item.lead_name }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [item.client_name, " \u2022 ", item.job_title] })] }), _jsx("td", { className: "px-4 py-3", children: _jsx("span", { className: "rounded-full bg-violet-50 px-2 py-0.5 font-bold text-violet-700", children: item.incentive_type.replace(/_/g, ' ') }) }), _jsxs("td", { className: "px-4 py-3 font-display font-bold text-[#26374b]", children: [_jsxs("p", { children: ["\u20B9", item.amount] }), _jsxs("p", { className: "font-sans text-[10px] font-medium text-slate-500", children: ["\u20B9", item.available_amount ?? item.amount, " available"] })] }), _jsx("td", { className: "px-4 py-3", children: _jsxs("div", { className: "w-36", children: [_jsxs("div", { className: "flex justify-between text-[10px] text-slate-500", children: [_jsxs("span", { children: [item.candidate_days_worked ?? 0, "d"] }), _jsxs("span", { children: [item.vesting_days_required, "d"] })] }), _jsx("div", { className: "mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200", children: _jsx("div", { className: `h-full rounded-full ${item.candidate_tenure_completed ? 'bg-emerald-600' : 'bg-amber-500'}`, style: { width: `${Math.min(100, Math.round(((item.candidate_days_worked ?? 0) / Math.max(1, item.vesting_days_required)) * 100))}%` } }) })] }) }), _jsx("td", { className: "px-4 py-3", children: _jsx("span", { className: `rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${item.status === 'paid'
                                                                ? 'bg-emerald-100 text-emerald-800'
                                                                : item.status === 'approved'
                                                                    ? 'bg-violet-100 text-violet-800'
                                                                    : item.status === 'eligible'
                                                                        ? 'bg-blue-100 text-blue-800'
                                                                        : 'bg-amber-100 text-amber-800'}`, children: item.status.replace('_', ' ') }) }), _jsx("td", { className: "px-4 py-3 text-right", children: _jsxs("div", { className: "inline-flex gap-1.5", children: [item.status === 'pending' && _jsx("span", { className: "px-2.5 py-1 text-[11px] text-slate-500", children: item.candidate_joined_at ? 'Waiting for vesting' : 'Waiting for Joined' }), item.status === 'eligible' && item.reserved_amount === 0 && item.withdrawn_amount === 0 && (_jsx("button", { onClick: async () => {
                                                                        await portalApi.verifyEarning(item.id, { status: 'approved' });
                                                                        showToast(`₹${item.amount} incentive approved for payment.`);
                                                                        loadAll();
                                                                    }, className: "rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100", children: "Approve" })), item.status === 'approved' && _jsx("span", { className: "px-2.5 py-1 text-[11px] text-slate-500", children: item.reserved_amount > 0 ? 'Withdrawal requested' : 'Available for withdrawal' })] }) })] }, item.id))), earnings.items.length === 0 && (_jsx("tr", { children: _jsx("td", { colSpan: 7, className: "p-8 text-center text-slate-500", children: "No conversion payout records yet. Records appear automatically when candidates are Selected/Joined." }) }))] })] }) }) })] })), activeTab === 'pools' && (_jsx("div", { className: "space-y-5", children: _jsxs("div", { className: "rounded-xl border border-cyan-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-1 flex items-center gap-2", children: [_jsx(FileSpreadsheet, { className: "h-4 w-4 text-cyan-700" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Upload Candidate Leads to Central Pool" })] }), _jsx("p", { className: "mb-3 text-xs text-slate-500", children: "Candidate Name and valid Phone Number are required. Candidate ID and Application ID are stored when present. A Job ID must match a Team Lead's open job; if missing, map the sheet to an open job below. Application ID is not used as the Job ID. Email, City, Area, Education, Language, and AI call details are imported when present. Blank rows, unrelated sheets, and extra columns are ignored." }), _jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsx("input", { ref: poolFileRef, type: "file", accept: ".xlsx,.xls,.csv", className: "hidden", onChange: (event) => {
                                        const file = event.target.files?.[0];
                                        event.target.value = '';
                                        void handlePoolFileSelected(file);
                                    } }), _jsxs("button", { type: "button", onClick: () => poolFileRef.current?.click(), className: "inline-flex items-center gap-1.5 rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-2 text-xs font-semibold text-cyan-800 hover:bg-cyan-100", children: [_jsx(FileSpreadsheet, { className: "h-3.5 w-3.5" }), "Choose Excel / CSV"] }), _jsxs("button", { type: "button", onClick: handleDownloadTemplate, className: "inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50", children: [_jsx(Download, { className: "h-3.5 w-3.5" }), "Download Template"] }), _jsx("span", { className: "text-[11px] text-slate-400", children: "Maximum 10 MB and 5,000 valid rows per upload" })] }), poolUpload && (_jsxs("div", { className: "mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [_jsxs("div", { children: [_jsx("p", { className: "text-xs font-bold text-[#26374b]", children: poolUpload.fileName }), _jsxs("p", { className: "text-[11px] text-slate-500", children: [poolUpload.rows.length, " valid rows \u2022 ", poolUpload.skippedRowCount, " rows missing a name or valid phone; blank/noise rows ignored"] })] }), _jsx("button", { type: "button", onClick: () => {
                                                setPoolUpload(null);
                                                setPoolUploadConsent(false);
                                            }, className: "rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100", children: "Remove File" })] }), poolUpload.needsJobMapping && (_jsxs("label", { className: "mt-3 block max-w-xl text-[11px] font-semibold text-slate-700", children: ["This file has no Job ID column. Choose the open job these candidates belong to:", _jsxs("select", { value: poolUploadJobCode, onChange: (event) => setPoolUploadJobCode(event.target.value), className: "mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium", children: [_jsx("option", { value: "", children: "Select an open job\u2026" }), jobs.filter((job) => job.status === 'open' && job.job_code).map((job) => (_jsxs("option", { value: job.job_code, children: [job.title, " \u2014 ", job.job_code] }, job.id)))] }), _jsx("span", { className: "mt-1 block font-normal text-slate-500", children: "No Candidate ID column was found; those IDs will remain blank. The portal still assigns each candidate its own internal record ID." })] })), _jsxs("div", { className: "mt-3 overflow-x-auto rounded-md border border-slate-200 bg-white", children: [_jsxs("table", { className: "w-full text-left text-[11px]", children: [_jsx("thead", { className: "border-b border-slate-100 bg-slate-50 text-slate-500", children: _jsxs("tr", { children: [_jsx("th", { className: "px-2.5 py-2", children: "Candidate ID" }), _jsx("th", { className: "px-2.5 py-2", children: "Job ID" }), _jsx("th", { className: "px-2.5 py-2", children: "Application ID" }), _jsx("th", { className: "px-2.5 py-2", children: "Candidate" }), _jsx("th", { className: "px-2.5 py-2", children: "Phone" }), _jsx("th", { className: "px-2.5 py-2", children: "Email" }), _jsx("th", { className: "px-2.5 py-2", children: "Education" }), _jsx("th", { className: "px-2.5 py-2", children: "Experience" }), _jsx("th", { className: "px-2.5 py-2", children: "City" }), _jsx("th", { className: "px-2.5 py-2", children: "Area" }), _jsx("th", { className: "px-2.5 py-2", children: "Language" })] }) }), _jsx("tbody", { children: poolUpload.rows.slice(0, 5).map((row, index) => (_jsxs("tr", { className: "border-b border-slate-50 last:border-0", children: [_jsx("td", { className: "px-2.5 py-2 font-mono text-slate-600", children: row.external_candidate_id }), _jsx("td", { className: "px-2.5 py-2 font-mono text-slate-600", children: row.job_code || poolUploadJobCode || 'Select below' }), _jsx("td", { className: "px-2.5 py-2 font-mono text-slate-600", children: row.ai_call_details.application_id || '—' }), _jsx("td", { className: "px-2.5 py-2 font-semibold text-slate-700", children: row.full_name }), _jsx("td", { className: "px-2.5 py-2 text-slate-600", children: row.phone }), _jsx("td", { className: "px-2.5 py-2 text-slate-600", children: row.email || '—' }), _jsx("td", { className: "px-2.5 py-2 text-slate-600", children: row.education }), _jsx("td", { className: "px-2.5 py-2 text-slate-600", children: row.experience || '—' }), _jsx("td", { className: "px-2.5 py-2 text-slate-600", children: row.city || '—' }), _jsx("td", { className: "px-2.5 py-2 text-slate-600", children: row.area || '—' }), _jsx("td", { className: "px-2.5 py-2 text-slate-600", children: row.preferred_language || '—' })] }, `${row.phone}-${index}`))) })] }), poolUpload.rows.length > 5 && (_jsxs("p", { className: "border-t border-slate-100 px-2.5 py-1.5 text-[10px] text-slate-400", children: ["Showing first 5 of ", poolUpload.rows.length, " valid rows."] }))] }), _jsxs("label", { className: "mt-3 flex items-start gap-2 text-[11px] font-medium text-slate-700", children: [_jsx("input", { type: "checkbox", checked: poolUploadConsent, onChange: (event) => setPoolUploadConsent(event.target.checked), className: "mt-0.5" }), "I confirm these candidates consented to be contacted for recruitment."] }), _jsx("button", { type: "button", disabled: !poolUploadConsent || poolUploadBusy || (poolUpload.needsJobMapping && !poolUploadJobCode), onClick: () => void handlePoolUpload(), className: "mt-3 rounded-lg bg-[#26374b] px-4 py-2 text-xs font-bold text-white hover:bg-[#3d5d85] disabled:cursor-not-allowed disabled:opacity-50", children: poolUploadBusy ? 'Uploading candidates…' : `Upload ${poolUpload.rows.length} Candidates` })] }))] }) })), activeTab === 'users' && (_jsxs("div", { className: "space-y-5", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-1 flex items-center gap-2", children: [_jsx(Plus, { className: "h-4 w-4 text-emerald-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Quick Add" })] }), _jsxs("select", { value: addType, onChange: (e) => setAddType(e.target.value), className: "mb-3 w-full max-w-xs rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:border-blue-400 focus:outline-none", children: [_jsx("option", { value: "", children: "Select what to add\u2026" }), _jsx("option", { value: "admin", children: "Admin" }), _jsx("option", { value: "team_lead", children: "Team Lead" }), _jsx("option", { value: "recruiter", children: "Recruiter" })] }), addType && (_jsxs("div", { className: "rounded-xl border border-slate-100 bg-slate-50/70 p-4", children: [_jsxs("p", { className: "mb-3 text-xs font-bold text-[#26374b]", children: [addType === 'admin' && 'New Administrator', addType === 'team_lead' && 'New Team Lead (assign one or more client teams afterwards under Users)', addType === 'recruiter' && 'New Recruiter → goes to the individual recruiter pool, unassigned', addType === 'candidate' && 'New Candidate → goes to the Auto Recruiter candidate pool'] }), _jsxs("div", { className: "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3", children: [_jsx("input", { value: addForm.name, onChange: (e) => setAddForm((f) => ({ ...f, name: e.target.value })), placeholder: "Full name *", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), (addType === 'admin' || addType === 'team_lead' || addType === 'recruiter') && (_jsxs(_Fragment, { children: [_jsx("input", { value: addForm.email, onChange: (e) => setAddForm((f) => ({ ...f, email: e.target.value })), placeholder: "Email *", type: "email", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), _jsx("input", { value: addForm.password, onChange: (e) => setAddForm((f) => ({ ...f, password: e.target.value })), placeholder: "Password (min 8) *", type: "password", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), _jsx("input", { value: addForm.phone, onChange: (e) => setAddForm((f) => ({ ...f, phone: e.target.value })), placeholder: "Phone", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), _jsxs("select", { value: addForm.city, onChange: (e) => setAddForm((f) => ({ ...f, city: e.target.value })), className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none", children: [_jsx("option", { value: "", children: "Select state\u2026" }), INDIAN_STATES.map((s) => _jsx("option", { value: s, children: s }, s))] }), addType === 'recruiter' && (_jsx("input", { value: addForm.recruiterCity, onChange: (e) => setAddForm((f) => ({ ...f, recruiterCity: e.target.value })), placeholder: "Recruiter city (for JD matching)", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }))] })), addType === 'candidate' && (_jsxs(_Fragment, { children: [_jsx("input", { value: addForm.phone, onChange: (e) => setAddForm((f) => ({ ...f, phone: e.target.value })), placeholder: "Phone *", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), _jsx("input", { value: addForm.email, onChange: (e) => setAddForm((f) => ({ ...f, email: e.target.value })), placeholder: "Email", type: "email", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), _jsx("input", { value: addForm.education, onChange: (e) => setAddForm((f) => ({ ...f, education: e.target.value })), placeholder: "Education", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), _jsx("input", { value: addForm.city, onChange: (e) => setAddForm((f) => ({ ...f, city: e.target.value })), placeholder: "City", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), _jsx("input", { value: addForm.town, onChange: (e) => setAddForm((f) => ({ ...f, town: e.target.value })), placeholder: "Town / Area", className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none" }), _jsx("select", { value: addForm.language, onChange: (e) => setAddForm((f) => ({ ...f, language: e.target.value })), className: "rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-400 focus:outline-none", children: COMMON_LANGUAGES.map((l) => _jsx("option", { value: l, children: l }, l)) })] }))] }), (addType === 'team_lead' || addType === 'recruiter') && (_jsxs("div", { className: "mt-3", children: [_jsx("p", { className: "mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400", children: "Languages" }), _jsx("div", { className: "flex flex-wrap gap-1.5", children: COMMON_LANGUAGES.map((lang) => {
                                                    const active = addLangs.includes(lang);
                                                    return (_jsx("button", { type: "button", onClick: () => setAddLangs((ls) => (active ? ls.filter((l) => l !== lang) : [...ls, lang])), className: `rounded-full px-2.5 py-1 text-[10px] font-semibold ${active ? 'bg-blue-600 text-white' : 'bg-white text-slate-500 ring-1 ring-slate-200'}`, children: lang }, lang));
                                                }) })] })), _jsxs("div", { className: "mt-3 flex gap-2", children: [_jsx("button", { disabled: addBusy, onClick: handleQuickAdd, className: "rounded-lg bg-[#26374b] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#3d5d85] disabled:opacity-50", children: addBusy ? 'Saving…' : `Save ${addType === 'admin' ? 'Admin' : addType === 'team_lead' ? 'Team Lead' : addType === 'recruiter' ? 'Recruiter' : 'Candidate'}` }), _jsx("button", { onClick: resetAddForm, className: "rounded-lg border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50", children: "Cancel" })] })] }))] }), _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-3 flex items-center gap-2", children: [_jsx(Users, { className: "h-4 w-4 text-violet-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Added Users" }), _jsxs("span", { className: "text-[11px] font-semibold text-slate-400", children: [users.length, " total"] })] }), _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { children: _jsxs("tr", { className: "border-b border-slate-100 text-[10px] uppercase tracking-wide text-slate-400", children: [_jsx("th", { className: "pb-2 pr-3", children: "Name" }), _jsx("th", { className: "pb-2 pr-3", children: "Role" }), _jsx("th", { className: "pb-2 pr-3", children: "Email" }), _jsx("th", { className: "pb-2 pr-3", children: "Phone" }), _jsx("th", { className: "pb-2 pr-3", children: "Location" }), _jsx("th", { className: "pb-2 pr-3", children: "Status" }), _jsx("th", { className: "pb-2" })] }) }), _jsxs("tbody", { children: [users.map((u) => (_jsxs("tr", { className: "border-b border-slate-50 last:border-0", children: [_jsx("td", { className: "py-2.5 pr-3 font-bold text-[#26374b]", children: u.full_name }), _jsx("td", { className: "py-2.5 pr-3 text-slate-600 capitalize", children: String(u.role).replace(/_/g, ' ') }), _jsx("td", { className: "py-2.5 pr-3 text-slate-600", children: u.email }), _jsx("td", { className: "py-2.5 pr-3 text-slate-600", children: u.phone || '—' }), _jsx("td", { className: "py-2.5 pr-3 text-slate-600", children: [u.city, u.region].filter(Boolean).join(', ') || '—' }), _jsx("td", { className: "py-2.5 pr-3", children: _jsx("span", { className: `rounded-full px-2 py-0.5 text-[10px] font-bold ${u.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`, children: u.is_active ? 'Active' : 'Inactive' }) }), _jsx("td", { className: "py-2.5 text-right", children: _jsxs("div", { className: "inline-flex items-center gap-1.5", children: [_jsxs("button", { onClick: () => openEditUser(u), className: "inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100", children: [_jsx(Edit3, { className: "h-3 w-3" }), "Edit"] }), _jsxs("button", { onClick: () => handleToggleUserActive(u), className: `inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold ${u.is_active
                                                                            ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                                                                            : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'}`, children: [_jsx(Power, { className: "h-3 w-3" }), u.is_active ? 'Deactivate' : 'Activate'] })] }) })] }, u.id))), users.length === 0 && (_jsx("tr", { children: _jsx("td", { colSpan: 7, className: "py-6 text-center text-slate-400", children: "No users yet \u2014 add one via the dropdown above." }) }))] })] }) })] })] })), activeTab === 'reports' && (_jsx("div", { className: "space-y-6", children: _jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-5 shadow-xs", children: [_jsxs("div", { className: "mb-4 flex flex-wrap items-center justify-between gap-2", children: [_jsxs("div", { children: [_jsxs("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: ["Master Candidate Pipeline (", leads.length, " records)"] }), _jsx("p", { className: "text-xs text-slate-500", children: "Click any candidate to inspect full status trail & call remarks" })] }), _jsxs("button", { onClick: handleExportExcel, className: "inline-flex items-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3d5d85]", children: [_jsx(Download, { className: "h-3.5 w-3.5" }), "Download Multi-Sheet Excel (.xlsx)"] })] }), _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-3 py-2.5", children: "Candidate" }), _jsx("th", { className: "px-3 py-2.5", children: "City / Language" }), _jsx("th", { className: "px-3 py-2.5", children: "Team" }), _jsx("th", { className: "px-3 py-2.5", children: "Assigned Recruiter" }), _jsx("th", { className: "px-3 py-2.5", children: "Status" }), _jsx("th", { className: "px-3 py-2.5", children: "Updated" })] }) }), _jsx("tbody", { className: "divide-y divide-slate-100", children: leads.slice(0, 60).map((l) => (_jsxs("tr", { onClick: () => setSelectedLeadId(l.id), className: "cursor-pointer hover:bg-blue-50/40", children: [_jsxs("td", { className: "px-3 py-2.5", children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: l.full_name }), _jsx("p", { className: "text-[11px] text-slate-500", children: l.phone })] }), _jsxs("td", { className: "px-3 py-2.5 text-slate-600", children: [l.city, " \u2022 ", _jsx("span", { className: "font-semibold", children: l.preferred_language })] }), _jsx("td", { className: "px-3 py-2.5 text-slate-600", children: l.team_name || 'Unassigned' }), _jsx("td", { className: "px-3 py-2.5 font-medium text-slate-700", children: l.assigned_to_name || 'Unassigned' }), _jsx("td", { className: "px-3 py-2.5", children: _jsx(StatusBadge, { status: l.status }) }), _jsx("td", { className: "px-3 py-2.5 text-slate-500", children: formatRelativeTime(l.updated_at) })] }, l.id))) })] }) })] }) })), activeTab === 'announcements' && (_jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-12", children: [_jsxs("form", { onSubmit: handlePostAnnouncement, className: "space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs xl:col-span-5", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(Megaphone, { className: "h-4 w-4 text-amber-600" }), _jsxs("div", { children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Post Announcement" }), _jsx("p", { className: "text-[11px] text-slate-500", children: "Shows as a pop-up banner at the top of the selected audience's dashboard." })] })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Title *" }), _jsx("input", { required: true, value: annForm.title, onChange: (e) => setAnnForm({ ...annForm, title: e.target.value }), placeholder: "e.g. Holiday schedule this week", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Message *" }), _jsx("textarea", { required: true, rows: 4, value: annForm.message, onChange: (e) => setAnnForm({ ...annForm, message: e.target.value }), placeholder: "Write the announcement shown to your audience...", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Visible To" }), _jsxs("select", { value: annForm.audience, onChange: (e) => setAnnForm({ ...annForm, audience: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs", children: [_jsx("option", { value: "all", children: "Everyone" }), _jsx("option", { value: "team_lead", children: "Team Leads only" }), _jsx("option", { value: "recruiter", children: "Recruiters only" }), _jsx("option", { value: "team", children: "Specific Team" })] })] }), annForm.audience === 'team' && (_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Team" }), _jsxs("select", { required: true, value: annForm.team_id, onChange: (e) => setAnnForm({ ...annForm, team_id: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs", children: [_jsx("option", { value: "", children: "\u2014 Select Team \u2014" }), teams.map((t) => (_jsx("option", { value: t.id, children: t.name }, t.id)))] })] }))] }), _jsxs("button", { type: "submit", className: "inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#26374b] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#3d5d85]", children: [_jsx(Megaphone, { className: "h-4 w-4" }), " Post Announcement"] })] }), _jsxs("div", { className: "space-y-3 xl:col-span-7", children: [_jsxs("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: ["All Announcements (", announcements.length, ")"] }), announcements.map((a) => (_jsx("div", { className: `rounded-xl border p-4 text-xs shadow-xs ${a.is_active ? 'border-amber-200 bg-amber-50/50' : 'border-slate-200 bg-slate-50 opacity-70'}`, children: _jsxs("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [_jsxs("div", { className: "min-w-0", children: [_jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsx("p", { className: "font-bold text-[#26374b]", children: a.title }), _jsx("span", { className: "rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200", children: a.audience === 'all'
                                                                ? 'Everyone'
                                                                : a.audience === 'team_lead'
                                                                    ? 'Team Leads'
                                                                    : a.audience === 'recruiter'
                                                                        ? 'Recruiters'
                                                                        : `Team: ${a.team_name || '—'}` }), !a.is_active && (_jsx("span", { className: "rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600", children: "Inactive" }))] }), _jsx("p", { className: "mt-1.5 leading-relaxed text-slate-600", children: a.message }), _jsxs("p", { className: "mt-1.5 text-[11px] text-slate-400", children: ["Posted by ", a.created_by_name, a.created_by_role ? ` (${a.created_by_role.replace('_', ' ')})` : '', " \u2022", ' ', formatRelativeTime(a.created_at)] })] }), _jsxs("div", { className: "flex shrink-0 gap-2", children: [_jsx("button", { onClick: () => handleToggleAnnouncement(a.id, !a.is_active), className: `rounded-lg px-3 py-1.5 text-[11px] font-semibold ${a.is_active
                                                        ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                                                        : 'bg-emerald-600 text-white hover:bg-emerald-700'}`, children: a.is_active ? 'Deactivate' : 'Activate' }), _jsx("button", { onClick: () => handleDeleteAnnouncement(a.id), className: "rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50", children: "Delete" })] })] }) }, a.id))), announcements.length === 0 && (_jsx("div", { className: "rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500", children: "No announcements yet. Post one to broadcast a message to your teams." }))] })] })), activeTab === 'attendance' && (_jsx(WorkSessionsPanel, { data: workSessions, period: wsPeriod, onPeriodChange: setWsPeriod, onRefresh: loadWorkSessions, showTeamFilter: true, teams: teams, teamFilter: wsTeamFilter, onTeamFilterChange: setWsTeamFilter, scopeLabel: "All freelancer teams" })), activeTab === 'security' && (_jsxs("div", { className: "space-y-6", children: [_jsxs("div", { className: "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4", children: [_jsx(KpiCard, { label: "Contact Reveals (200)", value: String(security?.revealHistory.length ?? 0), subtitle: "Logged freelancer PII reveals", icon: Eye, accent: "navy" }), _jsx(KpiCard, { label: "Suspicious Events", value: String(security?.events.filter((e) => SUSPICIOUS_EVENT_TYPES.has(e.event_type)).length ?? 0), subtitle: "Rate limits, denied access, client flags", icon: Shield, accent: "amber" }), _jsx(KpiCard, { label: "Active Sessions", value: String(security?.sessions.length ?? 0), subtitle: "Users active within token TTL (2h)", icon: MonitorSmartphone, accent: "blue" }), _jsx(KpiCard, { label: "Freelancers", value: String(security?.freelancers.length ?? 0), subtitle: "Export permissions managed below", icon: Users, accent: "violet" })] }), _jsxs("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: [_jsxs("div", { className: "flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3", children: [_jsx(History, { className: "h-4 w-4 text-blue-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Contact Reveal History" }), _jsx("span", { className: "text-[11px] text-slate-500", children: "Every freelancer contact reveal is logged with ID, candidate, timestamp and IP" })] }), _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-4 py-2.5", children: "Timestamp" }), _jsx("th", { className: "px-4 py-2.5", children: "Freelancer" }), _jsx("th", { className: "px-4 py-2.5", children: "Candidate" }), _jsx("th", { className: "px-4 py-2.5", children: "Channel" }), _jsx("th", { className: "px-4 py-2.5", children: "IP Address" })] }) }), _jsxs("tbody", { className: "divide-y divide-slate-100", children: [(security?.revealHistory || []).map((e) => (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsx("td", { className: "px-4 py-2.5 whitespace-nowrap text-slate-500", children: new Date(e.created_at).toLocaleString('en-IN') }), _jsxs("td", { className: "px-4 py-2.5 font-semibold text-[#26374b]", children: [e.actor_name, _jsx("span", { className: "ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600", children: e.actor_role.replace('_', ' ') })] }), _jsx("td", { className: "px-4 py-2.5 text-slate-700", children: e.lead_name || '—' }), _jsx("td", { className: "px-4 py-2.5", children: _jsx("span", { className: "rounded bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700", children: String(e.detail?.channel || 'manual_reveal') }) }), _jsx("td", { className: "px-4 py-2.5 font-mono text-[11px] text-slate-500", children: e.ip || '—' })] }, e.id))), (security?.revealHistory || []).length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 5, className: "px-4 py-8 text-center text-slate-500", children: "No contact reveals recorded yet." }) })] })] }) })] }), _jsxs("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3", children: [_jsxs("div", { className: "flex items-center gap-2", children: [_jsx(Shield, { className: "h-4 w-4 text-rose-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Freelancer Security Logs & Suspicious Activities" })] }), _jsx("div", { className: "flex gap-1.5", children: ['suspicious', 'all'].map((f) => (_jsx("button", { onClick: () => setSecFilter(f), className: `rounded-lg px-3 py-1 text-[11px] font-semibold capitalize ${secFilter === f ? 'bg-[#26374b] text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`, children: f === 'suspicious' ? 'Suspicious Only' : 'All Events' }, f))) })] }), _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-4 py-2.5", children: "Timestamp" }), _jsx("th", { className: "px-4 py-2.5", children: "Actor" }), _jsx("th", { className: "px-4 py-2.5", children: "Event" }), _jsx("th", { className: "px-4 py-2.5", children: "Candidate" }), _jsx("th", { className: "px-4 py-2.5", children: "IP" }), _jsx("th", { className: "px-4 py-2.5", children: "Details" })] }) }), _jsx("tbody", { className: "divide-y divide-slate-100", children: (security?.events || [])
                                                .filter((e) => secFilter === 'all' || SUSPICIOUS_EVENT_TYPES.has(e.event_type))
                                                .map((e) => (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsx("td", { className: "px-4 py-2.5 whitespace-nowrap text-slate-500", children: new Date(e.created_at).toLocaleString('en-IN') }), _jsxs("td", { className: "px-4 py-2.5", children: [_jsx("span", { className: "font-semibold text-[#26374b]", children: e.actor_name || 'anonymous' }), _jsx("span", { className: "ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600", children: e.actor_role.replace('_', ' ') || '—' })] }), _jsx("td", { className: "px-4 py-2.5", children: _jsx("span", { className: `rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold ${SUSPICIOUS_EVENT_TYPES.has(e.event_type) ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'}`, children: securityEventLabel(e.event_type) }) }), _jsx("td", { className: "px-4 py-2.5 text-slate-700", children: e.lead_name || '—' }), _jsx("td", { className: "px-4 py-2.5 font-mono text-[11px] text-slate-500", children: e.ip || '—' }), _jsx("td", { className: "max-w-[220px] truncate px-4 py-2.5 font-mono text-[10px] text-slate-400", children: JSON.stringify(e.detail) })] }, e.id))) })] }) })] }), _jsxs("div", { className: "grid grid-cols-1 gap-6 xl:grid-cols-2", children: [_jsxs("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: [_jsxs("div", { className: "flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3", children: [_jsx(KeyRound, { className: "h-4 w-4 text-violet-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Login History" })] }), _jsx("div", { className: "max-h-80 overflow-y-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "sticky top-0 border-b border-slate-100 bg-slate-50 text-[10px] font-bold text-slate-400 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-4 py-2", children: "Time" }), _jsx("th", { className: "px-4 py-2", children: "User" }), _jsx("th", { className: "px-4 py-2", children: "Result" }), _jsx("th", { className: "px-4 py-2", children: "IP" })] }) }), _jsxs("tbody", { className: "divide-y divide-slate-100", children: [(security?.loginHistory || []).map((e) => (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsx("td", { className: "px-4 py-2 whitespace-nowrap text-slate-500", children: new Date(e.created_at).toLocaleString('en-IN') }), _jsx("td", { className: "px-4 py-2 font-semibold text-[#26374b]", children: e.actor_name }), _jsx("td", { className: "px-4 py-2", children: _jsx("span", { className: `rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${e.event_type === 'login_success' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`, children: e.event_type === 'login_success' ? 'Success' : 'Failed' }) }), _jsx("td", { className: "px-4 py-2 font-mono text-[11px] text-slate-500", children: e.ip || '—' })] }, e.id))), (security?.loginHistory || []).length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 4, className: "px-4 py-6 text-center text-slate-500", children: "No login events yet." }) })] })] }) })] }), _jsxs("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: [_jsxs("div", { className: "flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3", children: [_jsx(MonitorSmartphone, { className: "h-4 w-4 text-blue-600" }), _jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Active Sessions" }), _jsx("span", { className: "text-[11px] text-slate-500", children: "Profiles active within the 2-hour token window" })] }), _jsx("div", { className: "max-h-80 overflow-y-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "sticky top-0 border-b border-slate-100 bg-slate-50 text-[10px] font-bold text-slate-400 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-4 py-2", children: "User" }), _jsx("th", { className: "px-4 py-2", children: "Role" }), _jsx("th", { className: "px-4 py-2", children: "Team" }), _jsx("th", { className: "px-4 py-2", children: "Last Active" })] }) }), _jsxs("tbody", { className: "divide-y divide-slate-100", children: [(security?.sessions || []).map((s) => (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsxs("td", { className: "px-4 py-2", children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: s.full_name }), _jsx("p", { className: "text-[10px] text-slate-400", children: s.email })] }), _jsx("td", { className: "px-4 py-2", children: _jsx("span", { className: "rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold capitalize text-slate-600", children: s.role.replace('_', ' ') }) }), _jsx("td", { className: "px-4 py-2 text-slate-600", children: s.team_name || '—' }), _jsx("td", { className: "px-4 py-2 whitespace-nowrap text-slate-500", children: s.last_active_at ? formatRelativeTime(s.last_active_at) : '—' })] }, s.id))), (security?.sessions || []).length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 4, className: "px-4 py-6 text-center text-slate-500", children: "No active sessions." }) })] })] }) })] })] }), _jsxs("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: [_jsxs("div", { className: "border-b border-slate-200 bg-slate-50 px-4 py-3", children: [_jsx("h3", { className: "font-display text-sm font-bold text-[#26374b]", children: "Data Export Permissions" }), _jsx("p", { className: "mt-0.5 text-[11px] text-slate-500", children: "Freelancers can never export candidate data. Team Leads require an explicit grant to use the export endpoint \u2014 every denied attempt is logged above." })] }), _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-4 py-2.5", children: "Freelancer" }), _jsx("th", { className: "px-4 py-2.5", children: "Email" }), _jsx("th", { className: "px-4 py-2.5", children: "Team" }), _jsx("th", { className: "px-4 py-2.5", children: "Status" }), _jsx("th", { className: "px-4 py-2.5 text-right", children: "Export Permission" })] }) }), _jsxs("tbody", { className: "divide-y divide-slate-100", children: [(security?.freelancers || []).map((f) => (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsx("td", { className: "px-4 py-2.5 font-semibold text-[#26374b]", children: f.full_name }), _jsx("td", { className: "px-4 py-2.5 text-slate-600", children: f.email }), _jsx("td", { className: "px-4 py-2.5 text-slate-600", children: f.team_name || '—' }), _jsx("td", { className: "px-4 py-2.5", children: f.is_active ? _jsx("span", { className: "rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800", children: "ACTIVE" }) : _jsx("span", { className: "rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600", children: "INACTIVE" }) }), _jsx("td", { className: "px-4 py-2.5 text-right", children: _jsx("button", { onClick: async () => {
                                                                    await portalApi.setExportPermission(f.id, !f.can_export_data);
                                                                    showToast(`Export permission ${!f.can_export_data ? 'granted to' : 'revoked for'} ${f.full_name}`);
                                                                    await loadAll();
                                                                }, className: `rounded-lg px-3 py-1 text-[10px] font-bold uppercase ${f.can_export_data ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`, children: f.can_export_data ? 'Allowed' : 'Denied' }) })] }, f.id))), (security?.freelancers || []).length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 5, className: "px-4 py-6 text-center text-slate-500", children: "No freelancers found." }) })] })] }) })] })] })), activeTab === 'audit' && (_jsxs("div", { className: "space-y-4", children: [_jsxs("div", { className: "relative max-w-sm", children: [_jsx(Search, { className: "absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" }), _jsx("input", { type: "text", placeholder: "Filter audit logs by actor or action...", value: auditSearch, onChange: (e) => setAuditSearch(e.target.value), className: "w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsx("div", { className: "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs", children: _jsx("div", { className: "overflow-x-auto", children: _jsxs("table", { className: "w-full text-left text-xs", children: [_jsx("thead", { className: "border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase", children: _jsxs("tr", { children: [_jsx("th", { className: "px-4 py-3", children: "Timestamp" }), _jsx("th", { className: "px-4 py-3", children: "Actor" }), _jsx("th", { className: "px-4 py-3", children: "Action" }), _jsx("th", { className: "px-4 py-3", children: "Entity" }), _jsx("th", { className: "px-4 py-3", children: "Details" })] }) }), _jsx("tbody", { className: "divide-y divide-slate-100", children: filteredAudit.map((log) => (_jsxs("tr", { className: "hover:bg-slate-50", children: [_jsx("td", { className: "px-4 py-2.5 whitespace-nowrap text-slate-500", children: new Date(log.created_at).toLocaleString('en-IN') }), _jsxs("td", { className: "px-4 py-2.5", children: [_jsx("span", { className: "font-semibold text-[#26374b]", children: log.actor_name }), ' ', _jsx("span", { className: "rounded bg-slate-100 px-1.5 py-0.5 text-[10px] capitalize text-slate-600", children: log.actor_role.replace('_', ' ') })] }), _jsx("td", { className: "px-4 py-2.5", children: _jsx("span", { className: "rounded-md bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-800", children: log.action }) }), _jsx("td", { className: "px-4 py-2.5 text-slate-600", children: log.entity_type }), _jsx("td", { className: "px-4 py-2.5 font-mono text-[11px] text-slate-500", children: JSON.stringify(log.details) })] }, log.id))) })] }) }) })] })), userModalOpen && (_jsx("div", { className: "fixed inset-0 z-50 flex items-start justify-center bg-[#17283d]/60 p-4 backdrop-blur-xs", onClick: () => setUserModalOpen(false), children: _jsxs("form", { onSubmit: handleSaveUser, onClick: (e) => e.stopPropagation(), className: "w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4", children: [_jsx("h3", { className: "font-display text-base font-bold text-[#26374b]", children: editingUser ? `Edit Account: ${editingUser.full_name}` : 'Create New User Account' }), _jsxs("div", { className: "grid grid-cols-1 gap-3 sm:grid-cols-2", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Full Name" }), _jsx("input", { required: true, value: userForm.full_name, onChange: (e) => setUserForm({ ...userForm, full_name: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Email" }), _jsx("input", { type: "email", required: true, disabled: Boolean(editingUser), value: userForm.email, onChange: (e) => setUserForm({ ...userForm, email: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-100" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: editingUser ? 'Reset Password (optional)' : 'Password' }), _jsx("input", { type: "password", required: !editingUser, minLength: editingUser ? undefined : 8, value: userForm.password, onChange: (e) => setUserForm({ ...userForm, password: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Phone" }), _jsx("input", { value: userForm.phone, onChange: (e) => setUserForm({ ...userForm, phone: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] }), _jsxs("div", { className: userForm.role === 'admin' ? 'sm:col-span-2' : '', children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Role" }), _jsxs("select", { value: userForm.role, onChange: (e) => {
                                                const nextRole = e.target.value;
                                                setUserForm((prev) => ({
                                                    ...prev,
                                                    role: nextRole,
                                                    ...(prev.role === 'admin' && nextRole !== 'admin'
                                                        ? {
                                                            team_id: prev.team_id || teams[0]?.id || '',
                                                            team_ids: nextRole === 'team_lead'
                                                                ? (prev.team_ids.length ? prev.team_ids : prev.team_id ? [prev.team_id] : teams[0]?.id ? [teams[0].id] : [])
                                                                : prev.team_ids,
                                                            languages: prev.languages.length ? prev.languages : ['English', 'Hindi'],
                                                            daily_target: prev.daily_target > 0 ? prev.daily_target : 10,
                                                        }
                                                        : {}),
                                                    ...(nextRole === 'team_lead' && prev.role !== 'team_lead' && prev.role !== 'admin'
                                                        ? { team_ids: prev.team_ids.length ? prev.team_ids : prev.team_id ? [prev.team_id] : [] }
                                                        : {}),
                                                }));
                                            }, className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs", children: [_jsx("option", { value: "recruiter", children: "HR Recruiter" }), _jsx("option", { value: "team_lead", children: "Team Lead" }), _jsx("option", { value: "admin", children: "Admin" })] })] }), userForm.role === 'team_lead' ? (_jsxs("div", { className: "sm:col-span-2", children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Managed Client Teams" }), _jsxs("div", { className: "max-h-40 space-y-2 overflow-y-auto rounded-lg border border-slate-300 bg-white p-3", children: [teams.map((team) => (_jsxs("label", { className: "flex items-center gap-2 text-xs text-slate-700", children: [_jsx("input", { type: "checkbox", checked: userForm.team_ids.includes(team.id), onChange: (e) => {
                                                                const teamIds = e.target.checked
                                                                    ? [...userForm.team_ids, team.id]
                                                                    : userForm.team_ids.filter((id) => id !== team.id);
                                                                setUserForm({ ...userForm, team_ids: teamIds, team_id: teamIds[0] || '' });
                                                            } }), team.client_name ? `${team.client_name} — ${team.name}` : team.name] }, team.id))), teams.length === 0 && _jsx("p", { className: "text-[11px] text-slate-500", children: "Create a client team first." })] }), _jsx("p", { className: "mt-1 text-[10px] text-slate-500", children: "Select every client team this Team Lead manages. Recruiters stay assigned to one team at a time." })] })) : userForm.role !== 'admin' ? (_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Assigned Team" }), _jsxs("select", { value: userForm.team_id, onChange: (e) => setUserForm({ ...userForm, team_id: e.target.value }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs", children: [_jsx("option", { value: "", children: "\u2014 No Team / Global \u2014" }), teams.map((t) => (_jsx("option", { value: t.id, children: t.client_name ? `${t.client_name} — ${t.name}` : t.name }, t.id)))] })] })) : null] }), userForm.role !== 'admin' && (_jsxs(_Fragment, { children: [userForm.role === 'recruiter' && (_jsxs(_Fragment, { children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "City" }), _jsx("input", { value: userForm.city, onChange: (e) => setUserForm({ ...userForm, city: e.target.value }), placeholder: "e.g. Pune", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" }), _jsx("p", { className: "mt-1 text-[10px] text-slate-400", children: "Recruiters are matched to JDs by city (or exact region/state) and language." })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Region / State" }), _jsx("input", { value: userForm.region, onChange: (e) => setUserForm({ ...userForm, region: e.target.value }), placeholder: "e.g. Maharashtra, Delhi NCR, Karnataka", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" }), _jsx("p", { className: "mt-1 text-[10px] text-slate-400", children: "Auto-distribution prefers freelancers whose region matches the lead's region." })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Daily Lead Quota" }), _jsx("input", { type: "number", min: 0, value: userForm.daily_target, onChange: (e) => setUserForm({ ...userForm, daily_target: Number(e.target.value) }), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" })] })] })), _jsxs("div", { children: [_jsx("label", { className: "mb-1.5 block text-xs font-semibold text-slate-700", children: "Spoken Languages" }), _jsx("div", { className: "flex flex-wrap gap-1.5", children: COMMON_LANGUAGES.map((l) => (_jsx("button", { type: "button", onClick: () => toggleLang(l, userForm.languages, (langs) => setUserForm({ ...userForm, languages: langs })), className: `rounded-md px-2.5 py-1 text-[11px] font-semibold ${userForm.languages.includes(l) ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`, children: l }, l))) })] })] })), _jsxs("div", { className: "flex justify-end gap-2 pt-2", children: [_jsx("button", { type: "button", disabled: userSaving, onClick: () => setUserModalOpen(false), className: "rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700", children: "Cancel" }), _jsx("button", { type: "submit", disabled: userSaving, className: "rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60", children: userSaving ? 'Saving…' : editingUser ? 'Save Changes' : 'Create User' })] })] }) })), _jsx(LeadDetailDrawer, { leadId: selectedLeadId, userRole: "admin", jobs: jobs, onClose: () => setSelectedLeadId(null), onUpdated: loadAll })] }));
}
