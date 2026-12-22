import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'reqra.sqlite');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS client_companies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    industry TEXT NOT NULL,
    contact_person TEXT NOT NULL,
    contact_email TEXT NOT NULL,
    contact_phone TEXT NOT NULL,
    city TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS job_openings (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES client_companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    department TEXT NOT NULL,
    city TEXT NOT NULL,
    required_languages TEXT NOT NULL DEFAULT '[]',
    min_education TEXT NOT NULL DEFAULT 'Graduate',
    salary_range TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    positions_total INTEGER NOT NULL DEFAULT 1,
    positions_filled INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paused', 'closed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    region TEXT NOT NULL DEFAULT 'Pan India',
    description TEXT NOT NULL DEFAULT '',
    lead_id TEXT NULL,
    client_id TEXT NULL REFERENCES client_companies(id) ON DELETE SET NULL,
    job_opening_id TEXT NULL REFERENCES job_openings(id) ON DELETE SET NULL,
    daily_recruiter_quota INTEGER NOT NULL DEFAULT 10,
    carryover_days INTEGER NOT NULL DEFAULT 2,
    daily_target INTEGER NOT NULL DEFAULT 100,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK (role IN ('admin', 'team_lead', 'recruiter')),
    team_id TEXT NULL REFERENCES teams(id) ON DELETE SET NULL,
    languages TEXT NOT NULL DEFAULT '[]',
    region TEXT NOT NULL DEFAULT '',
    daily_target INTEGER NOT NULL DEFAULT 10,
    weekly_target INTEGER NOT NULL DEFAULT 50,
    monthly_target INTEGER NOT NULL DEFAULT 200,
    notice_period_days INTEGER NOT NULL DEFAULT 30,
    notice_start_date TEXT NOT NULL DEFAULT (datetime('now')),
    is_active INTEGER NOT NULL DEFAULT 1,
    last_active_at TEXT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS candidate_leads (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    normalized_phone TEXT NOT NULL UNIQUE,
    education TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    preferred_language TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'New Lead',
    slot TEXT NOT NULL DEFAULT 'unclassified' CHECK (slot IN ('unclassified', 'slot1_yes', 'slot2_reason', 'slot3_referral')),
    slot2_reason TEXT NOT NULL DEFAULT '',
    referred_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    team_id TEXT NULL REFERENCES teams(id) ON DELETE SET NULL,
    client_id TEXT NULL REFERENCES client_companies(id) ON DELETE SET NULL,
    assigned_to TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    job_opening_id TEXT NULL REFERENCES job_openings(id) ON DELETE SET NULL,
    source_batch TEXT NOT NULL DEFAULT 'Manual Entry',
    last_remark TEXT NOT NULL DEFAULT '',
    last_contacted_at TEXT NULL,
    next_follow_up_at TEXT NULL,
    assigned_at TEXT NULL,
    carryover_expires_at TEXT NULL,
    circulation_count INTEGER NOT NULL DEFAULT 0,
    joined_company_at TEXT NULL,
    vesting_days_required INTEGER NOT NULL DEFAULT 60,
    occupation TEXT NOT NULL DEFAULT '',
    job_preference TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '',
    consent_given INTEGER NOT NULL DEFAULT 0,
    do_not_contact INTEGER NOT NULL DEFAULT 0,
    rejection_reason TEXT NOT NULL DEFAULT '',
    classification TEXT NOT NULL DEFAULT 'unclassified' CHECK (classification IN ('unclassified', 'interested', 'pending', 'rejected')),
    pending_since TEXT NULL,
    processed_at TEXT NULL,
    batch_number INTEGER NOT NULL DEFAULT 0,
    batch_unlocked INTEGER NOT NULL DEFAULT 0,
    is_shared_pool INTEGER NOT NULL DEFAULT 0,
    pool_claimed_at TEXT NULL,
    origin_team_id TEXT NULL,
    origin_client_id TEXT NULL,
    lead_kind TEXT NOT NULL DEFAULT 'team' CHECK (lead_kind IN ('team', 'shared_pool', 'self_referral', 'cross_team')),
    referral_status TEXT NOT NULL DEFAULT 'pending' CHECK (referral_status IN ('pending', 'approved', 'rejected')),
    interview_at TEXT NULL,
    interview_note TEXT NOT NULL DEFAULT '',
    interview_status TEXT NOT NULL DEFAULT '',
    created_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_leads_assigned_status ON candidate_leads(assigned_to, status);
  CREATE INDEX IF NOT EXISTS idx_leads_team_status ON candidate_leads(team_id, status);
  CREATE INDEX IF NOT EXISTS idx_leads_slot ON candidate_leads(slot, client_id);
  CREATE INDEX IF NOT EXISTS idx_leads_language ON candidate_leads(preferred_language);

  CREATE TABLE IF NOT EXISTS lead_circulations (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL REFERENCES candidate_leads(id) ON DELETE CASCADE,
    from_team_id TEXT NULL REFERENCES teams(id) ON DELETE SET NULL,
    from_client_id TEXT NULL REFERENCES client_companies(id) ON DELETE SET NULL,
    to_team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    to_client_id TEXT NULL REFERENCES client_companies(id) ON DELETE SET NULL,
    to_job_id TEXT NULL REFERENCES job_openings(id) ON DELETE SET NULL,
    reason_summary TEXT NOT NULL DEFAULT '',
    circulated_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    circulated_by_name TEXT NOT NULL DEFAULT '',
    circulated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS recruiter_earnings (
    id TEXT PRIMARY KEY,
    recruiter_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    lead_id TEXT NOT NULL REFERENCES candidate_leads(id) ON DELETE CASCADE,
    client_id TEXT NULL REFERENCES client_companies(id) ON DELETE SET NULL,
    job_opening_id TEXT NULL REFERENCES job_openings(id) ON DELETE SET NULL,
    incentive_type TEXT NOT NULL DEFAULT 'regular' CHECK (incentive_type IN ('regular', 'shared_pool', 'self_referral', 'cross_team_origin', 'cross_team_converting')),
    amount INTEGER NOT NULL CHECK (amount >= 0),
    candidate_joined_at TEXT NOT NULL,
    vesting_days_required INTEGER NOT NULL DEFAULT 60,
    recruiter_notice_completed INTEGER NOT NULL DEFAULT 1,
    candidate_tenure_completed INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'eligible', 'approved', 'paid')),
    approved_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    approved_at TEXT NULL,
    paid_at TEXT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS lead_status_history (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL REFERENCES candidate_leads(id) ON DELETE CASCADE,
    old_status TEXT NULL,
    new_status TEXT NOT NULL,
    remark TEXT NOT NULL DEFAULT '',
    changed_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    changed_by_name TEXT NOT NULL,
    changed_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS lead_remarks (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL REFERENCES candidate_leads(id) ON DELETE CASCADE,
    author_id TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    author_name TEXT NOT NULL,
    call_outcome TEXT NOT NULL DEFAULT 'Call Logged',
    remark TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS follow_ups (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL REFERENCES candidate_leads(id) ON DELETE CASCADE,
    recruiter_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    scheduled_at TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    is_completed INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS recruitment_targets (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('global', 'team', 'recruiter')),
    team_id TEXT NULL REFERENCES teams(id) ON DELETE CASCADE,
    recruiter_id TEXT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    period TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
    calls_target INTEGER NOT NULL DEFAULT 10,
    conversions_target INTEGER NOT NULL DEFAULT 3,
    joined_target INTEGER NOT NULL DEFAULT 1,
    effective_date TEXT NOT NULL DEFAULT (date('now')),
    updated_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('lead_assigned', 'follow_up', 'target', 'system')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    lead_id TEXT NULL REFERENCES candidate_leads(id) ON DELETE SET NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS announcements (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    audience TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'team_lead', 'recruiter', 'team')),
    team_id TEXT NULL REFERENCES teams(id) ON DELETE CASCADE,
    created_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    created_by_name TEXT NOT NULL DEFAULT '',
    created_by_role TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS portal_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS lead_requests (
    id TEXT PRIMARY KEY,
    freelancer_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    team_id TEXT NULL REFERENCES teams(id) ON DELETE SET NULL,
    requested_count INTEGER NOT NULL DEFAULT 5,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'fulfilled')),
    note TEXT NOT NULL DEFAULT '',
    decided_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    decided_by_name TEXT NOT NULL DEFAULT '',
    decided_at TEXT NULL,
    fulfilled_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS security_events (
    id TEXT PRIMARY KEY,
    actor_id TEXT NULL,
    actor_name TEXT NOT NULL DEFAULT '',
    actor_role TEXT NOT NULL DEFAULT '',
    event_type TEXT NOT NULL,
    lead_id TEXT NULL,
    ip TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_security_events_type ON security_events(event_type, created_at);
  CREATE INDEX IF NOT EXISTS idx_security_events_actor ON security_events(actor_id, created_at);

  CREATE TABLE IF NOT EXISTS login_bonus_credits (
    id TEXT PRIMARY KEY,
    recruiter_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    login_date TEXT NOT NULL,
    day_number INTEGER NOT NULL,
    amount INTEGER NOT NULL CHECK (amount >= 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'eligible', 'approved', 'paid')),
    approved_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    approved_at TEXT NULL,
    paid_at TEXT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(recruiter_id, login_date)
  );

  CREATE TABLE IF NOT EXISTS announcements (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    team_id TEXT NULL REFERENCES teams(id) ON DELETE CASCADE,
    created_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    created_by_name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS announcement_acks (
    announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    acked_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (announcement_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS lead_transfers (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL REFERENCES candidate_leads(id) ON DELETE CASCADE,
    from_user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    from_user_name TEXT NOT NULL,
    to_team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    decided_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
    decided_by_name TEXT NOT NULL DEFAULT '',
    decided_at TEXT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS freelancer_work_sessions (
    id TEXT PRIMARY KEY,
    recruiter_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    team_id TEXT NULL REFERENCES teams(id) ON DELETE SET NULL,
    work_date TEXT NOT NULL,
    login_at TEXT NOT NULL,
    logout_at TEXT NULL,
    last_seen_at TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    logout_reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_work_sessions_recruiter ON freelancer_work_sessions(recruiter_id, login_at);
  CREATE INDEX IF NOT EXISTS idx_work_sessions_team ON freelancer_work_sessions(team_id, login_at);
  CREATE INDEX IF NOT EXISTS idx_work_sessions_date ON freelancer_work_sessions(work_date);
`);

// Safe incremental column migrations in case an older SQLite DB exists
function ensureColumn(table: string, col: string, ddl: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
  }
}

ensureColumn('teams', 'client_id', 'TEXT NULL REFERENCES client_companies(id) ON DELETE SET NULL');
ensureColumn('teams', 'job_opening_id', 'TEXT NULL REFERENCES job_openings(id) ON DELETE SET NULL');
ensureColumn('teams', 'daily_recruiter_quota', 'INTEGER NOT NULL DEFAULT 10');
ensureColumn('teams', 'carryover_days', 'INTEGER NOT NULL DEFAULT 2');
ensureColumn('teams', 'resume_required', 'INTEGER NOT NULL DEFAULT 0');

ensureColumn('job_openings', 'description', "TEXT NOT NULL DEFAULT ''");

ensureColumn('profiles', 'notice_period_days', 'INTEGER NOT NULL DEFAULT 30');
ensureColumn('profiles', 'notice_start_date', "TEXT NOT NULL DEFAULT ''");
ensureColumn('profiles', 'can_export_data', 'INTEGER NOT NULL DEFAULT 0');

ensureColumn('candidate_leads', 'slot', "TEXT NOT NULL DEFAULT 'unclassified'");
ensureColumn('candidate_leads', 'slot2_reason', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'referred_by', 'TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL');
ensureColumn('candidate_leads', 'client_id', 'TEXT NULL REFERENCES client_companies(id) ON DELETE SET NULL');
ensureColumn('candidate_leads', 'carryover_expires_at', 'TEXT NULL');
ensureColumn('candidate_leads', 'circulation_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('candidate_leads', 'joined_company_at', 'TEXT NULL');
ensureColumn('candidate_leads', 'vesting_days_required', 'INTEGER NOT NULL DEFAULT 60');
ensureColumn('candidate_leads', 'occupation', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'job_preference', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'region', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'consent_given', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('candidate_leads', 'do_not_contact', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('candidate_leads', 'rejection_reason', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'classification', "TEXT NOT NULL DEFAULT 'unclassified'");
ensureColumn('candidate_leads', 'pending_since', 'TEXT NULL');
ensureColumn('candidate_leads', 'processed_at', 'TEXT NULL');
ensureColumn('candidate_leads', 'batch_number', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('candidate_leads', 'batch_unlocked', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('candidate_leads', 'is_shared_pool', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('candidate_leads', 'pool_claimed_at', 'TEXT NULL');
ensureColumn('candidate_leads', 'origin_team_id', 'TEXT NULL');
ensureColumn('candidate_leads', 'origin_client_id', 'TEXT NULL');
ensureColumn('candidate_leads', 'lead_kind', "TEXT NOT NULL DEFAULT 'team'");
ensureColumn('candidate_leads', 'referral_status', "TEXT NOT NULL DEFAULT 'pending'");
ensureColumn('candidate_leads', 'interview_at', 'TEXT NULL');
ensureColumn('candidate_leads', 'interview_note', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'interview_status', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'email', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'resume_file', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'resume_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('candidate_leads', 'client_exported_at', 'TEXT NULL');
ensureColumn('candidate_leads', 'pool_hidden_for', 'TEXT NULL');
ensureColumn('announcements', 'audience', "TEXT NOT NULL DEFAULT 'all'");
ensureColumn('announcements', 'created_by_role', "TEXT NOT NULL DEFAULT ''");
ensureColumn('announcements', 'is_active', 'INTEGER NOT NULL DEFAULT 1');

const DEFAULT_SETTINGS: Record<string, string> = {
  batch_size: '5',
  daily_lead_limit: '10',
  retention_days: '60',
  incentives_enabled: '1',
  regular_incentive: '500',
  shared_pool_incentive: '700',
  self_referral_incentive: '1000',
  cross_team_referral_total: '1000',
  cross_team_origin_percent: '30',
  cross_team_converting_percent: '70',
  pending_pool_days: '2',
  login_bonus_amount: '500',
  login_bonus_days: '8',
};

const settingStmt = db.prepare('INSERT OR IGNORE INTO portal_settings (key, value) VALUES (?, ?)');
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
  settingStmt.run(key, value);
}

function rebuildEarningsTableIfNeeded(): void {
  const cols = db.prepare('PRAGMA table_info(recruiter_earnings)').all() as Array<{ name: string }>;
  const names = new Set(cols.map((c) => c.name));
  const needsRebuild =
    !names.has('incentive_type') ||
    !names.has('approved_by') ||
    !names.has('approved_at') ||
    names.has('conversion_type');
  if (!needsRebuild) return;

  db.exec(`
    ALTER TABLE recruiter_earnings RENAME TO recruiter_earnings_legacy;
    CREATE TABLE recruiter_earnings (
      id TEXT PRIMARY KEY,
      recruiter_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      lead_id TEXT NOT NULL REFERENCES candidate_leads(id) ON DELETE CASCADE,
      client_id TEXT NULL REFERENCES client_companies(id) ON DELETE SET NULL,
      job_opening_id TEXT NULL REFERENCES job_openings(id) ON DELETE SET NULL,
      incentive_type TEXT NOT NULL DEFAULT 'regular' CHECK (incentive_type IN ('regular', 'shared_pool', 'self_referral', 'cross_team_origin', 'cross_team_converting')),
      amount INTEGER NOT NULL CHECK (amount >= 0),
      candidate_joined_at TEXT NOT NULL,
      vesting_days_required INTEGER NOT NULL DEFAULT 60,
      recruiter_notice_completed INTEGER NOT NULL DEFAULT 1,
      candidate_tenure_completed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'eligible', 'approved', 'paid')),
      approved_by TEXT NULL REFERENCES profiles(id) ON DELETE SET NULL,
      approved_at TEXT NULL,
      paid_at TEXT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO recruiter_earnings (
      id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount,
      candidate_joined_at, vesting_days_required, recruiter_notice_completed,
      candidate_tenure_completed, status, paid_at, notes, created_at, updated_at
    )
    SELECT id, recruiter_id, lead_id, client_id, job_opening_id,
           CASE WHEN conversion_type = 'referral' THEN 'self_referral' ELSE 'regular' END,
           amount, candidate_joined_at, MAX(vesting_days_required, 60), 1,
           candidate_tenure_completed,
           CASE status WHEN 'pending_vesting' THEN 'pending' ELSE status END,
           paid_at, notes, created_at, updated_at
    FROM recruiter_earnings_legacy;
  `);
}

rebuildEarningsTableIfNeeded();

const profileColumns = db.prepare('PRAGMA table_info(profiles)').all() as Array<{ name: string }>;
if (!profileColumns.some((c) => c.name === 'region')) {
  db.exec("ALTER TABLE profiles ADD COLUMN region TEXT NOT NULL DEFAULT ''");
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM portal_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? fallback;
}

export function getSettings(): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM portal_settings').all() as Array<{ key: string; value: string }>;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function normalizePhone(raw: string): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}
