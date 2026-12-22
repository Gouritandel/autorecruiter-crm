import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  MapPin,
  GraduationCap,
  Languages,
  Clock,
  MessageSquarePlus,
  Briefcase,
  History,
  ShieldAlert,
  Layers,
  AlertTriangle,
  Eye,
  EyeOff,
} from 'lucide-react';
import { portalApi, type LeadDetailsResponse } from '../../services/dataProvider';
import { LEAD_STATUSES, SLOT_LABELS, CLASSIFICATION_LABELS, type JobOpening, type LeadClassification, type LeadSlot, type LeadStatus, type UserRole } from '../../types/portal';
import { StatusBadge } from './StatusBadge';
import { formatRelativeTime } from '../../utils/statusStyles';

interface LeadDetailDrawerProps {
  leadId: string | null;
  userRole: UserRole;
  jobs: JobOpening[];
  onClose: () => void;
  onUpdated: () => void;
  revealedPhone?: string | null;
  revealedEmail?: string | null;
  onRevealContact?: () => void;
  onHideContact?: () => void;
  contactBusy?: boolean;
  focusSection?: 'followup' | null;
  initialAction?: RecruiterAction;
}

export type RecruiterAction = 'not_interested' | 'interview' | 'not_reachable' | 'follow_up' | '';

const RECRUITER_ACTIONS: Array<{ key: Exclude<RecruiterAction, ''>; label: string; status: LeadStatus }> = [
  { key: 'not_interested', label: 'Not Interested', status: 'Not Interested' },
  { key: 'interview', label: 'Interview Scheduled', status: 'Interview Scheduled' },
  { key: 'not_reachable', label: 'Not Reachable', status: 'Not Reachable' },
  { key: 'follow_up', label: 'Follow-up', status: 'Follow-up' },
];

