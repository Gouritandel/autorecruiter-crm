export type UserRole = 'admin' | 'team_lead' | 'recruiter';

export const LEAD_STATUSES = [
  'New Lead',
  'Contacted',
  'Not Reachable',
  'Interested',
  'Not Interested',
  'Follow-up',
  'Interview Scheduled',
  'Submitted to Client',
  'Selected',
  'Offer Released',
  'Joined',
  'Rejected',
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export type LeadSlot = 'unclassified' | 'slot1_yes' | 'slot2_reason' | 'slot3_referral';
export type LeadClassification = 'unclassified' | 'interested' | 'pending' | 'rejected';
export type LeadKind = 'team' | 'shared_pool' | 'self_referral' | 'cross_team';
export type IncentiveType = 'regular' | 'shared_pool' | 'self_referral' | 'cross_team_origin' | 'cross_team_converting' | 'login_bonus';
export type IncentiveStatus = 'pending' | 'eligible' | 'approved' | 'paid';

export const SLOT_LABELS: Record<LeadSlot, string> = {
  unclassified: 'Pending Classification',
  slot1_yes: 'Slot 1 • Confirmed Yes (₹500)',
  slot2_reason: 'Slot 2 • Reason Noted (Circulate)',
  slot3_referral: 'Slot 3 • Recruiter Referral (₹1,000)',
};

export const CLASSIFICATION_LABELS: Record<LeadClassification, string> = {
  unclassified: 'Unclassified',
  interested: 'Interested',
  pending: 'Pending',
  rejected: 'Rejected',
};

export const CONVERSION_STATUSES: LeadStatus[] = ['Selected', 'Offer Released', 'Joined'];
export const PENDING_CALL_STATUSES: LeadStatus[] = ['New Lead', 'Not Reachable', 'Follow-up'];

export interface Team {
  id: string;
  name: string;
  region: string;
  description: string;
  lead_id: string | null;
  lead_name?: string;
  lead_phone?: string | null;
  lead_email?: string | null;
  client_id: string | null;
  client_name?: string;
  job_opening_id: string | null;
  job_title?: string;
  daily_recruiter_quota: number;
  carryover_days: number;
  daily_target: number;
  resume_required?: boolean;
  is_active: boolean;
  created_at: string;
}

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  role: UserRole;
  team_id: string | null;
  team_name?: string;
  languages: string[];
  region?: string;
  daily_target: number;
  weekly_target: number;
  monthly_target: number;
  notice_period_days: number;
  notice_start_date: string;
  is_active: boolean;
  can_export_data?: boolean;
  last_active_at: string | null;
  created_at: string;
}

export interface ClientCompany {
  id: string;
  name: string;
  industry: string;
  contact_person: string;
  contact_email: string;
  contact_phone: string;
  city: string;
  is_active: boolean;
  created_at: string;
}

export interface JobOpening {
  id: string;
  client_id: string;
  client_name?: string;
  title: string;
  department: string;
  city: string;
  required_languages: string[];
  min_education: string;
  salary_range: string;
  description?: string;
  positions_total: number;
  positions_filled: number;
  status: 'open' | 'paused' | 'closed';
  created_at: string;
}

export interface CandidateLead {
  id: string;
  full_name: string;
  phone: string;
  normalized_phone: string;
  email: string;
  education: string;
  city: string;
  preferred_language: string;
  status: LeadStatus;
  slot: LeadSlot;
  slot2_reason: string;
  referred_by: string | null;
  referred_by_name?: string;
  team_id: string | null;
  team_name?: string;
  client_id: string | null;
  client_name?: string;
  assigned_to: string | null;
  assigned_to_name?: string;
  job_opening_id: string | null;
  job_title?: string;
  job_description?: string;
  job_city?: string;
  job_department?: string;
  job_salary_range?: string;
  job_min_education?: string;
  job_required_languages?: string[];
  job_positions_open?: number;
  source_batch: string;
  last_remark: string;
  last_contacted_at: string | null;
  next_follow_up_at: string | null;
  assigned_at: string | null;
  carryover_expires_at: string | null;
  circulation_count: number;
  joined_company_at: string | null;
  vesting_days_required: number;
  occupation: string;
  job_preference: string;
  region: string;
  consent_given: boolean;
  do_not_contact: boolean;
  rejection_reason: string;
  classification: LeadClassification;
  pending_since: string | null;
  processed_at: string | null;
  batch_number: number;
  batch_unlocked: boolean;
  is_shared_pool: boolean;
  pool_claimed_at: string | null;
  origin_team_id: string | null;
  origin_client_id: string | null;
  lead_kind: LeadKind;
  referral_status?: 'pending' | 'approved' | 'rejected';
  interview_at: string | null;
  interview_note: string;
  interview_status: string;
  resume_file?: string;
  resume_name?: string;
  client_exported_at?: string | null;
  call_count?: number;
  created_at: string;
  updated_at: string;
}

