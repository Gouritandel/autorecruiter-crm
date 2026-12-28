import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { X, MapPin, GraduationCap, Languages, Clock, MessageSquarePlus, Briefcase, History, ShieldAlert, Layers, AlertTriangle, Eye, EyeOff, } from 'lucide-react';
import { portalApi } from '../../services/dataProvider';
import { LEAD_STATUSES, SLOT_LABELS, CLASSIFICATION_LABELS } from '../../types/portal';
import { StatusBadge } from './StatusBadge';
import { formatRelativeTime } from '../../utils/statusStyles';
const RECRUITER_ACTIONS = [
    { key: 'not_interested', label: 'Not Interested', status: 'Not Interested' },
    { key: 'interview', label: 'Interview Scheduled', status: 'Interview Scheduled' },
    { key: 'not_reachable', label: 'Not Reachable', status: 'Not Reachable' },
    { key: 'follow_up', label: 'Follow-up', status: 'Follow-up' },
];
export function LeadDetailDrawer({ leadId, userRole, jobs, onClose, onUpdated, revealedPhone, revealedEmail, onRevealContact, onHideContact, contactBusy, focusSection, initialAction }) {
    const [details, setDetails] = useState(null);
    const [loading, setLoading] = useState(false);
    const [status, setStatus] = useState('New Lead');
    const [slot, setSlot] = useState('unclassified');
    const [slot2Reason, setSlot2Reason] = useState('');
    const [classification, setClassification] = useState('unclassified');
    const [rejectionReason, setRejectionReason] = useState('');
    const [doNotContact, setDoNotContact] = useState(false);
    const [consentGiven, setConsentGiven] = useState(true);
    const [occupation, setOccupation] = useState('');
    const [jobPreference, setJobPreference] = useState('');
    const [region, setRegion] = useState('');
    const [interviewAt, setInterviewAt] = useState('');
    const [interviewNote, setInterviewNote] = useState('');
    const [interviewStatus, setInterviewStatus] = useState('');
    const [remark, setRemark] = useState('');
    const [followUpAt, setFollowUpAt] = useState('');
    const [recruiterAction, setRecruiterAction] = useState('');
    const [jobOpeningId, setJobOpeningId] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const didFocusFollowUp = useRef(false);
    const scrollRef = useRef(null);
    useEffect(() => {
        if (!leadId)
            return;
        let active = true;
        setLoading(true);
        setError(null);
        portalApi
            .getLeadDetails(leadId)
            .then((res) => {
            if (!active)
                return;
            setDetails(res);
            setStatus(res.lead.status);
            setSlot(res.lead.slot || 'unclassified');
            setSlot2Reason(res.lead.slot2_reason || '');
            setClassification(res.lead.classification || 'unclassified');
            setRejectionReason(res.lead.rejection_reason || '');
            setDoNotContact(Boolean(res.lead.do_not_contact));
            setConsentGiven(Boolean(res.lead.consent_given));
            setOccupation(res.lead.occupation || '');
            setJobPreference(res.lead.job_preference || '');
            setRegion(res.lead.region || '');
            setInterviewAt(res.lead.interview_at ? res.lead.interview_at.slice(0, 16) : '');
            setInterviewNote(res.lead.interview_note || '');
            setInterviewStatus(res.lead.interview_status || '');
            setJobOpeningId(res.lead.job_opening_id || '');
            setRemark('');
            setRecruiterAction(initialAction ||
                (['Not Interested', 'Interview Scheduled', 'Not Reachable', 'Follow-up'].includes(res.lead.status)
                    ? { 'Not Interested': 'not_interested', 'Interview Scheduled': 'interview', 'Not Reachable': 'not_reachable', 'Follow-up': 'follow_up' }[res.lead.status]
                    : ''));
            setFollowUpAt(res.lead.next_follow_up_at ? String(res.lead.next_follow_up_at).slice(0, 16) : '');
        })
            .catch((err) => {
            if (active)
                setError(err.message);
        })
            .finally(() => {
            if (active)
                setLoading(false);
        });
        return () => {
            active = false;
        };
    }, [leadId, initialAction]);
    useEffect(() => {
        if (leadId) {
            window.scrollTo({ top: 0, behavior: 'instant' });
            scrollRef.current?.scrollTo({ top: 0 });
            requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: 0 }));
        }
    }, [leadId, loading]);
    useEffect(() => {
        if (!leadId) {
            didFocusFollowUp.current = false;
            return;
        }
        if (focusSection !== 'followup' || loading || !details || didFocusFollowUp.current)
            return;
        didFocusFollowUp.current = true;
        const el = document.getElementById('lead-follow-up-at');
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el?.focus({ preventScroll: true });
    }, [leadId, focusSection, loading, details]);
    const isRecruiter = userRole === 'recruiter';
    const isTeamLead = userRole === 'team_lead';
    const isAdmin = userRole === 'admin';
    // Default recruiter follow-ups to tomorrow at 10:00 when none is set
    useEffect(() => {
        if (!leadId || !isRecruiter || recruiterAction !== 'follow_up' || followUpAt)
            return;
        const d = new Date();
        d.setDate(d.getDate() + 1);
        d.setHours(10, 0, 0, 0);
        setFollowUpAt(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T10:00`);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [leadId, recruiterAction]);
    if (!leadId)
        return null;
    const matchedJobs = details
        ? jobs.filter((j) => j.status === 'open' &&
            j.required_languages.some((l) => l.toLowerCase() === details.lead.preferred_language.toLowerCase()))
        : [];
    const handleSaveUpdate = async (e) => {
        e.preventDefault();
        if (!details)
            return;
        if (slot === 'slot2_reason' && !slot2Reason.trim()) {
            setError('Every Slot 2 candidate must have a noted reason before saving.');
            return;
        }
        if ((classification === 'rejected' || status === 'Rejected') && !rejectionReason.trim()) {
            setError('A mandatory rejection reason is required before closing a candidate as Rejected.');
            return;
        }
        // Freelancer flow: exactly 4 outcome choices, each with its own required fields
        let nextStatus = status;
        let nextFollowUpAt = followUpAt ? new Date(followUpAt).toISOString() : null;
        let nextInterviewAt = interviewAt ? new Date(interviewAt).toISOString() : null;
        let nextInterviewStatus = interviewStatus;
        let nextInterviewNote = interviewNote;
        if (isRecruiter) {
            if (!recruiterAction) {
                setError('Choose an outcome first.');
                return;
            }
            if (!remark.trim()) {
                setError('Please add call remarks before saving.');
                return;
            }
            const action = RECRUITER_ACTIONS.find((a) => a.key === recruiterAction);
            if (!action)
                return;
            nextStatus = action.status;
            if (recruiterAction === 'interview') {
                if (!interviewAt) {
                    setError('Pick the interview date & time.');
                    return;
                }
                nextInterviewStatus = 'Scheduled';
            }
            else {
                nextInterviewAt = null;
                nextInterviewStatus = '';
                nextInterviewNote = '';
            }
            if (recruiterAction === 'follow_up') {
                if (!followUpAt) {
                    setError('Pick the follow-up date & time.');
                    return;
                }
            }
            else if (recruiterAction === 'not_reachable') {
                nextFollowUpAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
            }
            else {
                nextFollowUpAt = null;
            }
        }
        setSaving(true);
        setError(null);
        try {
            await portalApi.updateLeadStatus(details.lead.id, {
                status: nextStatus,
                slot,
                slot2Reason: slot === 'slot2_reason' ? slot2Reason.trim() : undefined,
                remark,
                callOutcome: `Status → ${nextStatus}${CLASSIFICATION_LABELS[classification] ? ` (${CLASSIFICATION_LABELS[classification]})` : ''}`,
                followUpAt: isRecruiter ? (nextFollowUpAt ?? '') : nextFollowUpAt,
                jobOpeningId: jobOpeningId || null,
                classification,
                rejectionReason: rejectionReason.trim(),
                doNotContact,
                consentGiven,
                occupation,
                jobPreference,
                region,
                interviewAt: nextInterviewAt,
                interviewNote: nextInterviewNote,
                interviewStatus: nextInterviewStatus,
            });
            const refreshed = await portalApi.getLeadDetails(details.lead.id);
            setDetails(refreshed);
            setRemark('');
            setFollowUpAt('');
            onUpdated();
            if (isRecruiter)
                onClose();
        }
        catch (err) {
            setError(err.message);
        }
        finally {
            setSaving(false);
        }
    };
    const carryoverInfo = (() => {
        if (!details?.lead.carryover_expires_at)
            return null;
        const msLeft = new Date(details.lead.carryover_expires_at).getTime() - Date.now();
        if (msLeft <= 0)
            return '2-Day Carryover Expired';
        const hrs = Math.ceil(msLeft / (1000 * 60 * 60));
        return `${hrs}h left in 2-day window`;
    })();
    return (_jsx("div", { className: "fixed inset-0 z-50 flex justify-end bg-[#17283d]/50 backdrop-blur-xs animate-fade-in", onClick: onClose, children: _jsxs("div", { className: "flex h-full w-full max-w-2xl flex-col overflow-hidden rounded-l-2xl bg-white shadow-2xl", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "flex items-center justify-between border-b border-slate-200 bg-[#26374b] px-6 py-4 text-white", children: [_jsxs("div", { children: [_jsxs("p", { className: "text-[11px] font-semibold tracking-wider text-blue-300 uppercase", children: ["Candidate Workspace ", details?.lead.client_name ? `• ${details.lead.client_name}` : ''] }), _jsx("h3", { className: "font-display text-lg font-bold", children: details ? details.lead.full_name : 'Loading Candidate...' })] }), _jsx("button", { onClick: onClose, className: "rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white", children: _jsx(X, { className: "h-5 w-5" }) })] }), _jsxs("div", { ref: scrollRef, className: "flex-1 overflow-y-auto p-6", children: [loading && _jsx("div", { className: "py-12 text-center text-sm text-slate-500", children: "Loading candidate records..." }), error && (_jsxs("div", { className: "mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700", children: [_jsx(AlertTriangle, { className: "h-4 w-4 shrink-0" }), _jsx("span", { children: error })] })), details && (_jsxs("div", { className: isRecruiter ? 'flex flex-col gap-5' : 'space-y-6', children: [isRecruiter && (_jsxs("div", { className: "order-1 flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800", children: [_jsx(ShieldAlert, { className: "h-4 w-4 shrink-0" }), _jsx("span", { children: "Protected PII mode: bulk copying and exporting are disabled. Reveal a contact to call manually." })] })), _jsxs("div", { className: `order-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 ${isRecruiter ? 'no-bulk-copy' : ''}`, onCopy: isRecruiter ? (e) => e.preventDefault() : undefined, children: [_jsx("div", { className: "flex flex-wrap items-start justify-between gap-3", children: _jsxs("div", { children: [_jsxs("div", { className: "flex flex-wrap items-center gap-2", children: [_jsx("h4", { className: "font-display text-base font-bold text-[#26374b]", children: details.lead.full_name }), _jsx(StatusBadge, { status: isRecruiter && details.lead.lead_kind === 'shared_pool' ? details.lead.original_recruiter_status || details.lead.status : details.lead.status })] }), _jsxs("p", { className: "mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500", children: [isRecruiter ? (_jsxs("span", { className: "inline-flex items-center gap-1.5", children: [_jsx("span", { className: `font-mono font-semibold ${revealedPhone ? 'text-[#26374b]' : 'tracking-widest text-slate-400'}`, children: revealedPhone || '✕✕✕✕' }), revealedPhone ? (_jsx("button", { type: "button", onClick: onHideContact, title: "Hide contact details", className: "rounded-md p-1 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700", children: _jsx(EyeOff, { className: "h-3.5 w-3.5" }) })) : (_jsx("button", { type: "button", onClick: onRevealContact, disabled: contactBusy, title: "Reveal contact details (logged)", className: "rounded-md p-1 text-blue-500 transition hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50", children: _jsx(Eye, { className: "h-3.5 w-3.5" }) }))] })) : (details.lead.phone), ' ', "\u2022 Source: ", details.lead.source_batch, details.lead.circulation_count > 0 && ` • Circulated ${details.lead.circulation_count}x`] }), details.lead.email && (_jsx("p", { className: "mt-0.5 flex items-center gap-1.5 text-xs text-slate-500", children: isRecruiter ? (_jsx("span", { className: `font-mono ${revealedEmail ? 'font-semibold text-[#26374b]' : 'tracking-widest text-slate-400'}`, children: revealedEmail || '✕✕✕✕' })) : (details.lead.email) })), (details.lead.external_candidate_id || details.lead.job_code || details.lead.ai_call_details?.application_id) && (_jsxs("p", { className: "mt-1 text-[11px] font-medium text-slate-500", children: [details.lead.external_candidate_id && _jsxs(_Fragment, { children: ["Candidate ID: ", _jsx("span", { className: "font-mono text-[#26374b]", children: details.lead.external_candidate_id })] }), details.lead.external_candidate_id && details.lead.job_code && ' • ', details.lead.job_code && _jsxs(_Fragment, { children: ["Job ID: ", _jsx("span", { className: "font-mono text-[#26374b]", children: details.lead.job_code })] }), details.lead.ai_call_details?.application_id && _jsxs(_Fragment, { children: [" \u2022 Application ID: ", _jsx("span", { className: "font-mono text-[#26374b]", children: details.lead.ai_call_details.application_id })] })] }))] }) }), _jsxs("div", { className: "mt-3 flex flex-wrap gap-2 text-[11px]", children: [!isTeamLead && (_jsxs("span", { className: SLOT_LABELS[details.lead.slot] ? "inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-semibold text-[#26374b] ring-1 ring-slate-200" : "hidden", children: [_jsx(Layers, { className: "h-3 w-3 text-blue-600" }), SLOT_LABELS[details.lead.slot]] })), !isTeamLead && details.lead.lead_kind !== 'shared_pool' && (_jsx("span", { className: `inline-flex items-center rounded-md px-2 py-0.5 font-semibold ring-1 ${details.lead.classification === 'interested'
                                                        ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                                        : details.lead.classification === 'pending'
                                                            ? 'bg-amber-50 text-amber-800 ring-amber-200'
                                                            : details.lead.classification === 'rejected'
                                                                ? 'bg-rose-50 text-rose-700 ring-rose-200'
                                                                : CLASSIFICATION_LABELS[details.lead.classification] ? 'bg-slate-100 text-slate-600 ring-slate-200' : 'hidden'}`, children: CLASSIFICATION_LABELS[details.lead.classification] })), details.lead.do_not_contact && (_jsx("span", { className: "inline-flex items-center rounded-md bg-rose-50 px-2 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-200", children: "Do Not Contact" })), !details.lead.consent_given && (_jsx("span", { className: "inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200", children: "Consent Missing" })), carryoverInfo && (_jsxs("span", { className: "inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200", children: [_jsx(Clock, { className: "h-3 w-3" }), carryoverInfo] }))] }), _jsxs("div", { className: "mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4", children: [_jsxs("div", { className: "flex items-center gap-1.5 text-slate-600", children: [_jsx(GraduationCap, { className: "h-3.5 w-3.5 text-slate-400" }), _jsx("span", { children: details.lead.education || 'Not specified' })] }), details.lead.experience && (_jsxs("div", { className: "flex items-center gap-1.5 text-slate-600", children: [_jsx(Briefcase, { className: "h-3.5 w-3.5 text-slate-400" }), _jsx("span", { children: details.lead.experience })] })), details.lead.occupation && (_jsxs("div", { className: "flex items-center gap-1.5 text-slate-600", children: [_jsx(Briefcase, { className: "h-3.5 w-3.5 text-slate-400" }), _jsxs("span", { children: ["Current role: ", details.lead.occupation] })] })), _jsxs("div", { className: "flex items-center gap-1.5 text-slate-600", children: [_jsx(MapPin, { className: "h-3.5 w-3.5 text-slate-400" }), _jsx("span", { children: details.lead.city || 'Pan India' })] }), (details.lead.area || details.lead.region) && (_jsxs("div", { className: "flex items-center gap-1.5 text-slate-600", children: [_jsx(MapPin, { className: "h-3.5 w-3.5 text-slate-400" }), _jsxs("span", { children: ["Area: ", details.lead.area || details.lead.region] })] })), _jsxs("div", { className: "flex items-center gap-1.5 text-slate-600", children: [_jsx(Languages, { className: "h-3.5 w-3.5 text-slate-400" }), _jsx("span", { className: "font-semibold text-[#26374b]", children: details.lead.preferred_language || 'Not specified' })] })] }), details.lead.ai_call_details && (details.lead.ai_call_details.application_id ||
                                            details.lead.ai_call_details.stage ||
                                            details.lead.ai_call_details.status ||
                                            details.lead.ai_call_details.last_updated ||
                                            details.lead.ai_call_details.system_notes ||
                                            Object.values(details.lead.ai_call_details.answers || {}).some(Boolean)) && (_jsxs("div", { className: "mt-3 rounded-lg border border-violet-100 bg-violet-50/50 p-3", children: [_jsx("h5", { className: "text-[11px] font-bold uppercase tracking-wide text-violet-800", children: "AI Call Details" }), _jsxs("div", { className: "mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600", children: [details.lead.ai_call_details.stage && _jsxs("span", { children: ["Stage: ", details.lead.ai_call_details.stage] }), details.lead.ai_call_details.status && _jsxs("span", { children: ["Status: ", details.lead.ai_call_details.status] }), details.lead.ai_call_details.last_updated && _jsxs("span", { children: ["Last updated: ", details.lead.ai_call_details.last_updated] })] }), details.lead.ai_call_details.system_notes && (_jsxs("p", { className: "mt-2 whitespace-pre-wrap text-xs text-slate-700", children: [_jsx("span", { className: "font-semibold text-violet-800", children: "AI Call Summary: " }), details.lead.ai_call_details.system_notes] })), Object.entries(details.lead.ai_call_details.answers || {}).some(([, answer]) => answer.trim()) && (_jsx("dl", { className: "mt-2 grid gap-2 text-xs", children: Object.entries(details.lead.ai_call_details.answers || {})
                                                        .filter(([, answer]) => answer.trim())
                                                        .map(([question, answer]) => (_jsxs("div", { className: "rounded-md bg-white p-2 ring-1 ring-violet-100", children: [_jsx("dt", { className: "font-semibold text-violet-800", children: question }), _jsx("dd", { className: "mt-0.5 whitespace-pre-wrap text-slate-700", children: answer })] }, question))) }))] })), isRecruiter && (details.lead.client_name || details.lead.job_title || details.lead.job_description) && (_jsxs("details", { className: "mt-3 rounded-lg border border-blue-100 bg-blue-50/50 p-3", children: [_jsxs("summary", { className: "cursor-pointer text-[11px] font-bold uppercase tracking-wide text-blue-700", children: ["Job Description", details.lead.job_title ? ` — ${details.lead.job_title}` : '', details.lead.client_name ? ` • ${details.lead.client_name}` : ''] }), _jsxs("div", { className: "mt-2", children: [_jsxs("div", { className: "flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-600", children: [details.lead.job_department && _jsx("span", { children: details.lead.job_department }), details.lead.job_city && _jsxs("span", { children: ["\u2022 ", details.lead.job_city] }), details.lead.job_salary_range && _jsxs("span", { children: ["\u2022 ", details.lead.job_salary_range] })] }), (details.lead.job_min_education || details.lead.job_required_languages?.length || details.lead.job_positions_open !== undefined) && (_jsxs("div", { className: "mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500", children: [details.lead.job_min_education && _jsxs("span", { children: ["Education: ", details.lead.job_min_education] }), details.lead.job_required_languages && details.lead.job_required_languages.length > 0 && (_jsxs("span", { children: ["Languages: ", details.lead.job_required_languages.join(', ')] })), details.lead.job_positions_open !== undefined && _jsxs("span", { children: ["Openings: ", details.lead.job_positions_open] })] })), details.lead.job_description ? (_jsx("div", { className: "mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-white p-2.5 text-[11px] leading-relaxed text-slate-600 ring-1 ring-slate-100", children: details.lead.job_description })) : (_jsx("p", { className: "mt-1.5 rounded-md bg-white p-2.5 text-[11px] text-slate-400 ring-1 ring-slate-100", children: "No JD posted for this role yet \u2014 confirm details with your Team Lead before explaining to the candidate." }))] })] })), !isRecruiter && details.lead.resume_file && (_jsxs("button", { type: "button", onClick: () => portalApi.downloadLeadResume(details.lead.id).catch((err) => setError(err.message)), className: "mt-3 inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100", children: [_jsx(Briefcase, { className: "h-3.5 w-3.5" }), "Download Resume", details.lead.resume_name ? ` (${details.lead.resume_name})` : ''] }))] }), !isRecruiter && !isTeamLead && (_jsxs("div", { children: [_jsxs("h5", { className: "mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase", children: [_jsx(Briefcase, { className: "h-3.5 w-3.5" }), "Language-Matched Job Openings (", matchedJobs.length, ")"] }), _jsxs("div", { className: "grid gap-2", children: [matchedJobs.slice(0, 3).map((j) => (_jsxs("div", { onClick: () => setJobOpeningId(j.id), className: `cursor-pointer rounded-lg border p-3 text-xs transition ${jobOpeningId === j.id
                                                        ? 'border-blue-600 bg-blue-50/70'
                                                        : 'border-slate-200 bg-white hover:border-slate-300'}`, children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsx("span", { className: "font-semibold text-[#26374b]", children: j.title }), _jsx("span", { className: "font-medium text-emerald-700", children: j.salary_range })] }), _jsxs("p", { className: "mt-0.5 text-slate-500", children: [j.client_name, " \u2022 ", j.city, " \u2022 ", j.positions_total - j.positions_filled, " open slots"] }), j.description && _jsx("p", { className: "mt-1 line-clamp-2 text-[10px] text-slate-500", children: j.description })] }, j.id))), matchedJobs.length === 0 && (_jsxs("p", { className: "text-xs text-slate-500", children: ["No active openings matching ", details.lead.preferred_language, "."] }))] })] })), isTeamLead ? (_jsxs("div", { className: "space-y-4", children: [_jsxs("div", { className: "rounded-xl border border-slate-200 bg-white p-4", children: [_jsxs("h5", { className: "mb-3 flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#26374b] uppercase", children: [_jsx(Briefcase, { className: "h-3.5 w-3.5 text-blue-600" }), "Lead Summary"] }), _jsxs("dl", { className: "grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs sm:grid-cols-3", children: [_jsxs("div", { children: [_jsx("dt", { className: "text-slate-400", children: "Handled by" }), _jsx("dd", { className: "font-semibold text-[#26374b]", children: details.lead.assigned_to_name || (Number(details.lead.is_shared_pool) ? 'Slot 2 (unclaimed)' : 'Unassigned') })] }), _jsxs("div", { children: [_jsx("dt", { className: "text-slate-400", children: "Client / Role" }), _jsxs("dd", { className: "font-semibold text-[#26374b]", children: [details.lead.client_name || '—', details.lead.job_title ? ` • ${details.lead.job_title}` : ''] })] }), _jsxs("div", { children: [_jsx("dt", { className: "text-slate-400", children: "Next Follow-up" }), _jsx("dd", { className: "font-semibold text-[#26374b]", children: details.lead.next_follow_up_at ? new Date(details.lead.next_follow_up_at).toLocaleString() : 'Not scheduled' })] }), _jsxs("div", { children: [_jsx("dt", { className: "text-slate-400", children: "Interview" }), _jsx("dd", { className: "font-semibold text-[#26374b]", children: details.lead.interview_at
                                                                        ? `${details.lead.interview_status || 'Scheduled'} • ${new Date(details.lead.interview_at).toLocaleString()}`
                                                                        : 'Not scheduled' })] }), _jsxs("div", { children: [_jsx("dt", { className: "text-slate-400", children: "Joined Company" }), _jsx("dd", { className: "font-semibold text-[#26374b]", children: details.lead.joined_company_at ? new Date(details.lead.joined_company_at).toLocaleDateString() : '—' })] }), _jsxs("div", { children: [_jsx("dt", { className: "text-slate-400", children: "Last Contacted" }), _jsx("dd", { className: "font-semibold text-[#26374b]", children: details.lead.last_contacted_at ? formatRelativeTime(details.lead.last_contacted_at) : 'Never' })] })] }), details.lead.rejection_reason && (_jsxs("div", { className: "mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs", children: [_jsx("span", { className: "font-bold text-rose-800", children: "Rejection Reason: " }), _jsx("span", { className: "text-rose-700", children: details.lead.rejection_reason })] })), details.lead.slot2_reason && (_jsxs("div", { className: "mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs", children: [_jsx("span", { className: "font-bold text-amber-800", children: "Not-Selected Reason: " }), _jsx("span", { className: "text-amber-700", children: details.lead.slot2_reason })] })), details.lead.interview_note && (_jsxs("div", { className: "mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs", children: [_jsx("span", { className: "font-bold text-blue-800", children: "Interview Note: " }), _jsx("span", { className: "text-blue-700", children: details.lead.interview_note })] }))] }), details.remarks.length > 0 && (_jsxs("div", { children: [_jsxs("h5", { className: "mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase", children: [_jsx(MessageSquarePlus, { className: "h-3.5 w-3.5" }), "Call Remarks & Notes (", details.remarks.length, ")"] }), _jsx("div", { className: "space-y-2", children: details.remarks.map((r) => (_jsxs("div", { className: "rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-1", children: [_jsx("span", { className: "font-semibold text-[#26374b]", children: r.call_outcome }), _jsx("span", { className: "text-[11px] text-slate-400", children: formatRelativeTime(r.created_at) })] }), r.remark && _jsx("p", { className: "mt-1 whitespace-pre-line text-slate-600", children: r.remark }), _jsxs("p", { className: "mt-1 text-[11px] text-slate-400", children: ["Logged by ", r.author_name] })] }, r.id))) })] })), details.followUps.length > 0 && (_jsxs("div", { children: [_jsxs("h5", { className: "mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase", children: [_jsx(Clock, { className: "h-3.5 w-3.5" }), "Follow-up Schedule (", details.followUps.length, ")"] }), _jsx("div", { className: "space-y-2", children: details.followUps.map((f) => (_jsxs("div", { className: "flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs", children: [_jsxs("div", { children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: new Date(f.scheduled_at).toLocaleString() }), _jsxs("p", { className: "text-slate-500", children: [f.note, f.recruiter_name ? ` • ${f.recruiter_name}` : ''] })] }), _jsx("span", { className: `rounded-md px-2 py-0.5 text-[10px] font-bold ${f.is_completed ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`, children: f.is_completed ? 'Done' : 'Pending' })] }, f.id))) })] }))] })) : isRecruiter && !details.lead.assigned_to && Number(details.lead.is_shared_pool) === 1 ? (_jsx("div", { className: "order-3 rounded-xl border border-violet-200 bg-violet-50 p-4 text-xs text-violet-800", children: "This lead is still in Slot 2. Claim it exclusively from the Slot 2 tab before updating status or scheduling follow-ups." })) : (_jsxs("form", { onSubmit: handleSaveUpdate, className: "order-3 space-y-3 rounded-xl border border-slate-200 bg-white p-4", children: [_jsxs("h5", { className: "flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#26374b] uppercase", children: [_jsx(MessageSquarePlus, { className: "h-3.5 w-3.5 text-blue-600" }), isRecruiter ? 'Update Status & Follow-up' : 'Classify Slot, Log Call & Update Status'] }), !isRecruiter && (_jsxs("div", { children: [_jsx("label", { className: "mb-1.5 block text-xs font-semibold text-slate-700", children: "Candidate Data Slot" }), _jsxs("div", { className: `grid grid-cols-1 gap-2 ${isRecruiter ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`, children: [_jsxs("button", { type: "button", onClick: () => {
                                                                setSlot('slot1_yes');
                                                                if (status === 'New Lead' || status === 'Not Interested')
                                                                    setStatus('Interested');
                                                            }, className: `rounded-lg border p-2 text-left text-[11px] font-semibold transition ${slot === 'slot1_yes'
                                                                ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                                                                : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`, children: [_jsx("p", { children: "Slot 1: Said Yes" }), _jsx("p", { className: "font-normal text-slate-500", children: "\u20B9500 on company join" })] }), _jsxs("button", { type: "button", onClick: () => {
                                                                setSlot('slot2_reason');
                                                                if (status === 'New Lead' || status === 'Interested')
                                                                    setStatus('Not Interested');
                                                            }, className: `rounded-lg border p-2 text-left text-[11px] font-semibold transition ${slot === 'slot2_reason'
                                                                ? 'border-amber-600 bg-amber-50 text-amber-900'
                                                                : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`, children: [_jsx("p", { children: "Slot 2: Reason Noted" }), _jsx("p", { className: "font-normal text-slate-500", children: "Circulates to other TLs" })] }), !isRecruiter && (_jsxs("button", { type: "button", onClick: () => setSlot('slot3_referral'), className: `rounded-lg border p-2 text-left text-[11px] font-semibold transition ${slot === 'slot3_referral'
                                                                ? 'border-blue-600 bg-blue-50 text-blue-900'
                                                                : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`, children: [_jsx("p", { children: "Slot 3: Referral" }), _jsx("p", { className: "font-normal text-slate-500", children: "\u20B91,000 on company join" })] }))] })] })), !isRecruiter && (_jsxs("div", { children: [_jsx("label", { className: "mb-1.5 block text-xs font-semibold text-slate-700", children: "Candidate Classification" }), _jsx("div", { className: "grid grid-cols-2 gap-2 sm:grid-cols-3", children: ['interested', 'pending', 'rejected'].map((c) => (_jsx("button", { type: "button", onClick: () => {
                                                            setClassification(c);
                                                            if (c === 'interested' && (status === 'New Lead' || status === 'Not Interested'))
                                                                setStatus('Interested');
                                                            if (c === 'rejected')
                                                                setStatus('Rejected');
                                                            if (c === 'pending' && status === 'Rejected')
                                                                setStatus('Contacted');
                                                        }, className: `rounded-lg border px-2 py-2 text-[11px] font-semibold transition ${classification === c
                                                            ? c === 'interested'
                                                                ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                                                                : c === 'pending'
                                                                    ? 'border-amber-600 bg-amber-50 text-amber-900'
                                                                    : c === 'rejected'
                                                                        ? 'border-rose-600 bg-rose-50 text-rose-900'
                                                                        : 'border-blue-600 bg-blue-50 text-blue-900'
                                                            : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`, children: CLASSIFICATION_LABELS[c] }, c))) })] })), (classification === 'rejected' || status === 'Rejected') && (_jsxs("div", { className: "rounded-lg border border-rose-300 bg-rose-50/60 p-3", children: [_jsx("label", { className: "mb-1 block text-xs font-bold text-rose-900", children: "Mandatory Rejection Reason *" }), _jsx("input", { type: "text", required: true, placeholder: "e.g. Not interested, salary mismatch, ineligible, do-not-contact request...", value: rejectionReason, onChange: (e) => setRejectionReason(e.target.value), className: "w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs focus:border-rose-600 focus:outline-none" })] })), slot === 'slot2_reason' && (_jsxs("div", { className: "rounded-lg border border-amber-300 bg-amber-50/60 p-3", children: [_jsx("label", { className: "mb-1 block text-xs font-bold text-amber-900", children: "Mandatory Slot 2 Reason (Required for cross-client circulation) *" }), _jsx("input", { type: "text", required: true, placeholder: "e.g. Wants higher fixed pay, prefers back-office over field sales, location issue...", value: slot2Reason, onChange: (e) => setSlot2Reason(e.target.value), className: "w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs focus:border-amber-600 focus:outline-none" })] })), isRecruiter ? (_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Update Outcome *" }), _jsxs("select", { value: recruiterAction, onChange: (e) => setRecruiterAction(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium focus:border-blue-600 focus:outline-none", children: [_jsx("option", { value: "", children: "\u2014 Select outcome \u2014" }), RECRUITER_ACTIONS.map((a) => (_jsx("option", { value: a.key, children: a.label }, a.key)))] }), recruiterAction === 'interview' && (_jsxs("div", { className: "mt-3", children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Interview Date & Time *" }), _jsx("input", { type: "datetime-local", value: interviewAt, onChange: (e) => setInterviewAt(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" })] })), recruiterAction === 'follow_up' && (_jsxs("div", { id: "lead-follow-up-at", className: "mt-3", children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Follow-up *" }), _jsx("div", { className: "flex flex-wrap gap-2", children: [1, 2, 3].map((days) => {
                                                                const d = new Date();
                                                                d.setDate(d.getDate() + days);
                                                                d.setHours(10, 0, 0, 0);
                                                                const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T10:00`;
                                                                const label = days === 1 ? 'Tomorrow' : `In ${days} days`;
                                                                return (_jsx("button", { type: "button", onClick: () => setFollowUpAt(val), className: `rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${followUpAt === val
                                                                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                                                                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`, children: label }, days));
                                                            }) }), followUpAt && (_jsxs("p", { className: "mt-1.5 text-[11px] font-medium text-emerald-700", children: ["Scheduled: ", new Date(followUpAt).toLocaleString()] }))] })), recruiterAction === 'not_reachable' && (_jsx("p", { className: "mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800", children: "The candidate will be retried automatically in 2 days." }))] })) : (_jsxs("div", { className: "grid grid-cols-1 gap-3 sm:grid-cols-2", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Pipeline Status" }), _jsx("select", { value: status, onChange: (e) => setStatus(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium focus:border-blue-600 focus:outline-none", children: LEAD_STATUSES.map((s) => (_jsx("option", { value: s, children: s }, s))) })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Schedule Follow-up" }), _jsx("input", { id: "lead-follow-up-at", type: "datetime-local", value: followUpAt, onChange: (e) => setFollowUpAt(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" })] })] })), !isRecruiter && (_jsxs("div", { className: "grid grid-cols-1 gap-3 sm:grid-cols-2", children: [_jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Client Job Opening" }), _jsxs("select", { value: jobOpeningId, onChange: (e) => setJobOpeningId(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none", children: [_jsx("option", { value: "", children: "\u2014 Select Opening \u2014" }), jobs.map((j) => (_jsxs("option", { value: j.id, children: [j.title, " (", j.client_name, ")"] }, j.id)))] })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Occupation" }), _jsx("input", { value: occupation, onChange: (e) => setOccupation(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Job Preference" }), _jsx("input", { value: jobPreference, onChange: (e) => setJobPreference(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Region" }), _jsx("input", { value: region, onChange: (e) => setRegion(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Schedule Interview" }), _jsx("input", { type: "datetime-local", value: interviewAt, onChange: (e) => setInterviewAt(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsxs("div", { children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Interview Status" }), _jsxs("select", { value: interviewStatus, onChange: (e) => setInterviewStatus(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none", children: [_jsx("option", { value: "", children: "\u2014 None \u2014" }), _jsx("option", { value: "Scheduled", children: "Scheduled" }), _jsx("option", { value: "Completed", children: "Completed" }), _jsx("option", { value: "Cancelled", children: "Cancelled" }), _jsx("option", { value: "No Show", children: "No Show" })] })] }), _jsxs("div", { className: "sm:col-span-2", children: [_jsx("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: "Interview Note" }), _jsx("input", { value: interviewNote, onChange: (e) => setInterviewNote(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsx("div", { className: "rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900 sm:col-span-2", children: "Incentive retention is configured by Admin (default 60 days). Regular \u20B9500, shared pool \u20B9700, self-referral \u20B91,000, cross-team referral split 30/70." })] })), !isRecruiter && (_jsxs("div", { className: "flex flex-wrap gap-4 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2", children: [_jsxs("label", { className: "flex items-center gap-2 text-xs font-semibold text-slate-700", children: [_jsx("input", { type: "checkbox", checked: consentGiven, onChange: (e) => setConsentGiven(e.target.checked) }), " Consent to contact"] }), _jsxs("label", { className: "flex items-center gap-2 text-xs font-semibold text-rose-700", children: [_jsx("input", { type: "checkbox", checked: doNotContact, onChange: (e) => setDoNotContact(e.target.checked) }), " Do Not Contact"] })] })), _jsxs("div", { children: [_jsxs("label", { className: "mb-1 block text-xs font-semibold text-slate-700", children: ["Call Remarks", isRecruiter ? ' *' : ''] }), _jsx("textarea", { rows: isRecruiter ? 4 : 2, placeholder: isRecruiter ? 'What happened on the call? (required — outcome, salary expectation, next step)...' : 'Capture screening notes, salary expectation, notice period...', value: remark, onChange: (e) => setRemark(e.target.value), className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" })] }), _jsx("div", { className: "flex justify-end", children: _jsx("button", { type: "submit", disabled: saving, className: "rounded-lg bg-[#26374b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3d5d85] disabled:opacity-60", children: saving ? 'Saving...' : isRecruiter ? 'Save Update' : 'Save Slot, Status & Remark' }) })] })), isAdmin && (_jsxs("div", { className: "space-y-4", children: [details.remarks.length > 0 && (_jsxs("div", { children: [_jsxs("h5", { className: "mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase", children: [_jsx(MessageSquarePlus, { className: "h-3.5 w-3.5" }), "Call Remarks & Notes (", details.remarks.length, ")"] }), _jsx("div", { className: "space-y-2", children: details.remarks.map((r) => (_jsxs("div", { className: "rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-1", children: [_jsx("span", { className: "font-semibold text-[#26374b]", children: r.call_outcome }), _jsx("span", { className: "text-[11px] text-slate-400", children: formatRelativeTime(r.created_at) })] }), r.remark && _jsx("p", { className: "mt-1 whitespace-pre-line text-slate-600", children: r.remark }), _jsxs("p", { className: "mt-1 text-[11px] text-slate-400", children: ["Logged by ", r.author_name] })] }, r.id))) })] })), details.followUps.length > 0 && (_jsxs("div", { children: [_jsxs("h5", { className: "mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase", children: [_jsx(Clock, { className: "h-3.5 w-3.5" }), "Follow-up Schedule (", details.followUps.length, ")"] }), _jsx("div", { className: "space-y-2", children: details.followUps.map((f) => (_jsxs("div", { className: "flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs", children: [_jsxs("div", { children: [_jsx("p", { className: "font-semibold text-[#26374b]", children: new Date(f.scheduled_at).toLocaleString() }), _jsxs("p", { className: "text-slate-500", children: [f.note, f.recruiter_name ? ` • ${f.recruiter_name}` : ''] })] }), _jsx("span", { className: `rounded-md px-2 py-0.5 text-[10px] font-bold ${f.is_completed ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`, children: f.is_completed ? 'Done' : 'Pending' })] }, f.id))) })] }))] })), _jsxs("div", { className: isRecruiter ? 'order-4' : '', children: [_jsxs("h5", { className: "mb-2.5 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase", children: [_jsx(History, { className: "h-3.5 w-3.5" }), "Audit & Status Change Trail (", details.history.length, ")"] }), _jsx("div", { className: "space-y-2.5", children: details.history.map((h) => (_jsxs("div", { className: "flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs", children: [_jsx(Clock, { className: "mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" }), _jsxs("div", { className: "flex-1", children: [_jsxs("div", { className: "flex flex-wrap items-center justify-between gap-1", children: [_jsx("span", { className: "font-semibold text-[#26374b]", children: h.old_status ? `${h.old_status} → ${h.new_status}` : h.new_status }), _jsx("span", { className: "text-[11px] text-slate-400", children: formatRelativeTime(h.changed_at) })] }), h.remark && _jsx("p", { className: "mt-1 text-slate-600", children: h.remark }), _jsxs("p", { className: "mt-1 text-[11px] text-slate-400", children: ["Updated by ", h.changed_by_name] })] })] }, h.id))) })] })] }))] })] }) }));
}
