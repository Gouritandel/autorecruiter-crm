import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import type {
  Announcement,
  AuditLog,
  AuthSession,
  CandidateLead,
  ClientCompany,
  ClientFeedbackImportResult,
  ClientFeedbackRow,
  DashboardMetrics,
  DuplicateCheckResult,
  EarningsInsights,
  FollowUp,
  FreelancerWorkspace,
  JobOpening,
  LeadClassification,
  LeadCirculation,
  LeadRemark,
  LeadRequest,
  LeadSlot,
  LeadStatus,
  LeadStatusHistory,
  LeadTransfer,
  LeadUploadRow,
  PortalNotification,
  PortalSettings,
  RecruiterEarning,
  RecruiterPerformance,
  RecruitmentTarget,
  SecurityOverview,
  Team,
  TeamActivityItem,
  TeamPerformance,
  UserProfile,
  UserRole,
  WorkSessionsResponse,
} from '../types/portal';

const SESSION_KEY = 'nt_portal_session_v1';

export interface AnalyticsResponse {
  metrics: DashboardMetrics;
  statusBreakdown: Array<{ status: string; count: number }>;
  trendSeries: Array<{ date: string; calls: number; interviews: number; conversions: number; joined: number }>;
  teamPerformance: TeamPerformance[];
  recruiterPerformance: RecruiterPerformance[];
}

export interface LeadDetailsResponse {
  lead: CandidateLead;
  history: LeadStatusHistory[];
  remarks: LeadRemark[];
  followUps: FollowUp[];
}

function getStoredToken(): string {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as AuthSession;
    return parsed.token || '';
  } catch {
    return '';
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers || {});
  headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