export interface RecruiterEarning {
  id: string;
  recruiter_id: string;
  recruiter_name?: string;
  recruiter_notice_days?: number;
  recruiter_notice_elapsed_days?: number;
  lead_id: string;
  lead_name?: string;
  referred_by_name?: string | null;
  client_id: string | null;
  client_name?: string;
  job_opening_id: string | null;
  job_title?: string;
  incentive_type: IncentiveType;
  conversion_type?: 'normal' | 'referral';
  amount: number;
  candidate_joined_at: string;
  vesting_days_required: number;
  candidate_days_worked?: number;
  recruiter_notice_completed: boolean;
  candidate_tenure_completed: boolean;
  status: IncentiveStatus | 'pending_vesting';
  approved_at?: string | null;
  paid_at: string | null;
  notes: string;
  created_at: string;
}

export interface Announcement {
  id: string;
  title: string;
  message: string;
  audience: 'all' | 'team_lead' | 'recruiter' | 'team';
  team_id: string | null;
  team_name?: string | null;
  created_by: string | null;
  created_by_name: string;
  created_by_role: string;
  is_active: boolean;
  created_at: string;
  can_manage?: boolean;
  audience_size?: number;
  acked_count?: number;
}

export interface LeadCirculation {
  id: string;
  lead_id: string;
  lead_name?: string;
  from_team_name?: string;
  from_client_name?: string;
  to_team_name?: string;
  to_client_name?: string;
  reason_summary: string;
  circulated_by_name: string;
  circulated_at: string;
}

export interface LeadStatusHistory {
  id: string;
  lead_id: string;
  old_status: string | null;
  new_status: string;
  remark: string;
  changed_by: string | null;
  changed_by_name: string;
  changed_at: string;
}

export interface LeadRemark {
  id: string;
  lead_id: string;
  author_id: string | null;
  author_name: string;
  call_outcome: string;
  remark: string;
  created_at: string;
}

export interface FollowUp {
  id: string;
  lead_id: string;
  lead_name?: string;
  lead_phone?: string;
  lead_language?: string;
  recruiter_id: string;
  recruiter_name?: string;
  scheduled_at: string;
  note: string;
  is_completed: boolean;
  completed_at: string | null;
  created_at: string;
}

export interface TeamActivityItem {
  id: string;
  kind: 'status' | 'remark';
  lead_id: string;
  lead_name: string;
  lead_status: string;
  actor: string;
  source: string;
  title: string;
  detail: string;
  at: string;
}

export interface ClientFeedbackRow {
  name: string;
  phone: string;
  status: string;
  remark: string;
}

export interface ClientFeedbackImportResult {
  updated: number;
  skipped: number;
  unmatched: string[];
}

export interface RecruitmentTarget {
  id: string;
  scope: 'global' | 'team' | 'recruiter';
  team_id: string | null;
  team_name?: string;
  recruiter_id: string | null;
  recruiter_name?: string;
  period: 'daily' | 'weekly' | 'monthly';
  calls_target: number;
  conversions_target: number;
  joined_target: number;
  effective_date: string;
  updated_at: string;
}