export function LeadDetailDrawer({ leadId, userRole, jobs, onClose, onUpdated, revealedPhone, revealedEmail, onRevealContact, onHideContact, contactBusy, focusSection, initialAction }: LeadDetailDrawerProps) {
  const [details, setDetails] = useState<LeadDetailsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<LeadStatus>('New Lead');
  const [slot, setSlot] = useState<LeadSlot>('unclassified');
  const [slot2Reason, setSlot2Reason] = useState('');
  const [classification, setClassification] = useState<LeadClassification>('unclassified');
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
  const [recruiterAction, setRecruiterAction] = useState<RecruiterAction>('');
  const [jobOpeningId, setJobOpeningId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const didFocusFollowUp = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!leadId) return;
    let active = true;
    setLoading(true);
    setError(null);
    portalApi
      .getLeadDetails(leadId)
      .then((res) => {
        if (!active) return;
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
        setRecruiterAction(
          initialAction ||
          ((['Not Interested', 'Interview Scheduled', 'Not Reachable', 'Follow-up'] as LeadStatus[]).includes(res.lead.status)
            ? ({ 'Not Interested': 'not_interested', 'Interview Scheduled': 'interview', 'Not Reachable': 'not_reachable', 'Follow-up': 'follow_up' } as const)[res.lead.status as 'Not Interested' | 'Interview Scheduled' | 'Not Reachable' | 'Follow-up']
            : '')
        );
        setFollowUpAt(res.lead.next_follow_up_at ? String(res.lead.next_follow_up_at).slice(0, 16) : '');
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [leadId, initialAction]);

  useEffect(() => {
    if (leadId) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      scrollRef.current?.scrollTo({ top: 0 });
      requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: 0 }));
    }
  }, [leadId, loading]);

  useEffect(() => {
    if (!leadId) {
      didFocusFollowUp.current = false;
      return;
    }
    if (focusSection !== 'followup' || loading || !details || didFocusFollowUp.current) return;
    didFocusFollowUp.current = true;
    const el = document.getElementById('lead-follow-up-at');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (el as HTMLInputElement | null)?.focus({ preventScroll: true });
  }, [leadId, focusSection, loading, details]);

  const isRecruiter = userRole === 'recruiter';
  const isTeamLead = userRole === 'team_lead';
  const isAdmin = userRole === 'admin';

  // Default recruiter follow-ups to tomorrow at 10:00 when none is set
  useEffect(() => {
    if (!leadId || !isRecruiter || recruiterAction !== 'follow_up' || followUpAt) return;
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    setFollowUpAt(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T10:00`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadId, recruiterAction]);

  if (!leadId) return null;

  const matchedJobs = details
    ? jobs.filter(
        (j) =>
          j.status === 'open' &&
          j.required_languages.some((l) => l.toLowerCase() === details.lead.preferred_language.toLowerCase())
      )
    : [];

  const handleSaveUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details) return;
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
    let nextFollowUpAt: string | null = followUpAt ? new Date(followUpAt).toISOString() : null;
    let nextInterviewAt: string | null = interviewAt ? new Date(interviewAt).toISOString() : null;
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
      if (!action) return;
      nextStatus = action.status;
      if (recruiterAction === 'interview') {
        if (!interviewAt) {
          setError('Pick the interview date & time.');
          return;
        }
        nextInterviewStatus = 'Scheduled';
      } else {
        nextInterviewAt = null;
        nextInterviewStatus = '';
        nextInterviewNote = '';
      }
      if (recruiterAction === 'follow_up') {
        if (!followUpAt) {
          setError('Pick the follow-up date & time.');
          return;
        }
      } else if (recruiterAction === 'not_reachable') {
        nextFollowUpAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
      } else {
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
        callOutcome: `Status → ${nextStatus} (${CLASSIFICATION_LABELS[classification]})`,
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
      if (isRecruiter) onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const carryoverInfo = (() => {
    if (!details?.lead.carryover_expires_at) return null;
    const msLeft = new Date(details.lead.carryover_expires_at).getTime() - Date.now();
    if (msLeft <= 0) return '2-Day Carryover Expired';
    const hrs = Math.ceil(msLeft / (1000 * 60 * 60));
    return `${hrs}h left in 2-day window`;
  })();

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#061020]/50 backdrop-blur-xs animate-fade-in" onClick={onClose}>
      <div className="flex h-full w-full max-w-2xl flex-col overflow-hidden rounded-l-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#0a192f] px-6 py-4 text-white">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-blue-300 uppercase">
              Candidate Workspace {details?.lead.client_name ? `• ${details.lead.client_name}` : ''}
            </p>
            <h3 className="font-display text-lg font-bold">
              {details ? details.lead.full_name : 'Loading Candidate...'}
            </h3>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div ref={scrollRef} className="flex-1 overflow-y-auto p-6">
          {loading && <div className="py-12 text-center text-sm text-slate-500">Loading candidate records...</div>}
          {error && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {details && (
            <div className={isRecruiter ? 'flex flex-col gap-5' : 'space-y-6'}>
              {isRecruiter && (
                <div className="order-1 flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>Protected PII mode: bulk copying and exporting are disabled. Reveal a contact to call manually.</span>
                </div>
              )}

              {/* Candidate Card */}
              <div
                className={`order-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 ${isRecruiter ? 'no-bulk-copy' : ''}`}
                onCopy={isRecruiter ? (e) => e.preventDefault() : undefined}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-display text-base font-bold text-[#0a192f]">{details.lead.full_name}</h4>
                      <StatusBadge status={details.lead.status} />
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      {isRecruiter ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span className={`font-mono font-semibold ${revealedPhone ? 'text-[#0a192f]' : 'tracking-widest text-slate-400'}`}>
                            {revealedPhone || '✕✕✕✕'}
                          </span>
                          {revealedPhone ? (
                            <button
                              type="button"
                              onClick={onHideContact}
                              title="Hide contact details"
                              className="rounded-md p-1 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700"
                            >
                              <EyeOff className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={onRevealContact}
                              disabled={contactBusy}
                              title="Reveal contact details (logged)"
                              className="rounded-md p-1 text-blue-500 transition hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </span>
                      ) : (
                        details.lead.phone
                      )}{' '}
                      • Source: {details.lead.source_batch}
                      {details.lead.circulation_count > 0 && ` • Circulated ${details.lead.circulation_count}x`}
                    </p>
                    {details.lead.email && (
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                        {isRecruiter ? (
                          <span className={`font-mono ${revealedEmail ? 'font-semibold text-[#0a192f]' : 'tracking-widest text-slate-400'}`}>
                            {revealedEmail || '✕✕✕✕'}
                          </span>
                        ) : (
                          details.lead.email
                        )}
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
                  {!isTeamLead && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-semibold text-[#0a192f] ring-1 ring-slate-200">
                    <Layers className="h-3 w-3 text-blue-600" />
                    {SLOT_LABELS[details.lead.slot]}
                  </span>
                  )}
                  {!isTeamLead && (
                  <span className={`inline-flex items-center rounded-md px-2 py-0.5 font-semibold ring-1 ${
                    details.lead.classification === 'interested'
                      ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                      : details.lead.classification === 'pending'
                        ? 'bg-amber-50 text-amber-800 ring-amber-200'
                        : details.lead.classification === 'rejected'
                          ? 'bg-rose-50 text-rose-700 ring-rose-200'
                          : 'bg-slate-100 text-slate-600 ring-slate-200'
                  }`}>
                    {CLASSIFICATION_LABELS[details.lead.classification]}
                  </span>
                  )}
                  {details.lead.do_not_contact && (
                    <span className="inline-flex items-center rounded-md bg-rose-50 px-2 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-200">Do Not Contact</span>
                  )}
                  {!details.lead.consent_given && (
                    <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200">Consent Missing</span>
                  )}
                  {carryoverInfo && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200">
                      <Clock className="h-3 w-3" />
                      {carryoverInfo}
                    </span>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
                  <div className="flex items-center gap-1.5 text-slate-600">
                    <GraduationCap className="h-3.5 w-3.5 text-slate-400" />
                    <span>{details.lead.education || 'Not specified'}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-600">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{details.lead.city || 'Pan India'}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-600">
                    <Languages className="h-3.5 w-3.5 text-slate-400" />
                    <span className="font-semibold text-[#0a192f]">{details.lead.preferred_language}</span>
                  </div>
                </div>
                {isRecruiter && (details.lead.client_name || details.lead.job_title || details.lead.job_description) && (
                  <details className="mt-3 rounded-lg border border-blue-100 bg-blue-50/50 p-3">
                    <summary className="cursor-pointer text-[11px] font-bold uppercase tracking-wide text-blue-700">
                      Job Description{details.lead.job_title ? ` — ${details.lead.job_title}` : ''}{details.lead.client_name ? ` • ${details.lead.client_name}` : ''}
                    </summary>
                    <div className="mt-2">
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-600">
                        {details.lead.job_department && <span>{details.lead.job_department}</span>}
                        {details.lead.job_city && <span>• {details.lead.job_city}</span>}
                        {details.lead.job_salary_range && <span>• {details.lead.job_salary_range}</span>}
                      </div>
                      {(details.lead.job_min_education || details.lead.job_required_languages?.length || details.lead.job_positions_open !== undefined) && (
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          {details.lead.job_min_education && <span>Education: {details.lead.job_min_education}</span>}
                          {details.lead.job_required_languages && details.lead.job_required_languages.length > 0 && (
                            <span>Languages: {details.lead.job_required_languages.join(', ')}</span>
                          )}
                          {details.lead.job_positions_open !== undefined && <span>Openings: {details.lead.job_positions_open}</span>}
                        </div>
                      )}
                      {details.lead.job_description ? (
                        <div className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-white p-2.5 text-[11px] leading-relaxed text-slate-600 ring-1 ring-slate-100">
                          {details.lead.job_description}
                        </div>
                      ) : (
                        <p className="mt-1.5 rounded-md bg-white p-2.5 text-[11px] text-slate-400 ring-1 ring-slate-100">
                          No JD posted for this role yet — confirm details with your Team Lead before explaining to the candidate.
                        </p>
                      )}
                    </div>
                  </details>
                )}
                {!isRecruiter && details.lead.resume_file && (
                  <button
                    type="button"
                    onClick={() => portalApi.downloadLeadResume(details.lead.id).catch((err) => setError((err as Error).message))}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                  >
                    <Briefcase className="h-3.5 w-3.5" />
                    Download Resume{details.lead.resume_name ? ` (${details.lead.resume_name})` : ''}
                  </button>
                )}
              </div>

              {/* Relevant Job Openings */}
              {!isRecruiter && !isTeamLead && (
              <div>
                <h5 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase">
                  <Briefcase className="h-3.5 w-3.5" />
                  Language-Matched Job Openings ({matchedJobs.length})
                </h5>
                <div className="grid gap-2">
                  {matchedJobs.slice(0, 3).map((j) => (
                    <div
                      key={j.id}
                      onClick={() => setJobOpeningId(j.id)}
                      className={`cursor-pointer rounded-lg border p-3 text-xs transition ${
                        jobOpeningId === j.id
                          ? 'border-blue-600 bg-blue-50/70'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#0a192f]">{j.title}</span>
                        <span className="font-medium text-emerald-700">{j.salary_range}</span>
                      </div>
                      <p className="mt-0.5 text-slate-500">
                        {j.client_name} • {j.city} • {j.positions_total - j.positions_filled} open slots
                      </p>
                      {j.description && <p className="mt-1 line-clamp-2 text-[10px] text-slate-500">{j.description}</p>}
                    </div>
                  ))}
                  {matchedJobs.length === 0 && (
                    <p className="text-xs text-slate-500">No active openings matching {details.lead.preferred_language}.</p>
                  )}
                </div>
              </div>
              )}

              {/* Team Lead read-only summary */}
              {isTeamLead ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <h5 className="mb-3 flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#0a192f] uppercase">
                      <Briefcase className="h-3.5 w-3.5 text-blue-600" />
                      Lead Summary
                    </h5>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs sm:grid-cols-3">
                      <div>
                        <dt className="text-slate-400">Handled by</dt>
                        <dd className="font-semibold text-[#0a192f]">
                          {details.lead.assigned_to_name || (Number(details.lead.is_shared_pool) ? 'Slot 2 (unclaimed)' : 'Unassigned')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Client / Role</dt>
                        <dd className="font-semibold text-[#0a192f]">
                          {details.lead.client_name || '—'}
                          {details.lead.job_title ? ` • ${details.lead.job_title}` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Next Follow-up</dt>
                        <dd className="font-semibold text-[#0a192f]">
                          {details.lead.next_follow_up_at ? new Date(details.lead.next_follow_up_at).toLocaleString() : 'Not scheduled'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Interview</dt>
                        <dd className="font-semibold text-[#0a192f]">
                          {details.lead.interview_at
                            ? `${details.lead.interview_status || 'Scheduled'} • ${new Date(details.lead.interview_at).toLocaleString()}`
                            : 'Not scheduled'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Joined Company</dt>
                        <dd className="font-semibold text-[#0a192f]">
                          {details.lead.joined_company_at ? new Date(details.lead.joined_company_at).toLocaleDateString() : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Last Contacted</dt>
                        <dd className="font-semibold text-[#0a192f]">
                          {details.lead.last_contacted_at ? formatRelativeTime(details.lead.last_contacted_at) : 'Never'}
                        </dd>
                      </div>
                    </dl>
                    {details.lead.rejection_reason && (
                      <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs">
                        <span className="font-bold text-rose-800">Rejection Reason: </span>
                        <span className="text-rose-700">{details.lead.rejection_reason}</span>
                      </div>
                    )}
                    {details.lead.slot2_reason && (
                      <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs">
                        <span className="font-bold text-amber-800">Not-Selected Reason: </span>
                        <span className="text-amber-700">{details.lead.slot2_reason}</span>
                      </div>
                    )}
                    {details.lead.interview_note && (
                      <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs">
                        <span className="font-bold text-blue-800">Interview Note: </span>
                        <span className="text-blue-700">{details.lead.interview_note}</span>
                      </div>
                    )}
                  </div>

                  {details.remarks.length > 0 && (
                    <div>
                      <h5 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase">
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                        Call Remarks & Notes ({details.remarks.length})
                      </h5>
                      <div className="space-y-2">
                        {details.remarks.map((r) => (
                          <div key={r.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-semibold text-[#0a192f]">{r.call_outcome}</span>
                              <span className="text-[11px] text-slate-400">{formatRelativeTime(r.created_at)}</span>
                            </div>
                            {r.remark && <p className="mt-1 whitespace-pre-line text-slate-600">{r.remark}</p>}
                            <p className="mt-1 text-[11px] text-slate-400">Logged by {r.author_name}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {details.followUps.length > 0 && (
                    <div>
                      <h5 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase">
                        <Clock className="h-3.5 w-3.5" />
                        Follow-up Schedule ({details.followUps.length})
                      </h5>
                      <div className="space-y-2">
                        {details.followUps.map((f) => (
                          <div key={f.id} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                            <div>
                              <p className="font-semibold text-[#0a192f]">{new Date(f.scheduled_at).toLocaleString()}</p>
                              <p className="text-slate-500">{f.note}{f.recruiter_name ? ` • ${f.recruiter_name}` : ''}</p>
                            </div>
                            <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${f.is_completed ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                              {f.is_completed ? 'Done' : 'Pending'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : isRecruiter && !details.lead.assigned_to && Number(details.lead.is_shared_pool) === 1 ? (
                <div className="order-3 rounded-xl border border-violet-200 bg-violet-50 p-4 text-xs text-violet-800">
                  This lead is still in Slot 2. Claim it exclusively from the Slot 2 tab before updating status or scheduling follow-ups.
                </div>
              ) : (
              <form onSubmit={handleSaveUpdate} className="order-3 space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <h5 className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#0a192f] uppercase">
                  <MessageSquarePlus className="h-3.5 w-3.5 text-blue-600" />
                  {isRecruiter ? 'Update Status & Follow-up' : 'Classify Slot, Log Call & Update Status'}
                </h5>

                {/* 3-Slot Selector */}
                {!isRecruiter && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">Candidate Data Slot</label>
                  <div className={`grid grid-cols-1 gap-2 ${isRecruiter ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setSlot('slot1_yes');
                        if (status === 'New Lead' || status === 'Not Interested') setStatus('Interested');
                      }}
                      className={`rounded-lg border p-2 text-left text-[11px] font-semibold transition ${
                        slot === 'slot1_yes'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <p>Slot 1: Said Yes</p>
                      <p className="font-normal text-slate-500">₹500 on company join</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSlot('slot2_reason');
                        if (status === 'New Lead' || status === 'Interested') setStatus('Not Interested');
                      }}
                      className={`rounded-lg border p-2 text-left text-[11px] font-semibold transition ${
                        slot === 'slot2_reason'
                          ? 'border-amber-600 bg-amber-50 text-amber-900'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <p>Slot 2: Reason Noted</p>
                      <p className="font-normal text-slate-500">Circulates to other TLs</p>
                    </button>
                    {!isRecruiter && (
                      <button
                        type="button"
                        onClick={() => setSlot('slot3_referral')}
                        className={`rounded-lg border p-2 text-left text-[11px] font-semibold transition ${
                          slot === 'slot3_referral'
                            ? 'border-blue-600 bg-blue-50 text-blue-900'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <p>Slot 3: Referral</p>
                        <p className="font-normal text-slate-500">₹1,000 on company join</p>
                      </button>
                    )}
                  </div>
                </div>
                )}

                {/* Interested / Pending / Rejected classification */}
                {!isRecruiter && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">Candidate Classification</label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(['unclassified', 'interested', 'pending', 'rejected'] as LeadClassification[]).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setClassification(c);
                          if (c === 'interested' && (status === 'New Lead' || status === 'Not Interested')) setStatus('Interested');
                          if (c === 'rejected') setStatus('Rejected');
                          if (c === 'pending' && status === 'Rejected') setStatus('Contacted');
                        }}
                        className={`rounded-lg border px-2 py-2 text-[11px] font-semibold transition ${
                          classification === c
                            ? c === 'interested'
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                              : c === 'pending'
                                ? 'border-amber-600 bg-amber-50 text-amber-900'
                                : c === 'rejected'
                                  ? 'border-rose-600 bg-rose-50 text-rose-900'
                                  : 'border-blue-600 bg-blue-50 text-blue-900'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {CLASSIFICATION_LABELS[c]}
                      </button>
                    ))}
                  </div>
                </div>
                )}

                {(classification === 'rejected' || status === 'Rejected') && (
                  <div className="rounded-lg border border-rose-300 bg-rose-50/60 p-3">
                    <label className="mb-1 block text-xs font-bold text-rose-900">Mandatory Rejection Reason *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Not interested, salary mismatch, ineligible, do-not-contact request..."
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs focus:border-rose-600 focus:outline-none"
                    />
                  </div>
                )}

                {slot === 'slot2_reason' && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50/60 p-3">
                    <label className="mb-1 block text-xs font-bold text-amber-900">
                      Mandatory Slot 2 Reason (Required for cross-client circulation) *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Wants higher fixed pay, prefers back-office over field sales, location issue..."
                      value={slot2Reason}
                      onChange={(e) => setSlot2Reason(e.target.value)}
                      className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs focus:border-amber-600 focus:outline-none"
                    />
                  </div>
                )}

                {isRecruiter ? (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Update Outcome *</label>
                    <select
                      value={recruiterAction}
                      onChange={(e) => setRecruiterAction(e.target.value as RecruiterAction)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">— Select outcome —</option>
                      {RECRUITER_ACTIONS.map((a) => (
                        <option key={a.key} value={a.key}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                    {recruiterAction === 'interview' && (
                      <div className="mt-3">
                        <label className="mb-1 block text-xs font-semibold text-slate-700">Interview Date & Time *</label>
                        <input
                          type="datetime-local"
                          value={interviewAt}
                          onChange={(e) => setInterviewAt(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    )}
                    {recruiterAction === 'follow_up' && (
                      <div id="lead-follow-up-at" className="mt-3">
                        <label className="mb-1 block text-xs font-semibold text-slate-700">Follow-up *</label>
                        <div className="flex flex-wrap gap-2">
                          {[1, 2, 3].map((days) => {
                            const d = new Date();
                            d.setDate(d.getDate() + days);
                            d.setHours(10, 0, 0, 0);
                            const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T10:00`;
                            const label = days === 1 ? 'Tomorrow' : `In ${days} days`;
                            return (
                              <button
                                key={days}
                                type="button"
                                onClick={() => setFollowUpAt(val)}
                                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                                  followUpAt === val
                                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                        {followUpAt && (
                          <p className="mt-1.5 text-[11px] font-medium text-emerald-700">
                            Scheduled: {new Date(followUpAt).toLocaleString()}
                          </p>
                        )}
                      </div>
                    )}
                    {recruiterAction === 'not_reachable' && (
                      <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                        The candidate will be retried automatically in 2 days.
                      </p>
                    )}
                  </div>
                ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Pipeline Status</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as LeadStatus)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium focus:border-blue-600 focus:outline-none"
                    >
                      {LEAD_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Schedule Follow-up</label>
                    <input
                      id="lead-follow-up-at"
                      type="datetime-local"
                      value={followUpAt}
                      onChange={(e) => setFollowUpAt(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
                )}

                {!isRecruiter && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Client Job Opening</label>
                    <select
                      value={jobOpeningId}
                      onChange={(e) => setJobOpeningId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">— Select Opening —</option>
                      {jobs.map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.title} ({j.client_name})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Occupation</label>
                    <input value={occupation} onChange={(e) => setOccupation(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Job Preference</label>
                    <input value={jobPreference} onChange={(e) => setJobPreference(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Region</label>
                    <input value={region} onChange={(e) => setRegion(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Schedule Interview</label>
                    <input type="datetime-local" value={interviewAt} onChange={(e) => setInterviewAt(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Interview Status</label>
                    <select value={interviewStatus} onChange={(e) => setInterviewStatus(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none">
                      <option value="">— None —</option>
                      <option value="Scheduled">Scheduled</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                      <option value="No Show">No Show</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Interview Note</label>
                    <input value={interviewNote} onChange={(e) => setInterviewNote(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none" />
                  </div>
                  <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900 sm:col-span-2">
                    Incentive retention is configured by Admin (default 60 days). Regular ₹500, shared pool ₹700, self-referral ₹1,000, cross-team referral split 30/70.
                  </div>
                </div>
                )}

                {!isRecruiter && (
                <div className="flex flex-wrap gap-4 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input type="checkbox" checked={consentGiven} onChange={(e) => setConsentGiven(e.target.checked)} /> Consent to contact
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-rose-700">
                    <input type="checkbox" checked={doNotContact} onChange={(e) => setDoNotContact(e.target.checked)} /> Do Not Contact
                  </label>
                </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Call Remarks{isRecruiter ? ' *' : ''}</label>
                  <textarea
                    rows={isRecruiter ? 4 : 2}
                    placeholder={isRecruiter ? 'What happened on the call? (required — outcome, salary expectation, next step)...' : 'Capture screening notes, salary expectation, notice period...'}
                    value={remark}
                    onChange={(e) => setRemark(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-lg bg-[#0a192f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#112240] disabled:opacity-60"
                  >
                    {saving ? 'Saving...' : isRecruiter ? 'Save Update' : 'Save Slot, Status & Remark'}
                  </button>
                </div>
              </form>
              )}

              {isAdmin && (
                <div className="space-y-4">
                  {details.remarks.length > 0 && (
                    <div>
                      <h5 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase">
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                        Call Remarks & Notes ({details.remarks.length})
                      </h5>
                      <div className="space-y-2">
                        {details.remarks.map((r) => (
                          <div key={r.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-semibold text-[#0a192f]">{r.call_outcome}</span>
                              <span className="text-[11px] text-slate-400">{formatRelativeTime(r.created_at)}</span>
                            </div>
                            {r.remark && <p className="mt-1 whitespace-pre-line text-slate-600">{r.remark}</p>}
                            <p className="mt-1 text-[11px] text-slate-400">Logged by {r.author_name}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {details.followUps.length > 0 && (
                    <div>
                      <h5 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase">
                        <Clock className="h-3.5 w-3.5" />
                        Follow-up Schedule ({details.followUps.length})
                      </h5>
                      <div className="space-y-2">
                        {details.followUps.map((f) => (
                          <div key={f.id} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                            <div>
                              <p className="font-semibold text-[#0a192f]">{new Date(f.scheduled_at).toLocaleString()}</p>
                              <p className="text-slate-500">{f.note}{f.recruiter_name ? ` • ${f.recruiter_name}` : ''}</p>
                            </div>
                            <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${f.is_completed ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                              {f.is_completed ? 'Done' : 'Pending'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Status Change History Timeline */}
              <div className={isRecruiter ? 'order-4' : ''}>
                <h5 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-600 uppercase">
                  <History className="h-3.5 w-3.5" />
                  Audit & Status Change Trail ({details.history.length})
                </h5>
                <div className="space-y-2.5">
                  {details.history.map((h) => (
                    <div key={h.id} className="flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold text-[#0a192f]">
                            {h.old_status ? `${h.old_status} → ${h.new_status}` : h.new_status}
                          </span>
                          <span className="text-[11px] text-slate-400">{formatRelativeTime(h.changed_at)}</span>
                        </div>
                        {h.remark && <p className="mt-1 text-slate-600">{h.remark}</p>}
                        <p className="mt-1 text-[11px] text-slate-400">Updated by {h.changed_by_name}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
