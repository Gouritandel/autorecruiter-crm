const isSupabaseConfigured = false;
const supabase = null;
const SESSION_KEY = 'nt_portal_session_v1';
const API_BASE_URL = (import.meta.env.VITE_API_URL || '').trim().replace(/\/$/, '');
function apiUrl(path) {
    return `${API_BASE_URL}${path}`;
}
function getStoredToken() {
    try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        if (!raw)
            return '';
        const parsed = JSON.parse(raw);
        return parsed.token || '';
    }
    catch {
        return '';
    }
}
async function apiFetch(path, init = {}) {
    const token = getStoredToken();
    const headers = new Headers(init.headers || {});
    headers.set('Content-Type', 'application/json');
    if (token)
        headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(apiUrl(path), { ...init, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
}
function normalizePhoneClient(raw) {
    const digits = String(raw || '').replace(/[^0-9]/g, '');
    if (digits.length === 12 && digits.startsWith('91'))
        return digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0'))
        return digits.slice(1);
    return digits;
}
export const portalApi = {
    getMode() {
        return 'local-mysql';
    },
    saveSession(session) {
        if (!session) {
            sessionStorage.removeItem(SESSION_KEY);
        }
        else {
            sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
        }
    },
    loadStoredSession() {
        try {
            const raw = sessionStorage.getItem(SESSION_KEY);
            if (!raw)
                return null;
            const parsed = JSON.parse(raw);
            if (!parsed.token || Date.now() > parsed.expiresAt) {
                sessionStorage.removeItem(SESSION_KEY);
                return null;
            }
            return parsed;
        }
        catch {
            return null;
        }
    },
    async getSetupStatus() {
        if (isSupabaseConfigured) {
            return { needsInitialSetup: false };
        }
        return apiFetch('/api/auth/setup-status');
    },
    async setupInitialAdmin(payload) {
        const res = await apiFetch('/api/auth/setup-admin', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
        this.saveSession(res);
        return res;
    },
    async login(email, password) {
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
            const session = {
                user: {
                    ...profile,
                    team_name: profile.teams?.name,
                },
                token: data.session.access_token,
                expiresAt: (data.session.expires_at || Math.floor(Date.now() / 1000) + 3600) * 1000,
                mode: 'supabase',
            };
            this.saveSession(session);
            return session;
        }
        const res = await apiFetch('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password }),
        });
        this.saveSession(res);
        return res;
    },
    async logout(reason = 'manual') {
        try {
            if (isSupabaseConfigured && supabase) {
                await supabase.auth.signOut();
            }
            else if (getStoredToken()) {
                await apiFetch('/api/auth/logout', { method: 'POST', body: JSON.stringify({ reason }) });
            }
        }
        catch {
            // Ignore network errors on logout
        }
        finally {
            this.saveSession(null);
        }
    },
    async getWorkSessions(params) {
        if (isSupabaseConfigured && supabase) {
            return { sessions: [], summary: [], totals: { totalSessions: 0, activeNow: 0, totalSeconds: 0, uniqueFreelancers: 0 } };
        }
        const qs = new URLSearchParams();
        if (params?.period)
            qs.set('period', params.period);
        if (params?.teamId)
            qs.set('teamId', params.teamId);
        if (params?.recruiterId)
            qs.set('recruiterId', params.recruiterId);
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        return apiFetch(`/api/work-sessions${suffix}`);
    },
    async getCurrentUser() {
        if (isSupabaseConfigured && supabase) {
            const { data: authData } = await supabase.auth.getUser();
            if (!authData.user)
                throw new Error('Not authenticated');
            const { data, error } = await supabase
                .from('profiles')
                .select('*, teams:team_id(name)')
                .eq('id', authData.user.id)
                .single();
            if (error || !data)
                throw new Error(error?.message || 'Profile missing');
            return { ...data, team_name: data.teams?.name };
        }
        const res = await apiFetch('/api/auth/me');
        return res.user;
    },
    async changePassword(currentPassword, newPassword) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase.auth.updateUser({ password: newPassword });
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch('/api/auth/change-password', {
            method: 'POST',
            body: JSON.stringify({ currentPassword, newPassword }),
        });
    },
    async getTeams() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase.from('teams').select('*, lead:lead_id(full_name)').order('name');
            if (error)
                throw new Error(error.message);
            return (data || []).map((t) => ({ ...t, lead_name: t.lead?.full_name }));
        }
        return apiFetch('/api/teams');
    },
    async getTransferTeams() {
        return apiFetch('/api/teams/transfer-targets');
    },
    async createTeam(payload) {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase.from('teams').insert(payload).select('id').single();
            if (error)
                throw new Error(error.message);
            if (payload.lead_id) {
                const { error: profileError } = await supabase
                    .from('profiles')
                    .update({ team_id: data.id })
                    .eq('id', payload.lead_id);
                if (profileError)
                    throw new Error(profileError.message);
            }
            return data;
        }
        return apiFetch('/api/teams', { method: 'POST', body: JSON.stringify(payload) });
    },
    async updateTeam(id, payload) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase.from('teams').update(payload).eq('id', id);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch(`/api/teams/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    async getUsers() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase.from('profiles').select('*, teams:team_id(name)').order('full_name');
            if (error)
                throw new Error(error.message);
            return (data || []).map((u) => ({ ...u, team_name: u.teams?.name }));
        }
        return apiFetch('/api/users');
    },
    async createUser(payload) {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase.auth.signUp({ email: payload.email, password: payload.password });
            if (error || !data.user)
                throw new Error(error?.message || 'Unable to create auth user');
            const { error: profErr } = await supabase.from('profiles').insert({
                id: data.user.id,
                full_name: payload.full_name,
                email: payload.email,
                phone: payload.phone,
                role: payload.role,
                team_id: payload.team_id,
                languages: payload.languages,
                city: payload.city || '',
                region: payload.region || '',
                daily_target: payload.daily_target,
                weekly_target: payload.daily_target * 5,
                monthly_target: payload.daily_target * 20,
            });
            if (profErr)
                throw new Error(profErr.message);
            return { id: data.user.id };
        }
        return apiFetch('/api/users', { method: 'POST', body: JSON.stringify(payload) });
    },
    async updateUser(id, payload) {
        if (isSupabaseConfigured && supabase) {
            const { new_password: _np, team_ids: teamIds, ...rest } = payload;
            if (teamIds) {
                if (teamIds.length > 0) {
                    const { data: selectedTeams, error: validationError } = await supabase
                        .from('teams')
                        .select('id')
                        .in('id', teamIds);
                    if (validationError)
                        throw new Error(validationError.message);
                    if ((selectedTeams || []).length !== teamIds.length) {
                        throw new Error('One or more selected teams do not exist or are not accessible.');
                    }
                }
                const { error: clearError } = await supabase.from('teams').update({ lead_id: null }).eq('lead_id', id);
                if (clearError)
                    throw new Error(clearError.message);
                if (teamIds.length > 0) {
                    const { error: assignError } = await supabase
                        .from('teams')
                        .update({ lead_id: id })
                        .in('id', teamIds);
                    if (assignError)
                        throw new Error(assignError.message);
                }
            }
            const { error } = await supabase.from('profiles').update(rest).eq('id', id);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch(`/api/users/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    async getClients() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase.from('client_companies').select('*').order('name');
            if (error)
                throw new Error(error.message);
            return (data || []);
        }
        return apiFetch('/api/clients');
    },
    async createClient(payload) {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase.from('client_companies').insert(payload).select('id').single();
            if (error)
                throw new Error(error.message);
            return data;
        }
        return apiFetch('/api/clients', { method: 'POST', body: JSON.stringify(payload) });
    },
    async getJobs() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase
                .from('job_openings')
                .select('*, client:client_id(name)')
                .order('created_at', { ascending: false });
            if (error)
                throw new Error(error.message);
            return (data || []).map((j) => ({ ...j, client_name: j.client?.name }));
        }
        return apiFetch('/api/jobs');
    },
    async createJob(payload) {
        if (isSupabaseConfigured && supabase) {
            const { team_id: teamId, ...jobPayload } = payload;
            const jobCode = jobPayload.job_code.trim().toUpperCase();
            if (!jobCode)
                throw new Error('Job ID is required');
            let clientId = payload.client_id;
            if (teamId) {
                const { data: team, error: teamError } = await supabase
                    .from('teams')
                    .select('client_id')
                    .eq('id', teamId)
                    .single();
                if (teamError)
                    throw new Error(teamError.message);
                if (!team.client_id)
                    throw new Error('This team is not linked to a client company.');
                clientId = team.client_id;
            }
            const { data, error } = await supabase
                .from('job_openings')
                .insert({ ...jobPayload, job_code: jobCode, client_id: clientId })
                .select('id, job_code')
                .single();
            if (error)
                throw new Error(error.message);
            return data;
        }
        return apiFetch('/api/jobs', { method: 'POST', body: JSON.stringify(payload) });
    },
    async updateJob(id, payload) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase.from('job_openings').update(payload).eq('id', id);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch(`/api/jobs/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    async deleteJob(id) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase.from('job_openings').delete().eq('id', id);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch(`/api/jobs/${id}`, { method: 'DELETE' });
    },
    async getPoolRecruiters() {
        return apiFetch('/api/pool/recruiters');
    },
    async getPoolRecruiterRequestCounts() {
        return apiFetch('/api/pool/recruiters/request-counts');
    },
    async requestPoolRecruiters(jobOpeningId, teamId, count) {
        return apiFetch('/api/pool/recruiters/request', {
            method: 'POST',
            body: JSON.stringify({ job_opening_id: jobOpeningId, team_id: teamId, count }),
        });
    },
    async releasePoolRecruiter(recruiterId) {
        return apiFetch('/api/pool/recruiters/release', {
            method: 'POST',
            body: JSON.stringify({ recruiterId }),
        });
    },
    async reassignPoolRecruiter(recruiterId, jobOpeningId, teamId) {
        return apiFetch('/api/pool/recruiters/reassign', {
            method: 'POST',
            body: JSON.stringify({ recruiterId, job_opening_id: jobOpeningId, team_id: teamId }),
        });
    },
    async getPoolCandidates(filters = {}) {
        const params = new URLSearchParams();
        if (filters.language)
            params.set('language', filters.language);
        if (filters.city)
            params.set('city', filters.city);
        if (filters.region)
            params.set('region', filters.region);
        if (filters.search)
            params.set('search', filters.search);
        const qs = params.toString();
        return apiFetch(`/api/pool/candidates${qs ? `?${qs}` : ''}`);
    },
    async uploadPoolCandidates(rows, sourceBatch, consentGiven = true) {
        return apiFetch('/api/pool/candidates/upload', {
            method: 'POST',
            body: JSON.stringify({ rows, sourceBatch, consentGiven }),
        });
    },
    async deletePoolCandidate(id) {
        await apiFetch(`/api/pool/candidates/${id}`, { method: 'DELETE' });
    },
    async requestLeadBatch() {
        return apiFetch('/api/leads/request-batch', { method: 'POST' });
    },
    async getLeads(filters = {}) {
        if (isSupabaseConfigured && supabase) {
            let q = supabase
                .from('candidate_leads')
                .select('*, team:team_id(name), assignee:assigned_to(full_name), job:job_opening_id(title, job_code)')
                .order('updated_at', { ascending: false });
            if (filters.teamId && filters.teamId !== 'all')
                q = q.eq('team_id', filters.teamId);
            if (filters.status && filters.status !== 'all')
                q = q.eq('status', filters.status);
            if (filters.classification && filters.classification !== 'all')
                q = q.eq('classification', filters.classification);
            if (filters.language && filters.language !== 'all')
                q = q.ilike('preferred_language', filters.language);
            if (filters.assignedTo === 'unassigned')
                q = q.is('assigned_to', null);
            else if (filters.assignedTo && filters.assignedTo !== 'all')
                q = q.eq('assigned_to', filters.assignedTo);
            if (filters.search) {
                const s = filters.search.trim();
                q = q.or(`full_name.ilike.%${s}%,phone.ilike.%${s}%,city.ilike.%${s}%,preferred_language.ilike.%${s}%`);
            }
            const { data, error } = await q;
            if (error)
                throw new Error(error.message);
            return (data || []).map((l) => ({
                ...l,
                team_name: l.team?.name,
                assigned_to_name: l.assignee?.full_name,
                job_title: l.job?.title,
                job_code: l.job?.job_code,
                area: String(l.region || ''),
            }));
        }
        const qs = new URLSearchParams();
        Object.entries(filters).forEach(([k, v]) => {
            if (v)
                qs.set(k, v);
        });
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        return apiFetch(`/api/leads${suffix}`);
    },
    async getLeadDetails(id) {
        if (isSupabaseConfigured && supabase) {
            const [{ data: lead, error }, { data: history }, { data: remarks }, { data: followUps }] = await Promise.all([
                supabase.from('candidate_leads').select('*, team:team_id(name), assignee:assigned_to(full_name), job:job_opening_id(title, job_code)').eq('id', id).single(),
                supabase.from('lead_status_history').select('*').eq('lead_id', id).order('changed_at', { ascending: false }),
                supabase.from('lead_remarks').select('*').eq('lead_id', id).order('created_at', { ascending: false }),
                supabase.from('follow_ups').select('*').eq('lead_id', id).order('scheduled_at', { ascending: false }),
            ]);
            if (error || !lead)
                throw new Error(error?.message || 'Lead not found');
            return {
                lead: {
                    ...lead,
                    team_name: lead.team?.name,
                    assigned_to_name: lead.assignee?.full_name,
                    job_title: lead.job?.title,
                    job_code: lead.job?.job_code,
                    area: String(lead.region || ''),
                },
                history: (history || []),
                remarks: (remarks || []),
                followUps: (followUps || []),
            };
        }
        return apiFetch(`/api/leads/${id}/details`);
    },
    async checkDuplicatePhones(phones) {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase.rpc('detect_duplicate_phones', { p_phones: phones });
            if (error)
                throw new Error(error.message);
            return (data || []);
        }
        return apiFetch('/api/leads/check-duplicates', {
            method: 'POST',
            body: JSON.stringify({ phones }),
        });
    },
    async bulkImportLeads(payload) {
        if (isSupabaseConfigured && supabase) {
            const existing = await this.checkDuplicatePhones(payload.rows.map((r) => r.phone));
            const dupMap = new Map(existing.map((d) => [d.normalized_phone, d.existing_name]));
            const seen = new Set();
            const toInsert = [];
            const duplicateDetails = [];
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
            if (error)
                throw new Error(error.message);
            return {
                insertedCount: data?.length || 0,
                duplicateCount: duplicateDetails.length,
                invalidCount,
                insertedIds: (data || []).map((d) => d.id),
                duplicateDetails,
            };
        }
        return apiFetch('/api/leads/bulk-import', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },
    async getCirculationTargets() {
        return apiFetch('/api/teams/circulation-targets');
    },
    async getSlot2Pool(scope = 'all') {
        return apiFetch(`/api/leads/slot2-pool?scope=${scope}`);
    },
    async getCirculations() {
        return apiFetch('/api/leads/circulations');
    },
    async circulateSlot2Leads(leadIds, toTeamId) {
        return apiFetch('/api/leads/circulate', {
            method: 'POST',
            body: JSON.stringify({ leadIds, toTeamId }),
        });
    },
    async recycleExpiredLeads(teamId) {
        return apiFetch('/api/leads/recycle-expired', {
            method: 'POST',
            body: JSON.stringify({ teamId }),
        });
    },
    async submitSlot3Referral(payload) {
        return apiFetch('/api/leads/referral', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },
    async downloadLeadResume(leadId) {
        const token = getStoredToken();
        const headers = {};
        if (token)
            headers.Authorization = `Bearer ${token}`;
        const res = await fetch(apiUrl(`/api/leads/${leadId}/resume`), { headers });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `Download failed (${res.status})`);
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
    async getFreelancerWorkspace() {
        return apiFetch('/api/freelancer/workspace');
    },
    async getSharedPool(filters = {}) {
        if (isSupabaseConfigured)
            return [];
        const qs = new URLSearchParams();
        Object.entries(filters).forEach(([k, v]) => {
            if (v && v !== 'all')
                qs.set(k, v);
        });
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        return apiFetch(`/api/leads/shared-pool${suffix}`);
    },
    async claimSharedLead(leadId) {
        return apiFetch(`/api/leads/${leadId}/claim`, { method: 'POST' });
    },
    async requestMoreLeads(count = 5, note = '') {
        return apiFetch('/api/leads/request-more', {
            method: 'POST',
            body: JSON.stringify({ count, note }),
        });
    },
    async getLeadRequests() {
        return apiFetch('/api/lead-requests');
    },
    async decideLeadRequest(id, decision) {
        return apiFetch(`/api/lead-requests/${id}/decision`, {
            method: 'PATCH',
            body: JSON.stringify({ decision }),
        });
    },
    async decideReferral(leadId, decision) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase
                .from('candidate_leads')
                .update({ referral_status: decision === 'approve' ? 'approved' : 'rejected' })
                .eq('id', leadId);
            if (error)
                throw new Error(error.message);
            return { ok: true, referral_status: decision === 'approve' ? 'approved' : 'rejected' };
        }
        return apiFetch(`/api/leads/${leadId}/referral-decision`, {
            method: 'PATCH',
            body: JSON.stringify({ decision }),
        });
    },
    async transferLead(leadId, toTeamId, note = '') {
        return apiFetch(`/api/leads/${leadId}/transfer`, {
            method: 'POST',
            body: JSON.stringify({ toTeamId, note }),
        });
    },
    async getLeadTransfers() {
        return apiFetch('/api/lead-transfers');
    },
    async decideLeadTransfer(id, decision) {
        return apiFetch(`/api/lead-transfers/${id}/decision`, {
            method: 'PATCH',
            body: JSON.stringify({ decision }),
        });
    },
    async getAnnouncements() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase
                .from('announcements')
                .select('*')
                .eq('is_active', true)
                .order('created_at', { ascending: false })
                .limit(50);
            if (error)
                throw new Error(error.message);
            return (data || []);
        }
        return apiFetch('/api/announcements');
    },
    async createAnnouncement(payload) {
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
            if (error)
                throw new Error(error.message);
            return data;
        }
        return apiFetch('/api/announcements', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },
    async setAnnouncementActive(id, isActive) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase.from('announcements').update({ is_active: isActive }).eq('id', id);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch(`/api/announcements/${id}`, {
            method: 'PATCH',
            body: JSON.stringify({ is_active: isActive }),
        });
    },
    async deleteAnnouncement(id) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase.from('announcements').delete().eq('id', id);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch(`/api/announcements/${id}`, { method: 'DELETE' });
    },
    async getSettings() {
        return apiFetch('/api/settings');
    },
    async updateSettings(payload) {
        return apiFetch('/api/settings', {
            method: 'PATCH',
            body: JSON.stringify(payload),
        });
    },
    async getEarnings() {
        return apiFetch('/api/earnings');
    },
    async getPayoutRequests() {
        return apiFetch('/api/payout-requests');
    },
    async getPayoutDetails() {
        return apiFetch('/api/payout-details');
    },
    async updatePayoutDetails(payload) {
        return apiFetch('/api/payout-details', {
            method: 'PUT',
            body: JSON.stringify(payload),
        });
    },
    async previewPayout(amount) {
        return apiFetch(`/api/payout-requests/preview/${encodeURIComponent(amount)}`);
    },
    async createPayoutRequest(payload) {
        return apiFetch('/api/payout-requests', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },
    async updatePayoutRequest(id, payload) {
        return apiFetch(`/api/payout-requests/${id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
        });
    },
    async downloadPayoutDocument(id, type) {
        const token = getStoredToken();
        const res = await fetch(apiUrl(`/api/payout-requests/${id}/document/${type}`), {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) throw new Error('Unable to download document');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${type}-${id}.pdf`;
        link.click();
        URL.revokeObjectURL(url);
    },
    async verifyEarning(id, payload) {
        await apiFetch(`/api/earnings/${id}/verify`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
        });
    },
    async getEarningsInsights() {
        return apiFetch('/api/earnings/insights');
    },
    async revealLeadContact(leadId) {
        return apiFetch(`/api/leads/${leadId}/reveal-contact`, { method: 'POST' });
    },
    async reportSecurityEvent(eventType, detail) {
        try {
            await apiFetch('/api/security/client-event', {
                method: 'POST',
                body: JSON.stringify({ event_type: eventType, ...(detail || {}) }),
            });
        }
        catch {
            // Security telemetry must never break the UI
        }
    },
    async getSecurityOverview() {
        return apiFetch('/api/admin/security/overview');
    },
    async setExportPermission(userId, canExport) {
        await apiFetch(`/api/admin/users/${userId}/export-permission`, {
            method: 'PATCH',
            body: JSON.stringify({ can_export: canExport }),
        });
    },
    async assignLeadsManually(leadIds, recruiterId) {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase
                .from('candidate_leads')
                .update({ assigned_to: recruiterId })
                .in('id', leadIds)
                .select('id');
            if (error)
                throw new Error(error.message);
            return { updatedCount: data?.length || 0 };
        }
        return apiFetch('/api/leads/assign', {
            method: 'POST',
            body: JSON.stringify({ leadIds, recruiterId }),
        });
    },
    async updateLeadStatus(leadId, payload) {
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
            if (error)
                throw new Error(error.message);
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
    async logClickToCall(leadId) {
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
        return apiFetch(`/api/leads/${leadId}/click-to-call`, { method: 'POST' });
    },
    async deleteLead(leadId) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase.from('candidate_leads').delete().eq('id', leadId);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch(`/api/leads/${leadId}`, { method: 'DELETE' });
    },
    async getFollowUps() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase
                .from('follow_ups')
                .select('*, lead:lead_id(full_name, phone, preferred_language), recruiter:recruiter_id(full_name)')
                .order('is_completed', { ascending: true })
                .order('scheduled_at', { ascending: true });
            if (error)
                throw new Error(error.message);
            return (data || []).map((f) => ({
                ...f,
                lead_name: f.lead?.full_name,
                lead_phone: f.lead?.phone,
                lead_language: f.lead?.preferred_language,
                recruiter_name: f.recruiter?.full_name,
            }));
        }
        return apiFetch('/api/follow-ups');
    },
    async getTeamActivity() {
        return apiFetch('/api/team-activity');
    },
    async completeFollowUp(id) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase
                .from('follow_ups')
                .update({ is_completed: true, completed_at: new Date().toISOString() })
                .eq('id', id);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch(`/api/follow-ups/${id}/complete`, { method: 'PATCH' });
    },
    async getTargets() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase
                .from('recruitment_targets')
                .select('*, team:team_id(name), recruiter:recruiter_id(full_name)')
                .order('updated_at', { ascending: false });
            if (error)
                throw new Error(error.message);
            return (data || []).map((t) => ({
                ...t,
                team_name: t.team?.name,
                recruiter_name: t.recruiter?.full_name,
            }));
        }
        return apiFetch('/api/targets');
    },
    async saveTarget(payload) {
        if (isSupabaseConfigured && supabase) {
            const { error } = await supabase.from('recruitment_targets').insert(payload);
            if (error)
                throw new Error(error.message);
            return;
        }
        await apiFetch('/api/targets', { method: 'POST', body: JSON.stringify(payload) });
    },
    async getNotifications() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase
                .from('notifications')
                .select('*')
                .order('is_read', { ascending: true })
                .order('created_at', { ascending: false })
                .limit(40);
            if (error)
                throw new Error(error.message);
            return (data || []);
        }
        return apiFetch('/api/notifications');
    },
    async markNotificationRead(id) {
        if (isSupabaseConfigured && supabase) {
            await supabase.from('notifications').update({ is_read: true }).eq('id', id);
            return;
        }
        await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    },
    async postAnnouncement(payload) {
        return apiFetch('/api/announcements', { method: 'POST', body: JSON.stringify(payload) });
    },
    async getPendingAnnouncements() {
        return apiFetch('/api/announcements/pending');
    },
    async getActiveAnnouncements() {
        return apiFetch('/api/announcements/active');
    },
    async markLeadsExported(leadIds) {
        return apiFetch('/api/leads/mark-exported', {
            method: 'POST',
            body: JSON.stringify({ leadIds }),
        });
    },
    async importClientFeedback(rows) {
        return apiFetch('/api/leads/import-feedback', {
            method: 'POST',
            body: JSON.stringify({ rows }),
        });
    },
    async ackAnnouncement(id) {
        await apiFetch(`/api/announcements/${id}/ack`, { method: 'POST' });
    },
    async markAllNotificationsRead() {
        if (isSupabaseConfigured && supabase) {
            const user = await this.getCurrentUser();
            await supabase.from('notifications').update({ is_read: true }).eq('user_id', user.id);
            return;
        }
        await apiFetch('/api/notifications/read-all', { method: 'POST' });
    },
    async getAnalytics(period = 'monthly', teamId = 'all') {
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
            const statusMap = new Map();
            leads.forEach((l) => statusMap.set(l.status, (statusMap.get(l.status) || 0) + 1));
            const teamPerformance = teams.map((t) => {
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
            const recruiterPerformance = users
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
        return apiFetch(`/api/analytics/summary?${qs.toString()}`);
    },
    async getAdminExportLeads() {
        if (isSupabaseConfigured && supabase) {
            return this.getLeads({});
        }
        const res = await apiFetch('/api/reports/export-data');
        return res.leads;
    },
    async getAuditLogs() {
        if (isSupabaseConfigured && supabase) {
            const { data, error } = await supabase
                .from('audit_logs')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(200);
            if (error)
                throw new Error(error.message);
            return (data || []);
        }
        return apiFetch('/api/audit-logs');
    },
};