export interface PortalNotification {
  id: string;
  user_id: string;
  type: 'lead_assigned' | 'follow_up' | 'target' | 'system';
  title: string;
  message: string;
  lead_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface WorkSession {
  id: string;
  recruiter_id: string;
  recruiter_name: string;
  recruiter_email: string;
  team_id: string | null;
  team_name: string;
  work_date: string;
  login_at: string;
  logout_at: string | null;
  last_seen_at: string;
  duration_seconds: number;
  logout_reason: string;
  status: 'active' | 'completed';
}

export interface WorkSessionSummary {
  recruiter_id: string;
  recruiter_name: string;
  recruiter_email: string;
  team_name: string;
  sessions_count: number;
  total_seconds: number;
  is_online: boolean;
  first_login_at: string;
  last_logout_at: string | null;
  last_seen_at: string;
}

export interface WorkSessionsResponse {
  sessions: WorkSession[];
  summary: WorkSessionSummary[];
  totals: {
    totalSessions: number;
    activeNow: number;
    totalSeconds: number;
    uniqueFreelancers: number;
  };
}

export interface AuditLog {
  id: string;
  actor_id: string | null;
  actor_name: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface DashboardMetrics {
  totalLeads: number;
  assignedLeads: number;
  unassignedLeads: number;
  pendingCalls: number;
  interviews: number;
  conversions: number;
  joined: number;
  rejected: number;
  conversionRate: number;
}

export interface RecruiterPerformance {
  recruiterId: string;
  fullName: string;
  email: string;
  teamId: string | null;
  teamName: string;
  languages: string[];
  isActive: boolean;
  dailyTarget: number;
  assignedCount: number;
  contactedCount: number;
  pendingCalls: number;
  followUpsDue: number;
  interviews: number;
  conversions: number;
  joined: number;
  conversionRate: number;
}

export interface TeamPerformance {
  teamId: string;
  teamName: string;
  region: string;
  leadName: string;
  clientName?: string;
  jobTitle?: string;
  dailyTarget: number;
  recruiterCount: number;
  totalLeads: number;
  assignedLeads: number;
  pendingCalls: number;
  interviews: number;
  conversions: number;
  joined: number;
  conversionRate: number;
}

export interface LeadUploadRow {
  full_name: string;
  phone: string;
  email?: string;
  education: string;
  city: string;
  preferred_language: string;
}

export interface DuplicateCheckResult {
  normalized_phone: string;
  existing_lead_id: string;
  existing_name: string;
  existing_assigned_to?: string | null;
}

export interface DistributionSummary {
  assigned_count: number;
  unmatched_count: number;
  skipped_quota_count?: number;
  per_recruiter: Record<string, { recruiter_name: string; count: number; languages: string[] }>;
  unmatched_languages: Record<string, number>;
}

export interface LeadBatchSummary {
  batch_number: number;
  total: number;
  processed: number;
  unlocked: boolean;
}

export interface FreelancerWorkspace {
  leads: CandidateLead[];
  referralLeads?: CandidateLead[];
  pendingReferralLeads?: CandidateLead[];
  referralsLocked?: boolean;
  poolLeads: CandidateLead[];
  slots: { used: number; capacity: number; hidden: number };
  dailyUsed: number;
  dailyLimit: number;
  batchSize: number;
  retentionDays: number;
  incentivesEnabled: boolean;
  incentiveAmounts: {
    regular: number;
    sharedPool: number;
    selfReferral: number;
    crossTeamTotal: number;
    loginBonus?: number;
    loginBonusDays?: number;
  };
  loginBonus?: LoginBonusStatus | null;
  batches: LeadBatchSummary[];
  pendingRequest: LeadRequest | null;
}

export interface LeadRequest {
  id: string;
  freelancer_id: string;
  freelancer_name?: string;
  freelancer_email?: string;
  team_id: string | null;
  team_name?: string;
  requested_count: number;
  status: 'pending' | 'approved' | 'rejected' | 'fulfilled';
  note: string;
  decided_by: string | null;
  decided_by_name: string;
  decided_at: string | null;
  fulfilled_count: number;
  created_at: string;
  updated_at: string;
}

export interface LeadTransfer {
  id: string;
  lead_id: string;
  lead_name?: string;
  lead_phone?: string;
  lead_language?: string;
  from_user_id: string;
  from_user_name: string;
  from_team_name?: string;
  to_team_id: string;
  to_team_name?: string;
  referred_by_name?: string | null;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  decided_by: string | null;
  decided_by_name: string;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LoginBonusStatus {
  enabled: boolean;
  amount: number;
  maxDays: number;
  todayCredited: boolean;
  currentDay: number;
  streakComplete: boolean;
  earnedCount: number;
  totalEarned: number;
  pending: number;
  eligible: number;
  approved: number;
  paid: number;
  retentionDays: number;
}

export interface EarningsInsights {
  amounts: {
    regular: number;
    sharedPool: number;
    selfReferral: number;
    crossTeamConverting: number;
    loginBonus?: number;
    loginBonusDays?: number;
    retentionDays: number;
    incentivesEnabled: boolean;
  };
  mine: {
    pending: number;
    eligible: number;
    approved: number;
    paid: number;
    conversions: number;
  };
  leaderboard: Array<{
    recruiter_id: string;
    full_name: string;
    conversions: number;
    pending: number;
    eligible: number;
    approved: number;
    paid: number;
    total: number;
    is_me: boolean;
  }>;
}

export interface SecurityEvent {
  id: string;
  actor_id: string | null;
  actor_name: string;
  actor_role: string;
  event_type: string;
  lead_id: string | null;
  lead_name?: string;
  ip: string;
  user_agent: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface SecuritySession {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  team_name?: string;
  last_active_at: string | null;
}

export interface SecurityFreelancer {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  is_active: boolean;
  can_export_data: boolean;
  last_active_at: string | null;
  team_name?: string;
}

export interface SecurityOverview {
  revealHistory: SecurityEvent[];
  events: SecurityEvent[];
  loginHistory: SecurityEvent[];
  sessions: SecuritySession[];
  freelancers: SecurityFreelancer[];
}

export interface PortalSettings {
  batch_size: string;
  daily_lead_limit: string;
  retention_days: string;
  incentives_enabled: string;
  regular_incentive: string;
  shared_pool_incentive: string;
  self_referral_incentive: string;
  cross_team_referral_total: string;
  cross_team_origin_percent: string;
  cross_team_converting_percent: string;
  pending_pool_days: string;
  stale_pool_days: string;
  [key: string]: string;
}

export interface AuthSession {
  user: UserProfile;
  token: string;
  expiresAt: number;
  mode: 'supabase' | 'local-sqlite';
}