function normalizePhoneClient(raw: string): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export const portalApi = {
  getMode(): 'supabase' | 'local-sqlite' {
    return isSupabaseConfigured ? 'supabase' : 'local-sqlite';
  },

  saveSession(session: AuthSession | null): void {
    if (!session) {
      sessionStorage.removeItem(SESSION_KEY);
    } else {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  },

  loadStoredSession(): AuthSession | null {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AuthSession;
      if (!parsed.token || Date.now() > parsed.expiresAt) {
        sessionStorage.removeItem(SESSION_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  },

  async getSetupStatus(): Promise<{ needsInitialSetup: boolean }> {
    if (isSupabaseConfigured) {
      return { needsInitialSetup: false };
    }
    return apiFetch<{ needsInitialSetup: boolean }>('/api/auth/setup-status');
  },

  async setupInitialAdmin(payload: {
    full_name: string;
    email: string;
    password: string;
    phone?: string;
  }): Promise<AuthSession> {
    const res = await apiFetch<AuthSession>('/api/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    this.saveSession(res);
    return res;
  },

  async login(email: string, password: string): Promise<AuthSession> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.session || !data.user) {
        throw new Error(error?.message || 'Supabase authentication failed');
      }
      const { data: profile, error: profErr } = await supabase
        .from('profiles')
        .select('*, teams:team_id(name)')
        .eq('id', data.user.id)
        .single();
      if (profErr || !profile) {
        throw new Error('User profile not found in Supabase');
      }
      if (!profile.is_active) {
        await supabase.auth.signOut();
        throw new Error('Account is deactivated. Contact your Administrator.');
      }
      const session: AuthSession = {
        user: {
          ...profile,
          team_name: (profile.teams as { name?: string } | null)?.name,
        } as UserProfile,
        token: data.session.access_token,
        expiresAt: (data.session.expires_at || Math.floor(Date.now() / 1000) + 3600) * 1000,
        mode: 'supabase',
      };
      this.saveSession(session);
      return session;
    }

    const res = await apiFetch<AuthSession>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    this.saveSession(res);
    return res;
  },

  async logout(reason: 'manual' | 'timeout' = 'manual'): Promise<void> {
    try {
      if (isSupabaseConfigured && supabase) {
        await supabase.auth.signOut();
      } else if (getStoredToken()) {
        await apiFetch('/api/auth/logout', { method: 'POST', body: JSON.stringify({ reason }) });
      }
    } catch {
      // Ignore network errors on logout
    } finally {
      this.saveSession(null);
    }
  },

  async getWorkSessions(params?: { period?: 'today' | '7d' | 'all'; teamId?: string; recruiterId?: string }): Promise<WorkSessionsResponse> {
    if (isSupabaseConfigured && supabase) {
      return { sessions: [], summary: [], totals: { totalSessions: 0, activeNow: 0, totalSeconds: 0, uniqueFreelancers: 0 } };
    }
    const qs = new URLSearchParams();
    if (params?.period) qs.set('period', params.period);
    if (params?.teamId) qs.set('teamId', params.teamId);
    if (params?.recruiterId) qs.set('recruiterId', params.recruiterId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<WorkSessionsResponse>(`/api/work-sessions${suffix}`);
  },

  async getCurrentUser(): Promise<UserProfile> {
    if (isSupabaseConfigured && supabase) {
      const { data: authData } = await supabase.auth.getUser();
      if (!authData.user) throw new Error('Not authenticated');
      const { data, error } = await supabase
        .from('profiles')
        .select('*, teams:team_id(name)')
        .eq('id', authData.user.id)
        .single();
      if (error || !data) throw new Error(error?.message || 'Profile missing');
      return { ...data, team_name: (data.teams as { name?: string } | null)?.name } as UserProfile;
    }
    const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
    return res.user;
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  async getTeams(): Promise<Team[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('teams').select('*, lead:lead_id(full_name)').order('name');
      if (error) throw new Error(error.message);
      return (data || []).map((t) => ({ ...t, lead_name: (t.lead as { full_name?: string } | null)?.full_name })) as Team[];
    }
    return apiFetch<Team[]>('/api/teams');
  },

  async getTransferTeams(): Promise<
    Array<{
      id: string;
      name: string;
      region: string;
      client_id: string | null;
      client_name: string;
      job_opening_id: string | null;
      job_title: string;
    }>
  > {
    return apiFetch('/api/teams/transfer-targets');
  },

  async createTeam(payload: Partial<Team>): Promise<{ id: string }> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('teams').insert(payload).select('id').single();
      if (error) throw new Error(error.message);
      return data as { id: string };
    }
    return apiFetch<{ id: string }>('/api/teams', { method: 'POST', body: JSON.stringify(payload) });
  },

  async updateTeam(id: string, payload: Partial<Team>): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('teams').update(payload).eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch(`/api/teams/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  async getUsers(): Promise<UserProfile[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('profiles').select('*, teams:team_id(name)').order('full_name');
      if (error) throw new Error(error.message);
      return (data || []).map((u) => ({ ...u, team_name: (u.teams as { name?: string } | null)?.name })) as UserProfile[];
    }
    return apiFetch<UserProfile[]>('/api/users');
  },

  async createUser(payload: {
    full_name: string;
    email: string;
    password: string;
    phone: string;
    role: UserRole;
    team_id: string | null;
    languages: string[];
    daily_target: number;
    notice_period_days?: number;
  }): Promise<{ id: string }> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.auth.signUp({ email: payload.email, password: payload.password });
      if (error || !data.user) throw new Error(error?.message || 'Unable to create auth user');
      const { error: profErr } = await supabase.from('profiles').insert({
        id: data.user.id,
        full_name: payload.full_name,
        email: payload.email,
        phone: payload.phone,
        role: payload.role,
        team_id: payload.team_id,
        languages: payload.languages,
        daily_target: payload.daily_target,
        weekly_target: payload.daily_target * 5,
        monthly_target: payload.daily_target * 20,
      });
      if (profErr) throw new Error(profErr.message);
      return { id: data.user.id };
    }
    return apiFetch<{ id: string }>('/api/users', { method: 'POST', body: JSON.stringify(payload) });
  },

  async updateUser(id: string, payload: Partial<UserProfile> & { new_password?: string }): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { new_password: _np, ...rest } = payload;
      const { error } = await supabase.from('profiles').update(rest).eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch(`/api/users/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  async getClients(): Promise<ClientCompany[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('client_companies').select('*').order('name');
      if (error) throw new Error(error.message);
      return (data || []) as ClientCompany[];
    }
    return apiFetch<ClientCompany[]>('/api/clients');
  },

  async createClient(payload: Partial<ClientCompany>): Promise<{ id: string }> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('client_companies').insert(payload).select('id').single();
      if (error) throw new Error(error.message);
      return data as { id: string };
    }
    return apiFetch<{ id: string }>('/api/clients', { method: 'POST', body: JSON.stringify(payload) });
  },

  async getJobs(): Promise<JobOpening[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('job_openings')
        .select('*, client:client_id(name)')
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []).map((j) => ({ ...j, client_name: (j.client as { name?: string } | null)?.name })) as JobOpening[];
    }
    return apiFetch<JobOpening[]>('/api/jobs');
  },

  async createJob(payload: Partial<JobOpening>): Promise<{ id: string }> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('job_openings').insert(payload).select('id').single();
      if (error) throw new Error(error.message);
      return data as { id: string };
    }
    return apiFetch<{ id: string }>('/api/jobs', { method: 'POST', body: JSON.stringify(payload) });
  },

  async updateJob(id: string, payload: Partial<JobOpening>): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('job_openings').update(payload).eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch(`/api/jobs/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  async deleteJob(id: string): Promise<void> {
    await apiFetch(`/api/jobs/${id}`, { method: 'DELETE' });
  },

  async getLeads(filters: {
    teamId?: string;
    status?: string;
    slot?: string;
    classification?: string;
    language?: string;
    assignedTo?: string;
    search?: string;
  } = {}): Promise<CandidateLead[]> {
    if (isSupabaseConfigured && supabase) {
      let q = supabase
        .from('candidate_leads')
        .select('*, team:team_id(name), assignee:assigned_to(full_name), job:job_opening_id(title)')
        .order('updated_at', { ascending: false });

      if (filters.teamId && filters.teamId !== 'all') q = q.eq('team_id', filters.teamId);
      if (filters.status && filters.status !== 'all') q = q.eq('status', filters.status);
      if (filters.classification && filters.classification !== 'all') q = q.eq('classification', filters.classification);
      if (filters.language && filters.language !== 'all') q = q.ilike('preferred_language', filters.language);
      if (filters.assignedTo === 'unassigned') q = q.is('assigned_to', null);
      else if (filters.assignedTo && filters.assignedTo !== 'all') q = q.eq('assigned_to', filters.assignedTo);
      if (filters.search) {
        const s = filters.search.trim();
        q = q.or(`full_name.ilike.%${s}%,phone.ilike.%${s}%,city.ilike.%${s}%,preferred_language.ilike.%${s}%`);
      }

      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return (data || []).map((l) => ({
        ...l,
        team_name: (l.team as { name?: string } | null)?.name,
        assigned_to_name: (l.assignee as { full_name?: string } | null)?.full_name,
        job_title: (l.job as { title?: string } | null)?.title,
      })) as CandidateLead[];
    }

    const qs = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<CandidateLead[]>(`/api/leads${suffix}`);
  },

  async getLeadDetails(id: string): Promise<LeadDetailsResponse> {
    if (isSupabaseConfigured && supabase) {
      const [{ data: lead, error }, { data: history }, { data: remarks }, { data: followUps }] = await Promise.all([
        supabase.from('candidate_leads').select('*, team:team_id(name), assignee:assigned_to(full_name), job:job_opening_id(title)').eq('id', id).single(),
        supabase.from('lead_status_history').select('*').eq('lead_id', id).order('changed_at', { ascending: false }),
        supabase.from('lead_remarks').select('*').eq('lead_id', id).order('created_at', { ascending: false }),
        supabase.from('follow_ups').select('*').eq('lead_id', id).order('scheduled_at', { ascending: false }),
      ]);
      if (error || !lead) throw new Error(error?.message || 'Lead not found');
      return {
        lead: {
          ...lead,
          team_name: (lead.team as { name?: string } | null)?.name,
          assigned_to_name: (lead.assignee as { full_name?: string } | null)?.full_name,
          job_title: (lead.job as { title?: string } | null)?.title,
        } as CandidateLead,
        history: (history || []) as LeadStatusHistory[],
        remarks: (remarks || []) as LeadRemark[],
        followUps: (followUps || []) as FollowUp[],
      };
    }
    return apiFetch<LeadDetailsResponse>(`/api/leads/${id}/details`);
  },

  async checkDuplicatePhones(phones: string[]): Promise<DuplicateCheckResult[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('detect_duplicate_phones', { p_phones: phones });
      if (error) throw new Error(error.message);
      return (data || []) as DuplicateCheckResult[];
    }
    return apiFetch<DuplicateCheckResult[]>('/api/leads/check-duplicates', {
      method: 'POST',
      body: JSON.stringify({ phones }),
    });
  },

  async bulkImportLeads(payload: {
    rows: LeadUploadRow[];
    teamId: string | null;
    sourceBatch: string;
  }): Promise<{
    insertedCount: number;
    duplicateCount: number;
    invalidCount: number;
    insertedIds: string[];
    duplicateDetails: Array<{ phone: string; full_name: string; existing_name: string }>;
  }> {
    if (isSupabaseConfigured && supabase) {
      const existing = await this.checkDuplicatePhones(payload.rows.map((r) => r.phone));
      const dupMap = new Map(existing.map((d) => [d.normalized_phone, d.existing_name]));
      const seen = new Set<string>();
      const toInsert: Array<Record<string, unknown>> = [];
      const duplicateDetails: Array<{ phone: string; full_name: string; existing_name: string }> = [];
      let invalidCount = 0;

      for (const r of payload.rows) {
        const norm = normalizePhoneClient(r.phone);
        if (!r.full_name || norm.length < 7) {
          invalidCount++;
          continue;
        }
        if (seen.has(norm) || dupMap.has(norm)) {
          duplicateDetails.push({
            phone: r.phone,
            full_name: r.full_name,
            existing_name: dupMap.get(norm) || 'Duplicate within file',
          });
          continue;
        }
        seen.add(norm);
        toInsert.push({
          full_name: r.full_name,
          phone: r.phone,
          normalized_phone: norm,
          email: r.email || '',
          education: r.education,
          city: r.city,
          preferred_language: r.preferred_language,
          status: 'New Lead',
          team_id: payload.teamId,
          source_batch: payload.sourceBatch,
        });
      }

      if (toInsert.length === 0) {
        return {
          insertedCount: 0,
          duplicateCount: duplicateDetails.length,
          invalidCount,
          insertedIds: [],
          duplicateDetails,
        };
      }
      const { data, error } = await supabase.from('candidate_leads').insert(toInsert).select('id');
      if (error) throw new Error(error.message);
      return {
        insertedCount: data?.length || 0,
        duplicateCount: duplicateDetails.length,
        invalidCount,
        insertedIds: (data || []).map((d) => d.id as string),
        duplicateDetails,
      };
    }

    return apiFetch('/api/leads/bulk-import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getCirculationTargets(): Promise<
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
  > {
    return apiFetch('/api/teams/circulation-targets');
  },

  async getSlot2Pool(scope: 'all' | 'other_clients' | 'own_team' = 'all'): Promise<CandidateLead[]> {
    return apiFetch<CandidateLead[]>(`/api/leads/slot2-pool?scope=${scope}`);
  },

  async getCirculations(): Promise<LeadCirculation[]> {
    return apiFetch<LeadCirculation[]>('/api/leads/circulations');
  },

  async circulateSlot2Leads(leadIds: string[], toTeamId: string): Promise<{ circulatedCount: number }> {
    return apiFetch<{ circulatedCount: number }>('/api/leads/circulate', {
      method: 'POST',
      body: JSON.stringify({ leadIds, toTeamId }),
    });
  },

  async recycleExpiredLeads(teamId: string): Promise<{ recycledCount: number }> {
    return apiFetch<{ recycledCount: number }>('/api/leads/recycle-expired', {
      method: 'POST',
      body: JSON.stringify({ teamId }),
    });
  },

  async submitSlot3Referral(payload: {
    full_name: string;
    phone: string;
    email: string;
    education: string;
    city: string;
    preferred_language: string;
    occupation?: string;
    job_preference?: string;
    region?: string;
    client_id?: string | null;
    job_opening_id?: string | null;
    remark?: string;
    consent_given?: boolean;
    resume_data?: string;
    resume_name?: string;
  }): Promise<{ id: string }> {
    return apiFetch<{ id: string }>('/api/leads/referral', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async downloadLeadResume(leadId: string): Promise<void> {
    const token = getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`/api/leads/${leadId}/resume`, { headers });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || `Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const dispo = res.headers.get('Content-Disposition') || '';
    const match = dispo.match(/filename="?([^";]+)"?/);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match?.[1] || `resume_${leadId}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async getFreelancerWorkspace(): Promise<FreelancerWorkspace> {
    return apiFetch<FreelancerWorkspace>('/api/freelancer/workspace');
  },

  async getSharedPool(filters: { language?: string; city?: string; region?: string; search?: string } = {}): Promise<CandidateLead[]> {
    if (isSupabaseConfigured) return [];
    const qs = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v && v !== 'all') qs.set(k, v);
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<CandidateLead[]>(`/api/leads/shared-pool${suffix}`);
  },

  async claimSharedLead(leadId: string): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>(`/api/leads/${leadId}/claim`, { method: 'POST' });
  },

  async requestMoreLeads(count = 5, note = ''): Promise<{ id: string; requested_count: number }> {
    return apiFetch<{ id: string; requested_count: number }>('/api/leads/request-more', {
      method: 'POST',
      body: JSON.stringify({ count, note }),
    });
  },

  async getLeadRequests(): Promise<LeadRequest[]> {
    return apiFetch<LeadRequest[]>('/api/lead-requests');
  },

  async decideLeadRequest(id: string, decision: 'approve' | 'reject'): Promise<{ ok: boolean; assignedCount?: number }> {
    return apiFetch<{ ok: boolean; assignedCount?: number }>(`/api/lead-requests/${id}/decision`, {
      method: 'PATCH',
      body: JSON.stringify({ decision }),
    });
  },

  async decideReferral(leadId: string, decision: 'approve' | 'reject'): Promise<{ ok: boolean; referral_status: string }> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('candidate_leads')
        .update({ referral_status: decision === 'approve' ? 'approved' : 'rejected' })
        .eq('id', leadId);
      if (error) throw new Error(error.message);
      return { ok: true, referral_status: decision === 'approve' ? 'approved' : 'rejected' };
    }
    return apiFetch<{ ok: boolean; referral_status: string }>(`/api/leads/${leadId}/referral-decision`, {
      method: 'PATCH',
      body: JSON.stringify({ decision }),
    });
  },

  async transferLead(leadId: string, toTeamId: string, note = ''): Promise<{ id: string }> {
    return apiFetch<{ id: string }>(`/api/leads/${leadId}/transfer`, {
      method: 'POST',
      body: JSON.stringify({ toTeamId, note }),
    });
  },

  async getLeadTransfers(): Promise<LeadTransfer[]> {
    return apiFetch<LeadTransfer[]>('/api/lead-transfers');
  },

  async decideLeadTransfer(id: string, decision: 'approve' | 'reject'): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>(`/api/lead-transfers/${id}/decision`, {
      method: 'PATCH',
      body: JSON.stringify({ decision }),
    });
  },

  async getAnnouncements(): Promise<Announcement[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('announcements')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw new Error(error.message);
      return (data || []) as Announcement[];
    }
    return apiFetch<Announcement[]>('/api/announcements');
  },

  async createAnnouncement(payload: {
    title: string;
    message: string;
    audience?: 'all' | 'team_lead' | 'recruiter' | 'team';
    team_id?: string | null;
  }): Promise<{ id: string }> {
    if (isSupabaseConfigured && supabase) {
      const { data: auth } = await supabase.auth.getUser();
      const { data, error } = await supabase
        .from('announcements')
        .insert({
          title: payload.title,
          message: payload.message,
          audience: payload.audience || 'all',
          team_id: payload.team_id || null,
          created_by: auth.user?.id || null,
          created_by_name: '',
          created_by_role: '',
          is_active: true,
        })
        .select('id')
        .single();
      if (error) throw new Error(error.message);
      return data as { id: string };
    }
    return apiFetch<{ id: string }>('/api/announcements', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async setAnnouncementActive(id: string, isActive: boolean): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('announcements').update({ is_active: isActive }).eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch(`/api/announcements/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  async deleteAnnouncement(id: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('announcements').delete().eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch(`/api/announcements/${id}`, { method: 'DELETE' });
  },

  async getSettings(): Promise<PortalSettings> {
    return apiFetch<PortalSettings>('/api/settings');
  },

  async updateSettings(payload: Partial<PortalSettings>): Promise<{ ok: boolean; settings: PortalSettings }> {
    return apiFetch<{ ok: boolean; settings: PortalSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async getEarnings(): Promise<{
    items: RecruiterEarning[];
    summary: { pendingVestingTotal: number; pendingTotal: number; eligibleTotal: number; approvedTotal: number; paidTotal: number };
  }> {
    return apiFetch('/api/earnings');
  },

  async verifyEarning(
    id: string,
    payload: {
      vesting_days_required?: number;
      candidate_tenure_completed?: boolean;
      status?: 'pending' | 'eligible' | 'approved' | 'paid';
      notes?: string;
    }
  ): Promise<void> {
    await apiFetch(`/api/earnings/${id}/verify`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async getEarningsInsights(): Promise<EarningsInsights> {
    return apiFetch<EarningsInsights>('/api/earnings/insights');
  },

  async revealLeadContact(leadId: string): Promise<{ phone: string; email: string }> {
    return apiFetch<{ phone: string; email: string }>(`/api/leads/${leadId}/reveal-contact`, { method: 'POST' });
  },

  async reportSecurityEvent(eventType: string, detail?: { page?: string; note?: string }): Promise<void> {
    try {
      await apiFetch('/api/security/client-event', {
        method: 'POST',
        body: JSON.stringify({ event_type: eventType, ...(detail || {}) }),
      });
    } catch {
      // Security telemetry must never break the UI
    }
  },

  async getSecurityOverview(): Promise<SecurityOverview> {
    return apiFetch<SecurityOverview>('/api/admin/security/overview');
  },

  async setExportPermission(userId: string, canExport: boolean): Promise<void> {
    await apiFetch(`/api/admin/users/${userId}/export-permission`, {
      method: 'PATCH',
      body: JSON.stringify({ can_export: canExport }),
    });
  },

  async assignLeadsManually(leadIds: string[], recruiterId: string): Promise<{ updatedCount: number }> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('candidate_leads')
        .update({ assigned_to: recruiterId })
        .in('id', leadIds)
        .select('id');
      if (error) throw new Error(error.message);
      return { updatedCount: data?.length || 0 };
    }
    return apiFetch<{ updatedCount: number }>('/api/leads/assign', {
      method: 'POST',
      body: JSON.stringify({ leadIds, recruiterId }),
    });
  },

  async updateLeadStatus(
    leadId: string,
    payload: {
      status: LeadStatus;
      slot?: LeadSlot;
      slot2Reason?: string;
      remark?: string;
      callOutcome?: string;
      followUpAt?: string | null;
      followUpNote?: string;
      jobOpeningId?: string | null;
      vestingDays?: number;
      classification?: LeadClassification;
      rejectionReason?: string;
      doNotContact?: boolean;
      consentGiven?: boolean;
      occupation?: string;
      jobPreference?: string;
      region?: string;
      interviewAt?: string | null;
      interviewNote?: string;
      interviewStatus?: string;
    }
  ): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const user = await this.getCurrentUser();
      const { error } = await supabase
        .from('candidate_leads')
        .update({
          status: payload.status,
          last_remark: payload.remark || undefined,
          last_contacted_at: new Date().toISOString(),
          next_follow_up_at: payload.followUpAt || undefined,
          job_opening_id: payload.jobOpeningId,
        })
        .eq('id', leadId);
      if (error) throw new Error(error.message);

      if (payload.remark) {
        await supabase.from('lead_remarks').insert({
          lead_id: leadId,
          author_id: user.id,
          author_name: user.full_name,
          call_outcome: payload.callOutcome || payload.status,
          remark: payload.remark,
        });
      }
      if (payload.followUpAt) {
        await supabase.from('follow_ups').insert({
          lead_id: leadId,
          recruiter_id: user.id,
          scheduled_at: payload.followUpAt,
          note: payload.followUpNote || payload.remark || 'Follow-up scheduled',
        });
      }
      return;
    }

    await apiFetch(`/api/leads/${leadId}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async logClickToCall(leadId: string): Promise<{ phone: string }> {
    if (isSupabaseConfigured && supabase) {
      const user = await this.getCurrentUser();
      const { data: lead } = await supabase.from('candidate_leads').select('phone').eq('id', leadId).single();
      await supabase
        .from('candidate_leads')
        .update({ last_contacted_at: new Date().toISOString() })
        .eq('id', leadId);
      await supabase.from('lead_remarks').insert({
        lead_id: leadId,
        author_id: user.id,
        author_name: user.full_name,
        call_outcome: 'Click-to-Call Initiated',
        remark: 'Outbound dial initiated via portal',
      });
      return { phone: String(lead?.phone || '') };
    }
    return apiFetch<{ phone: string }>(`/api/leads/${leadId}/click-to-call`, { method: 'POST' });
  },

  async deleteLead(leadId: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('candidate_leads').delete().eq('id', leadId);
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch(`/api/leads/${leadId}`, { method: 'DELETE' });
  },

  async getFollowUps(): Promise<FollowUp[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('follow_ups')
        .select('*, lead:lead_id(full_name, phone, preferred_language), recruiter:recruiter_id(full_name)')
        .order('is_completed', { ascending: true })
        .order('scheduled_at', { ascending: true });
      if (error) throw new Error(error.message);
      return (data || []).map((f) => ({
        ...f,
        lead_name: (f.lead as { full_name?: string } | null)?.full_name,
        lead_phone: (f.lead as { phone?: string } | null)?.phone,
        lead_language: (f.lead as { preferred_language?: string } | null)?.preferred_language,
        recruiter_name: (f.recruiter as { full_name?: string } | null)?.full_name,
      })) as FollowUp[];
    }
    return apiFetch<FollowUp[]>('/api/follow-ups');
  },

  async getTeamActivity(): Promise<TeamActivityItem[]> {
    return apiFetch<TeamActivityItem[]>('/api/team-activity');
  },

  async completeFollowUp(id: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('follow_ups')
        .update({ is_completed: true, completed_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch(`/api/follow-ups/${id}/complete`, { method: 'PATCH' });
  },

  async getTargets(): Promise<RecruitmentTarget[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('recruitment_targets')
        .select('*, team:team_id(name), recruiter:recruiter_id(full_name)')
        .order('updated_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []).map((t) => ({
        ...t,
        team_name: (t.team as { name?: string } | null)?.name,
        recruiter_name: (t.recruiter as { full_name?: string } | null)?.full_name,
      })) as RecruitmentTarget[];
    }
    return apiFetch<RecruitmentTarget[]>('/api/targets');
  },

  async saveTarget(payload: Partial<RecruitmentTarget>): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('recruitment_targets').insert(payload);
      if (error) throw new Error(error.message);
      return;
    }
    await apiFetch('/api/targets', { method: 'POST', body: JSON.stringify(payload) });
  },

  async getNotifications(): Promise<PortalNotification[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .order('is_read', { ascending: true })
        .order('created_at', { ascending: false })
        .limit(40);
      if (error) throw new Error(error.message);
      return (data || []) as PortalNotification[];
    }
    return apiFetch<PortalNotification[]>('/api/notifications');
  },

  async markNotificationRead(id: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      await supabase.from('notifications').update({ is_read: true }).eq('id', id);
      return;
    }
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
  },

  async postAnnouncement(payload: { title: string; message: string; team_id?: string }): Promise<{ id: string; recipients: number }> {
    return apiFetch('/api/announcements', { method: 'POST', body: JSON.stringify(payload) });
  },

  async getPendingAnnouncements(): Promise<Announcement[]> {
    return apiFetch<Announcement[]>('/api/announcements/pending');
  },

  async getActiveAnnouncements(): Promise<Announcement[]> {
    return apiFetch<Announcement[]>('/api/announcements/active');
  },

  async markLeadsExported(leadIds: string[]): Promise<{ updated: number }> {
    return apiFetch<{ updated: number }>('/api/leads/mark-exported', {
      method: 'POST',
      body: JSON.stringify({ leadIds }),
    });
  },

  async importClientFeedback(rows: ClientFeedbackRow[]): Promise<ClientFeedbackImportResult> {
    return apiFetch<ClientFeedbackImportResult>('/api/leads/import-feedback', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    });
  },

  async ackAnnouncement(id: string): Promise<void> {
    await apiFetch(`/api/announcements/${id}/ack`, { method: 'POST' });
  },

  async markAllNotificationsRead(): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const user = await this.getCurrentUser();
      await supabase.from('notifications').update({ is_read: true }).eq('user_id', user.id);
      return;
    }
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
  },

  async getAnalytics(period: 'daily' | 'weekly' | 'monthly' | 'all' = 'monthly', teamId = 'all'): Promise<AnalyticsResponse> {
    if (isSupabaseConfigured && supabase) {
      const [leads, teams, users, followUps] = await Promise.all([
        this.getLeads({ teamId }),
        this.getTeams(),
        this.getUsers(),
        this.getFollowUps(),
      ]);
      const totalLeads = leads.length;
      const assignedLeads = leads.filter((l) => Boolean(l.assigned_to)).length;
      const pendingCalls = leads.filter((l) => ['New Lead', 'Not Reachable', 'Follow-up'].includes(l.status)).length;
      const interviews = leads.filter((l) => l.status === 'Interview Scheduled').length;
      const conversions = leads.filter((l) => ['Selected', 'Offer Released', 'Joined'].includes(l.status)).length;
      const joined = leads.filter((l) => l.status === 'Joined').length;
      const rejected = leads.filter((l) => l.status === 'Rejected').length;
      const conversionRate = totalLeads > 0 ? Number(((conversions / totalLeads) * 100).toFixed(1)) : 0;

      const statusMap = new Map<string, number>();
      leads.forEach((l) => statusMap.set(l.status, (statusMap.get(l.status) || 0) + 1));

      const teamPerformance: TeamPerformance[] = teams.map((t) => {
        const tl = leads.filter((l) => l.team_id === t.id);
        const conv = tl.filter((l) => ['Selected', 'Offer Released', 'Joined'].includes(l.status)).length;
        return {
          teamId: t.id,
          teamName: t.name,
          region: t.region,
          leadName: t.lead_name || 'Unassigned',
          dailyTarget: t.daily_target,
          recruiterCount: users.filter((u) => u.team_id === t.id && u.role === 'recruiter' && u.is_active).length,
          totalLeads: tl.length,
          assignedLeads: tl.filter((l) => Boolean(l.assigned_to)).length,
          pendingCalls: tl.filter((l) => ['New Lead', 'Not Reachable', 'Follow-up'].includes(l.status)).length,
          interviews: tl.filter((l) => l.status === 'Interview Scheduled').length,
          conversions: conv,
          joined: tl.filter((l) => l.status === 'Joined').length,
          conversionRate: tl.length > 0 ? Number(((conv / tl.length) * 100).toFixed(1)) : 0,
        };
      });

      const recruiterPerformance: RecruiterPerformance[] = users
        .filter((u) => u.role === 'recruiter')
        .map((r) => {
          const rl = leads.filter((l) => l.assigned_to === r.id);
          const conv = rl.filter((l) => ['Selected', 'Offer Released', 'Joined'].includes(l.status)).length;
          return {
            recruiterId: r.id,
            fullName: r.full_name,
            email: r.email,
            teamId: r.team_id,
            teamName: r.team_name || 'Unassigned',
            languages: r.languages,
            isActive: r.is_active,
            dailyTarget: r.daily_target,
            assignedCount: rl.length,
            contactedCount: rl.filter((l) => l.status !== 'New Lead').length,
            pendingCalls: rl.filter((l) => ['New Lead', 'Not Reachable', 'Follow-up'].includes(l.status)).length,
            followUpsDue: followUps.filter((f) => f.recruiter_id === r.id && !f.is_completed).length,
            interviews: rl.filter((l) => l.status === 'Interview Scheduled').length,
            conversions: conv,
            joined: rl.filter((l) => l.status === 'Joined').length,
            conversionRate: rl.length > 0 ? Number(((conv / rl.length) * 100).toFixed(1)) : 0,
          };
        });

      return {
        metrics: {
          totalLeads,
          assignedLeads,
          unassignedLeads: totalLeads - assignedLeads,
          pendingCalls,
          interviews,
          conversions,
          joined,
          rejected,
          conversionRate,
        },
        statusBreakdown: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
        trendSeries: [],
        teamPerformance,
        recruiterPerformance,
      };
    }

    const qs = new URLSearchParams({ period, teamId });
    return apiFetch<AnalyticsResponse>(`/api/analytics/summary?${qs.toString()}`);
  },

  async getAdminExportLeads(): Promise<CandidateLead[]> {
    if (isSupabaseConfigured && supabase) {
      return this.getLeads({});
    }
    const res = await apiFetch<{ leads: CandidateLead[] }>('/api/reports/export-data');
    return res.leads;
  },

  async getAuditLogs(): Promise<AuditLog[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw new Error(error.message);
      return (data || []) as AuditLog[];
    }
    return apiFetch<AuditLog[]>('/api/audit-logs');
  },
};
