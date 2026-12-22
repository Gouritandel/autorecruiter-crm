import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { db, getSetting, getSettings, normalizePhone } from './db';
import {
  AuthenticatedRequest,
  hashPassword,
  mapProfileRow,
  requireAuth,
  requireRole,
  signToken,
  verifyPassword,
} from './auth';
import { seedDemoData } from './seed';

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

const UPLOADS_DIR = fileURLToPath(new URL('./uploads/', import.meta.url));
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const RESUME_MAX_BYTES = 10 * 1024 * 1024;

const VALID_STATUSES = new Set([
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
]);

const VALID_SLOTS = new Set(['unclassified', 'slot1_yes', 'slot2_reason', 'slot3_referral']);

function writeAuditLog(
  actor: { id: string | null; full_name: string; role: string },
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> = {}
): void {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    actor.id,
    actor.full_name,
    actor.role,
    action,
    entityType,
    entityId,
    JSON.stringify(details)
  );
}

// ======================== SECURITY HELPERS ========================
const CONTACT_REVEAL_LIMIT_PER_HOUR = 60;
const CLIENT_EVENT_LIMIT_PER_HOUR = 120;
const MASKED_CONTACT = '✕✕✕✕';

function clientIp(req: express.Request): string {
  return String(req.ip || req.socket?.remoteAddress || '');
}

function clientUserAgent(req: express.Request): string {
  return String(req.headers['user-agent'] || '').slice(0, 300);
}

function logSecurityEvent(opts: {
  actorId?: string | null;
  actorName?: string;
  actorRole?: string;
  eventType: string;
  leadId?: string | null;
  req?: express.Request;
  detail?: Record<string, unknown>;
}): void {
  try {
    db.prepare(`
      INSERT INTO security_events (id, actor_id, actor_name, actor_role, event_type, lead_id, ip, user_agent, detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      opts.actorId || null,
      opts.actorName || '',
      opts.actorRole || '',
      opts.eventType,
      opts.leadId || null,
      opts.req ? clientIp(opts.req) : '',
      opts.req ? clientUserAgent(opts.req) : '',
      JSON.stringify(opts.detail || {})
    );
  } catch {
    // Never let security logging break the request path
  }
}

function countSecurityEvents(actorKey: string, eventTypes: string[], windowMinutes: number): number {
  const placeholders = eventTypes.map(() => '?').join(',');
  const since = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString();
  const row = db
    .prepare(`SELECT COUNT(*) as cnt FROM security_events WHERE actor_id = ? AND event_type IN (${placeholders}) AND created_at >= ?`)
    .get(actorKey, ...eventTypes, since) as { cnt: number } | undefined;
  return Number(row?.cnt || 0);
}

function maskLeadContact<T extends Record<string, unknown>>(lead: T): T {
  return {
    ...lead,
    phone: MASKED_CONTACT,
    normalized_phone: '',
    email: lead.email ? MASKED_CONTACT : '',
    contact_masked: true,
  };
}

function getLeadTeamIdsForLead(userId: string): string[] {
  const rows = db.prepare('SELECT id FROM teams WHERE lead_id = ?').all(userId) as Array<{ id: string }>;
  return rows.map((r) => r.id);
}

function parseJsonArray(val: unknown): string[] {
  try {
    const parsed = JSON.parse(String(val || '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function daysBetween(startIso: string | null | undefined): number {
  if (!startIso) return 0;
  const start = new Date(startIso).getTime();
  if (Number.isNaN(start)) return 0;
  return Math.max(0, Math.floor((Date.now() - start) / (1000 * 60 * 60 * 24)));
}

function workingDaysBetween(startIso: string | null | undefined, endIso = new Date().toISOString()): number {
  if (!startIso) return 0;
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return 0;
  let count = 0;
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (cursor < last) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}

function numericSetting(key: string, fallback: number): number {
  const value = Number(getSetting(key, String(fallback)));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function batchSize(): number {
  return Math.max(1, numericSetting('batch_size', 5));
}

function dailyLeadLimit(): number {
  return Math.max(1, numericSetting('daily_lead_limit', 10));
}

function retentionDays(): number {
  return Math.max(1, Math.round(numericSetting('retention_days', 60)));
}

function incentivesEnabled(): boolean {
  return getSetting('incentives_enabled', '1') !== '0';
}

// Creates referral incentive ledger entries for a lead that already converted before approval.
// Mirrors the conversion-time logic in PATCH /api/leads/:id/status.
function createReferralConversionEarnings(lead: Record<string, unknown>): number {
  const leadId = String(lead.id);
  const existing = (db.prepare('SELECT COUNT(*) as cnt FROM recruiter_earnings WHERE lead_id = ?').get(leadId) as { cnt: number }).cnt;
  if (existing > 0) return 0;

  const referredById = lead.referred_by ? String(lead.referred_by) : null;
  const converterId = lead.assigned_to ? String(lead.assigned_to) : referredById;
  if (!converterId) return 0;

  const joinedCompanyAt = lead.joined_company_at ? String(lead.joined_company_at) : new Date().toISOString();
  const reqVesting = Number(lead.vesting_days_required || retentionDays());
  const tenureCompleted = daysBetween(joinedCompanyAt) >= reqVesting ? 1 : 0;

  const referrerProfile = referredById
    ? (db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(referredById) as { team_id: string | null } | undefined)
    : undefined;
  const converterProfile = db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(converterId) as
    | { team_id: string | null }
    | undefined;
  const isCrossTeamReferral = Boolean(
    referredById &&
      referredById !== converterId &&
      referrerProfile?.team_id &&
      converterProfile?.team_id &&
      String(referrerProfile.team_id) !== String(converterProfile.team_id)
  );

  const entries: Array<{ recruiterId: string; incentiveType: string; amount: number; note: string }> = [];
  if (isCrossTeamReferral) {
    const total = Math.max(1, Math.round(numericSetting('cross_team_referral_total', 1000)));
    const originPct = Math.min(90, Math.max(0, Math.round(numericSetting('cross_team_origin_percent', 30))));
    const originAmount = Math.round((total * originPct) / 100);
    entries.push(
      { recruiterId: referredById!, incentiveType: 'cross_team_origin', amount: originAmount, note: `Cross-team referral origin share (${originPct}%)` },
      { recruiterId: converterId, incentiveType: 'cross_team_converting', amount: total - originAmount, note: `Cross-team referral converting share (${100 - originPct}%)` }
    );
  } else {
    entries.push({
      recruiterId: converterId,
      incentiveType: 'self_referral',
      amount: Math.round(numericSetting('self_referral_incentive', 1000)),
      note: 'Self-referral conversion',
    });
  }

  const insertEarning = db.prepare(`
    INSERT INTO recruiter_earnings (
      id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount,
      candidate_joined_at, vesting_days_required, recruiter_notice_completed,
      candidate_tenure_completed, status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'pending', ?)
  `);
  let created = 0;
  for (const entry of entries) {
    if (!entry.recruiterId) continue;
    insertEarning.run(
      crypto.randomUUID(),
      entry.recruiterId,
      leadId,
      lead.client_id ? String(lead.client_id) : null,
      lead.job_opening_id ? String(lead.job_opening_id) : null,
      entry.incentiveType,
      entry.amount,
      joinedCompanyAt,
      reqVesting,
      tenureCompleted,
      `${entry.note} — eligible after ${reqVesting} days of employment`
    );
    notifyUser(
      entry.recruiterId,
      'Referral Incentive Pending',
      `₹${entry.amount} referral incentive recorded for ${String(lead.full_name)}. It becomes eligible after the ${reqVesting}-day retention period.`,
      leadId
    );
    created++;
  }
  return created;
}

// Creates conversion incentive ledger entries when a lead reaches Selected/Joined
// outside the status PATCH flow (e.g. client feedback import). Mirrors PATCH /api/leads/:id/status.
function createConversionEarnings(lead: Record<string, unknown>, actorId: string): number {
  const status = String(lead.status || '');
  if ((status !== 'Selected' && status !== 'Joined') || !incentivesEnabled()) return 0;
  const leadId = String(lead.id);
  const existing = (db.prepare('SELECT COUNT(*) as cnt FROM recruiter_earnings WHERE lead_id = ?').get(leadId) as { cnt: number }).cnt;
  if (existing > 0) return 0;

  const converterId = lead.assigned_to ? String(lead.assigned_to) : actorId;
  const referredById = lead.referred_by ? String(lead.referred_by) : null;
  const joinedCompanyAt = lead.joined_company_at ? String(lead.joined_company_at) : new Date().toISOString();
  const reqVesting = Number(lead.vesting_days_required || retentionDays());
  const tenureCompleted = daysBetween(joinedCompanyAt) >= reqVesting ? 1 : 0;

  const referrerProfile = referredById
    ? (db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(referredById) as { team_id: string | null } | undefined)
    : undefined;
  const converterProfile = db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(converterId) as
    | { team_id: string | null }
    | undefined;
  const isCrossTeamReferral = Boolean(
    referredById &&
      referredById !== converterId &&
      referrerProfile?.team_id &&
      converterProfile?.team_id &&
      String(referrerProfile.team_id) !== String(converterProfile.team_id)
  );
  const isReferralLead =
    Boolean(referredById) ||
    String(lead.slot || '') === 'slot3_referral' ||
    String(lead.lead_kind || '') === 'self_referral';
  const referralApproved = String(lead.referral_status || 'pending') === 'approved';

  const entries: Array<{ recruiterId: string; incentiveType: string; amount: number; note: string }> = [];
  if (isReferralLead && !referralApproved) {
    // Referral incentive is only created after TL/Admin approves the referral
  } else if (isCrossTeamReferral) {
    const total = Math.max(1, Math.round(numericSetting('cross_team_referral_total', 1000)));
    const originPct = Math.min(90, Math.max(0, Math.round(numericSetting('cross_team_origin_percent', 30))));
    const originAmount = Math.round((total * originPct) / 100);
    entries.push(
      { recruiterId: referredById!, incentiveType: 'cross_team_origin', amount: originAmount, note: `Cross-team referral origin share (${originPct}%)` },
      { recruiterId: converterId, incentiveType: 'cross_team_converting', amount: total - originAmount, note: `Cross-team referral converting share (${100 - originPct}%)` }
    );
  } else if (referredById === converterId || String(lead.lead_kind || '') === 'self_referral') {
    entries.push({
      recruiterId: converterId,
      incentiveType: 'self_referral',
      amount: Math.round(numericSetting('self_referral_incentive', 1000)),
      note: 'Self-referral conversion',
    });
  } else if (String(lead.lead_kind || '') === 'shared_pool') {
    entries.push({
      recruiterId: converterId,
      incentiveType: 'shared_pool',
      amount: Math.round(numericSetting('shared_pool_incentive', 700)),
      note: 'Shared pool conversion',
    });
  } else {
    entries.push({
      recruiterId: converterId,
      incentiveType: 'regular',
      amount: Math.round(numericSetting('regular_incentive', 500)),
      note: 'Regular team lead conversion',
    });
  }

  const insertEarning = db.prepare(`
    INSERT INTO recruiter_earnings (
      id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount,
      candidate_joined_at, vesting_days_required, recruiter_notice_completed,
      candidate_tenure_completed, status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'pending', ?)
  `);
  let created = 0;
  for (const entry of entries) {
    if (!entry.recruiterId) continue;
    insertEarning.run(
      crypto.randomUUID(),
      entry.recruiterId,
      leadId,
      lead.client_id ? String(lead.client_id) : null,
      lead.job_opening_id ? String(lead.job_opening_id) : null,
      entry.incentiveType,
      entry.amount,
      joinedCompanyAt,
      reqVesting,
      tenureCompleted,
      `${entry.note} — eligible after ${reqVesting} days of employment`
    );
    notifyUser(
      entry.recruiterId,
      'Incentive Pending',
      `₹${entry.amount} incentive recorded for ${String(lead.full_name)}. It becomes eligible after ${reqVesting} days of employment.`,
      leadId
    );
    created++;
  }
  return created;
}

function loginBonusAmount(): number {
  return Math.max(0, Math.round(numericSetting('login_bonus_amount', 500)));
}

function loginBonusDays(): number {
  return Math.max(1, Math.round(numericSetting('login_bonus_days', 8)));
}

function dateStringDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function loginBonusStatus(recruiterId: string) {
  const maxDays = loginBonusDays();
  const amount = loginBonusAmount();
  const today = dateStringDaysAgo(0);
  const credits = db
    .prepare('SELECT login_date, day_number, amount, status FROM login_bonus_credits WHERE recruiter_id = ? ORDER BY login_date DESC')
    .all(recruiterId) as Array<{ login_date: string; day_number: number; amount: number; status: string }>;
  const todayRow = credits.find((c) => c.login_date === today);
  const last = credits[0];
  const yesterday = dateStringDaysAgo(1);
  let nextDay = 1;
  if (last && last.login_date === yesterday) nextDay = last.day_number + 1;
  else if (last && last.login_date === today) nextDay = last.day_number;
  const streakComplete = !todayRow && nextDay > maxDays;
  const currentDay = todayRow ? todayRow.day_number : Math.min(nextDay, maxDays);
  const earned = credits.reduce((s, c) => s + Number(c.amount || 0), 0);
  const pending = credits.filter((c) => c.status === 'pending').reduce((s, c) => s + Number(c.amount || 0), 0);
  const eligible = credits.filter((c) => c.status === 'eligible').reduce((s, c) => s + Number(c.amount || 0), 0);
  const approved = credits.filter((c) => c.status === 'approved').reduce((s, c) => s + Number(c.amount || 0), 0);
  const paid = credits.filter((c) => c.status === 'paid').reduce((s, c) => s + Number(c.amount || 0), 0);
  return {
    enabled: amount > 0,
    amount,
    maxDays,
    todayCredited: Boolean(todayRow),
    currentDay,
    streakComplete,
    earnedCount: credits.length,
    totalEarned: earned,
    pending,
    eligible,
    approved,
    paid,
    retentionDays: retentionDays(),
  };
}

function creditDailyLoginBonus(user: { id: string; role: string; full_name: string; email?: string }) {
  if (user.role !== 'recruiter' || loginBonusAmount() <= 0) return null;
  const today = dateStringDaysAgo(0);
  const existing = db
    .prepare('SELECT id, day_number, amount FROM login_bonus_credits WHERE recruiter_id = ? AND login_date = ?')
    .get(user.id, today) as { id: string; day_number: number; amount: number } | undefined;
  if (existing) return loginBonusStatus(user.id);

  const last = db
    .prepare('SELECT login_date, day_number FROM login_bonus_credits WHERE recruiter_id = ? ORDER BY login_date DESC LIMIT 1')
    .get(user.id) as { login_date: string; day_number: number } | undefined;
  const yesterday = dateStringDaysAgo(1);
  let day = 1;
  if (last && last.login_date === yesterday) day = last.day_number + 1;

  if (day > loginBonusDays()) return loginBonusStatus(user.id);

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO login_bonus_credits (id, recruiter_id, login_date, day_number, amount)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, user.id, today, day, loginBonusAmount());

  writeAuditLog(user, 'LOGIN_BONUS_CREDITED', 'login_bonus', id, { day_number: day, amount: loginBonusAmount() });
  notifyUser(user.id, 'Daily Login Bonus', `₹${loginBonusAmount().toLocaleString('en-IN')} credited for Day ${day} of ${loginBonusDays()}. Withdrawable after ${retentionDays()} days.`, null);
  return loginBonusStatus(user.id);
}

function isLeadProcessed(row: Record<string, unknown>): boolean {
  const classification = String(row.classification || 'unclassified');
  const status = String(row.status || 'New Lead');
  if (['interested', 'pending', 'rejected'].includes(classification)) return true;
  return !['New Lead', 'Contacted'].includes(status);
}

function recomputeFreelancerBatches(userId: string): void {
  const size = batchSize();
  const rows = db
    .prepare(`
      SELECT id, batch_number, classification, status, last_contacted_at, assigned_at, created_at
      FROM candidate_leads
      WHERE assigned_to = ?
        AND COALESCE(lead_kind, 'team') != 'shared_pool'
        AND COALESCE(lead_kind, '') != 'self_referral'
        AND COALESCE(slot, '') != 'slot3_referral'
        AND (referred_by IS NULL OR referred_by != ?)
      ORDER BY COALESCE(assigned_at, created_at) ASC, created_at ASC
    `)
    .all(userId, userId) as Array<Record<string, unknown>>;

  const update = db.prepare('UPDATE candidate_leads SET batch_number = ?, batch_unlocked = ?, updated_at = updated_at WHERE id = ?');
  let previousComplete = true;
  rows.forEach((row, idx) => {
    const batchNo = Math.floor(idx / size) + 1;
    const unlocked = previousComplete ? 1 : 0;
    update.run(batchNo, unlocked, String(row.id));
    const chunkEnd = Math.min(rows.length, batchNo * size);
    if ((idx + 1) % size === 0 || idx === rows.length - 1) {
      const chunk = rows.slice((batchNo - 1) * size, chunkEnd);
      previousComplete = chunk.every(isLeadProcessed);
    }
  });
}

function dailyAssignedCount(userId: string, excludeSharedPool = true): number {
  const sql = excludeSharedPool
    ? `SELECT COUNT(*) as cnt FROM candidate_leads WHERE assigned_to = ? AND date(assigned_at) = date('now')
       AND COALESCE(lead_kind, 'team') != 'shared_pool'
       AND COALESCE(lead_kind, '') != 'self_referral'
       AND COALESCE(slot, '') != 'slot3_referral'
       AND (referred_by IS NULL OR referred_by != ?)`
    : "SELECT COUNT(*) as cnt FROM candidate_leads WHERE assigned_to = ? AND date(assigned_at) = date('now')";
  const params = excludeSharedPool ? [userId, userId] : [userId];
  return Number((db.prepare(sql).get(...params) as { cnt: number } | undefined)?.cnt || 0);
}

function approvedExtraToday(userId: string): number {
  const row = db
    .prepare("SELECT COALESCE(SUM(requested_count), 0) as total FROM lead_requests WHERE freelancer_id = ? AND status = 'approved' AND date(decided_at) = date('now')")
    .get(userId) as { total: number } | undefined;
  return Number(row?.total || 0);
}

const BASE_LEAD_SLOTS = 2;

function approvedLeadRequestCount(userId: string): number {
  const row = db
    .prepare("SELECT COUNT(*) as cnt FROM lead_requests WHERE freelancer_id = ? AND status IN ('approved', 'fulfilled')")
    .get(userId) as { cnt: number } | undefined;
  return Number(row?.cnt || 0);
}

function leadSlotCapacity(userId: string): number {
  return (BASE_LEAD_SLOTS + approvedLeadRequestCount(userId)) * batchSize();
}

function assignedLeadSlotCount(userId: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) as cnt FROM candidate_leads WHERE assigned_to = ?
      AND COALESCE(lead_kind, 'team') != 'shared_pool'
      AND COALESCE(lead_kind, '') != 'self_referral'
      AND COALESCE(slot, '') != 'slot3_referral'
      AND (referred_by IS NULL OR referred_by != ?)`)
    .get(userId, userId) as { cnt: number } | undefined;
  return Number(row?.cnt || 0);
}

function pickUnassignedLeadsForFreelancer(userId: string, limit: number): Array<Record<string, unknown>> {
  const user = db.prepare('SELECT team_id, languages, region FROM profiles WHERE id = ?').get(userId) as
    | { team_id: string | null; languages: string; region: string }
    | undefined;
  if (!user?.team_id) return [];
  const langs = parseJsonArray(user.languages).map((l) => l.trim().toLowerCase());
  const langPlaceholders = langs.map(() => '?').join(',');
  const langClause = langs.length > 0 ? `AND lower(trim(preferred_language)) IN (${langPlaceholders})` : '';
  const userRegion = String(user.region || '').trim().toLowerCase();
  const regionOrder = userRegion
    ? `ORDER BY CASE WHEN lower(trim(region)) = ? THEN 0 ELSE 1 END, CASE WHEN classification = 'pending' THEN 0 ELSE 1 END, created_at ASC`
    : `ORDER BY CASE WHEN classification = 'pending' THEN 0 ELSE 1 END, created_at ASC`;
  const params: Array<string | number> = [...langs];
  if (userRegion) params.push(userRegion);
  params.push(limit);
  return db
    .prepare(`
      SELECT * FROM candidate_leads
      WHERE team_id = ? AND assigned_to IS NULL AND COALESCE(is_shared_pool, 0) = 0 AND COALESCE(do_not_contact, 0) = 0
        ${langClause}
      ${regionOrder}
      LIMIT ?
    `)
    .all(user.team_id, ...params) as Array<Record<string, unknown>>;
}

function assignLeadsToFreelancer(userId: string, count: number, bypassDailyCap = false): number {
  const user = db.prepare('SELECT id, team_id FROM profiles WHERE id = ? AND role = \'recruiter\' AND is_active = 1').get(userId) as
    | { id: string; team_id: string | null }
    | undefined;
  if (!user?.team_id) return 0;

  const used = dailyAssignedCount(userId);
  const allowance = dailyLeadLimit() + approvedExtraToday(userId);
  const remaining = bypassDailyCap ? count : Math.max(0, Math.min(count, allowance - used));
  if (remaining <= 0) return 0;

  const leads = pickUnassignedLeadsForFreelancer(userId, remaining);
  const team = db.prepare('SELECT client_id, job_opening_id FROM teams WHERE id = ?').get(user.team_id) as
    | { client_id: string | null; job_opening_id: string | null }
    | undefined;
  const nowIso = new Date().toISOString();
  const update = db.prepare(`
    UPDATE candidate_leads
    SET assigned_to = ?, assigned_at = ?, batch_number = 0, batch_unlocked = 0,
        client_id = COALESCE(client_id, ?), job_opening_id = COALESCE(job_opening_id, ?), updated_at = ?
    WHERE id = ? AND assigned_to IS NULL
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const lead of leads) {
      update.run(userId, nowIso, team?.client_id || null, team?.job_opening_id || null, nowIso, String(lead.id));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  recomputeFreelancerBatches(userId);
  return leads.length;
}

function notifyUser(userId: string, title: string, message: string, leadId: string | null = null): void {
  db.prepare('INSERT INTO notifications (id, user_id, type, title, message, lead_id) VALUES (?, ?, ?, ?, ?, ?)').run(
    crypto.randomUUID(),
    userId,
    'system',
    title,
    message,
    leadId
  );
}

function formatDurationHuman(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatDisplayTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function getIstDateKey(iso?: string): string {
  return new Date(iso || Date.now()).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function getSupervisorRecipients(teamId: string | null): string[] {
  const recipients = new Set<string>();
  const admins = db.prepare("SELECT id FROM profiles WHERE role = 'admin' AND is_active = 1").all() as Array<{ id: string }>;
  for (const a of admins) recipients.add(String(a.id));

  if (teamId) {
    const teamLeads = db
      .prepare("SELECT id FROM profiles WHERE role = 'team_lead' AND is_active = 1 AND team_id = ?")
      .all(teamId) as Array<{ id: string }>;
    for (const tl of teamLeads) recipients.add(String(tl.id));

    const teamRow = db.prepare('SELECT lead_id FROM teams WHERE id = ? AND lead_id IS NOT NULL').get(teamId) as
      | { lead_id: string }
      | undefined;
    if (teamRow?.lead_id) {
      const leadProfile = db.prepare('SELECT id FROM profiles WHERE id = ? AND is_active = 1').get(teamRow.lead_id) as
        | { id: string }
        | undefined;
      if (leadProfile) recipients.add(String(leadProfile.id));
    }
  }
  return Array.from(recipients);
}

function openFreelancerWorkSession(user: { id: string; full_name: string; role: string; team_id: string | null; team_name?: string }): string | null {
  if (user.role !== 'recruiter') return null;
  const nowIso = new Date().toISOString();

  // Close any stale active sessions from a previous tab close / crash using their last_seen_at
  const staleSessions = db
    .prepare("SELECT id, login_at, last_seen_at FROM freelancer_work_sessions WHERE recruiter_id = ? AND status = 'active'")
    .all(user.id) as Array<{ id: string; login_at: string; last_seen_at: string }>;
  const closeStaleStmt = db.prepare(`
    UPDATE freelancer_work_sessions
    SET status = 'completed', logout_at = ?, duration_seconds = ?, logout_reason = 'auto_closed'
    WHERE id = ?
  `);
  for (const s of staleSessions) {
    const endIso = s.last_seen_at || s.login_at;
    const dur = Math.max(0, Math.round((new Date(endIso).getTime() - new Date(s.login_at).getTime()) / 1000));
    closeStaleStmt.run(endIso, dur, s.id);
  }

  const sessionId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO freelancer_work_sessions (id, recruiter_id, team_id, work_date, login_at, last_seen_at, status)
    VALUES (?, ?, ?, ?, ?, ?, 'active')
  `).run(sessionId, user.id, user.team_id || null, getIstDateKey(nowIso), nowIso, nowIso);

  const teamLabel = user.team_name ? ` (${user.team_name})` : '';
  const recipients = getSupervisorRecipients(user.team_id);
  for (const rid of recipients) {
    notifyUser(
      rid,
      `Freelancer Login: ${user.full_name}`,
      `${user.full_name}${teamLabel} logged in at ${formatDisplayTime(nowIso)}.`
    );
  }
  return sessionId;
}

function closeFreelancerWorkSession(
  user: { id: string; full_name: string; role: string; team_id: string | null },
  rawReason: string
): { id: string; login_at: string; logout_at: string; duration_seconds: number; logout_reason: string } | null {
  if (user.role !== 'recruiter') return null;
  const nowIso = new Date().toISOString();
  const reason = rawReason === 'timeout' ? 'timeout' : 'manual';

  const active = db
    .prepare(`
      SELECT ws.id, ws.login_at, ws.team_id, t.name as team_name
      FROM freelancer_work_sessions ws
      LEFT JOIN teams t ON t.id = ws.team_id
      WHERE ws.recruiter_id = ? AND ws.status = 'active'
      ORDER BY ws.login_at DESC
      LIMIT 1
    `)
    .get(user.id) as { id: string; login_at: string; team_id: string | null; team_name?: string | null } | undefined;

  if (!active) return null;

  const durationSeconds = Math.max(0, Math.round((new Date(nowIso).getTime() - new Date(active.login_at).getTime()) / 1000));
  db.prepare(`
    UPDATE freelancer_work_sessions
    SET status = 'completed', logout_at = ?, last_seen_at = ?, duration_seconds = ?, logout_reason = ?
    WHERE id = ?
  `).run(nowIso, nowIso, durationSeconds, reason, active.id);

  const teamLabel = active.team_name ? ` (${active.team_name})` : '';
  const reasonNote = reason === 'timeout' ? ' • inactivity timeout' : '';
  const recipients = getSupervisorRecipients(active.team_id || user.team_id);
  for (const rid of recipients) {
    notifyUser(
      rid,
      `Freelancer Logout: ${user.full_name}`,
      `${user.full_name}${teamLabel} logged out at ${formatDisplayTime(nowIso)} (in: ${formatDisplayTime(active.login_at)}${reasonNote}). Hours worked: ${formatDurationHuman(durationSeconds)}.`
    );
  }
  return {
    id: active.id,
    login_at: active.login_at,
    logout_at: nowIso,
    duration_seconds: durationSeconds,
    logout_reason: reason,
  };
}

function runAutomation(): void {
  const pendingDays = Math.max(1, Math.round(numericSetting('pending_pool_days', 2)));
  const stalePending = db
    .prepare(`
      SELECT id, full_name, team_id, client_id, assigned_to
      FROM candidate_leads
      WHERE classification = 'pending'
        AND pending_since IS NOT NULL
        AND COALESCE(is_shared_pool, 0) = 0
        AND COALESCE(lead_kind, 'team') != 'shared_pool'
        AND COALESCE(do_not_contact, 0) = 0
        AND status NOT IN ('Joined', 'Selected', 'Offer Released', 'Interview Scheduled')
    `)
    .all() as Array<Record<string, unknown>>;

  const moveStmt = db.prepare(`
    UPDATE candidate_leads
    SET is_shared_pool = 1,
        origin_team_id = COALESCE(origin_team_id, team_id),
        origin_client_id = COALESCE(origin_client_id, client_id),
        assigned_to = NULL,
        assigned_at = NULL,
        batch_number = 0,
        batch_unlocked = 0,
        pool_claimed_at = NULL,
        last_remark = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `);
  const histStmt = db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, ?, ?, ?, NULL, 'System Automation')
  `);

  for (const lead of stalePending) {
    if (workingDaysBetween(String(lead.pending_since || ''), new Date().toISOString()) < pendingDays) continue;
    const pendingNote = `Moved to shared lead pool after ${pendingDays} working days without conversion`;
    moveStmt.run(pendingNote, String(lead.id));
    if (lead.assigned_to) recomputeFreelancerBatches(String(lead.assigned_to));
    histStmt.run(
      crypto.randomUUID(),
      String(lead.id),
      'Pending',
      'Shared Pool',
      pendingNote
    );
  }

  const staleDays = Math.max(1, Math.round(numericSetting('stale_pool_days', 3)));
  const nowIso = new Date().toISOString();
  const keepStatuses = new Set(['Interview Scheduled', 'Selected', 'Offer Released', 'Joined', 'Rejected', 'Not Interested']);
  const staleCandidates = db
    .prepare(`
      SELECT id, status, assigned_to, last_contacted_at, next_follow_up_at, interview_at, assigned_at, updated_at
      FROM candidate_leads
      WHERE assigned_to IS NOT NULL
        AND COALESCE(is_shared_pool, 0) = 0
        AND COALESCE(lead_kind, 'team') != 'shared_pool'
        AND COALESCE(do_not_contact, 0) = 0
    `)
    .all() as Array<Record<string, unknown>>;

  const staleMoveStmt = db.prepare(`
    UPDATE candidate_leads
    SET is_shared_pool = 1,
        origin_team_id = COALESCE(origin_team_id, team_id),
        origin_client_id = COALESCE(origin_client_id, client_id),
        assigned_to = NULL,
        assigned_at = NULL,
        batch_number = 0,
        batch_unlocked = 0,
        pool_claimed_at = NULL,
        last_remark = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `);

  for (const lead of staleCandidates) {
    const status = String(lead.status || '');
    if (keepStatuses.has(status)) continue;
    const followUpAt = lead.next_follow_up_at ? new Date(String(lead.next_follow_up_at)) : null;
    if (followUpAt && !Number.isNaN(followUpAt.getTime()) && followUpAt.getTime() > Date.now()) continue;
    const stamps = [lead.last_contacted_at, lead.updated_at, lead.interview_at, lead.assigned_at]
      .map((v) => (v ? new Date(String(v)).getTime() : NaN))
      .filter((t) => Number.isFinite(t));
    if (!stamps.length) continue;
    const lastActivityIso = new Date(Math.max(...stamps)).toISOString();
    if (workingDaysBetween(lastActivityIso, nowIso) < staleDays) continue;
    const note = `Returned to shared pool: no response or updates for ${staleDays}+ days (last status: ${status || 'New Lead'}, last activity ${lastActivityIso.slice(0, 10)})`;
    staleMoveStmt.run(note, String(lead.id));
    if (lead.assigned_to) recomputeFreelancerBatches(String(lead.assigned_to));
    histStmt.run(
      crypto.randomUUID(),
      String(lead.id),
      status || 'New Lead',
      'Shared Pool',
      note
    );
  }

  if (incentivesEnabled()) {
    db.prepare(`
      UPDATE recruiter_earnings
      SET candidate_tenure_completed = 1,
          status = CASE WHEN status = 'pending' THEN 'eligible' ELSE status END,
          updated_at = datetime('now')
      WHERE status = 'pending'
        AND datetime(candidate_joined_at, '+' || vesting_days_required || ' days') <= datetime('now')
    `).run();
    db.prepare(`
      UPDATE login_bonus_credits
      SET status = 'eligible', updated_at = datetime('now')
      WHERE status = 'pending'
        AND datetime(created_at, '+' || ? || ' days') <= datetime('now')
    `).run(String(retentionDays()));
  }
}

function enrichLeadRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    full_name: String(row.full_name),
    phone: String(row.phone),
    normalized_phone: String(row.normalized_phone),
    email: String(row.email || ''),
    education: String(row.education || ''),
    city: String(row.city || ''),
    preferred_language: String(row.preferred_language),
    status: String(row.status),
    slot: String(row.slot || 'unclassified'),
    slot2_reason: String(row.slot2_reason || ''),
    referred_by: row.referred_by ? String(row.referred_by) : null,
    referred_by_name: row.referred_by_name ? String(row.referred_by_name) : undefined,
    team_id: row.team_id ? String(row.team_id) : null,
    team_name: row.team_name ? String(row.team_name) : undefined,
    client_id: row.client_id ? String(row.client_id) : null,
    client_name: row.client_name ? String(row.client_name) : undefined,
    assigned_to: row.assigned_to ? String(row.assigned_to) : null,
    assigned_to_name: row.assigned_to_name ? String(row.assigned_to_name) : undefined,
    job_opening_id: row.job_opening_id ? String(row.job_opening_id) : null,
    job_title: row.job_title ? String(row.job_title) : undefined,
    job_description: row.job_description ? String(row.job_description) : undefined,
    job_city: row.job_city ? String(row.job_city) : undefined,
    job_department: row.job_department ? String(row.job_department) : undefined,
    job_salary_range: row.job_salary_range ? String(row.job_salary_range) : undefined,
    job_min_education: row.job_min_education ? String(row.job_min_education) : undefined,
    job_required_languages: row.job_required_languages ? parseJsonArray(row.job_required_languages) : undefined,
    job_positions_open: row.job_positions_total !== undefined && row.job_positions_total !== null
      ? Math.max(0, Number(row.job_positions_total) - Number(row.job_positions_filled || 0))
      : undefined,
    source_batch: String(row.source_batch || ''),
    last_remark: String(row.last_remark || ''),
    last_contacted_at: row.last_contacted_at ? String(row.last_contacted_at) : null,
    next_follow_up_at: row.next_follow_up_at ? String(row.next_follow_up_at) : null,
    assigned_at: row.assigned_at ? String(row.assigned_at) : null,
    carryover_expires_at: row.carryover_expires_at ? String(row.carryover_expires_at) : null,
    circulation_count: Number(row.circulation_count || 0),
    joined_company_at: row.joined_company_at ? String(row.joined_company_at) : null,
    vesting_days_required: Number(row.vesting_days_required || 60),
    occupation: String(row.occupation || ''),
    job_preference: String(row.job_preference || ''),
    region: String(row.region || ''),
    consent_given: Boolean(row.consent_given),
    do_not_contact: Boolean(row.do_not_contact),
    rejection_reason: String(row.rejection_reason || ''),
    classification: String(row.classification || 'unclassified'),
    pending_since: row.pending_since ? String(row.pending_since) : null,
    processed_at: row.processed_at ? String(row.processed_at) : null,
    batch_number: Number(row.batch_number || 0),
    batch_unlocked: Boolean(row.batch_unlocked),
    is_shared_pool: Boolean(row.is_shared_pool),
    pool_claimed_at: row.pool_claimed_at ? String(row.pool_claimed_at) : null,
    origin_team_id: row.origin_team_id ? String(row.origin_team_id) : null,
    origin_client_id: row.origin_client_id ? String(row.origin_client_id) : null,
    lead_kind: String(row.lead_kind || 'team'),
    referral_status: String(row.referral_status || 'pending'),
    interview_at: row.interview_at ? String(row.interview_at) : null,
    interview_note: String(row.interview_note || ''),
    interview_status: String(row.interview_status || ''),
    resume_file: String(row.resume_file || ''),
    resume_name: String(row.resume_name || ''),
    client_exported_at: row.client_exported_at ? String(row.client_exported_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

const LEAD_SELECT_SQL = `
  SELECT cl.*,
         t.name as team_name,
         c.name as client_name,
         p.full_name as assigned_to_name,
         ref.full_name as referred_by_name,
         j.title as job_title,
         j.description as job_description,
         j.city as job_city,
         j.department as job_department,
         j.salary_range as job_salary_range,
         j.min_education as job_min_education,
         j.required_languages as job_required_languages,
         j.positions_total as job_positions_total,
         j.positions_filled as job_positions_filled
  FROM candidate_leads cl
  LEFT JOIN teams t ON t.id = cl.team_id
  LEFT JOIN client_companies c ON c.id = cl.client_id
  LEFT JOIN profiles p ON p.id = cl.assigned_to
  LEFT JOIN profiles ref ON ref.id = cl.referred_by
  LEFT JOIN job_openings j ON j.id = COALESCE(cl.job_opening_id, t.job_opening_id)
`;

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', database: 'sqlite', timestamp: new Date().toISOString() });
});

// ======================== AUTHENTICATION ========================
app.get('/api/auth/setup-status', (_req, res) => {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM profiles').get() as { cnt: number };
  res.json({ needsInitialSetup: Number(row?.cnt || 0) === 0 });
});

app.post('/api/auth/setup-admin', (req, res) => {
  const fullName = String(req.body?.full_name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const phone = String(req.body?.phone || '').trim();

  if (!fullName || !email || password.length < 8) {
    res.status(400).json({ error: 'Full name, email, and a password of at least 8 characters are required' });
    return;
  }

  let createdUser: ReturnType<typeof mapProfileRow> | null = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM profiles').get() as { cnt: number };
    if (Number(countRow?.cnt || 0) > 0) {
      db.exec('ROLLBACK');
      res.status(403).json({ error: 'Initial administrator setup has already been completed' });
      return;
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO profiles (id, full_name, email, password_hash, phone, role, team_id, languages, daily_target, weekly_target, monthly_target, notice_period_days, notice_start_date, is_active, last_active_at)
      VALUES (?, ?, ?, ?, ?, 'admin', NULL, '["English"]', 0, 0, 0, 30, ?, 1, ?)
    `).run(id, fullName, email, hashPassword(password), phone, nowIso, nowIso);

    const row = db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as Record<string, unknown>;
    createdUser = mapProfileRow(row);
    writeAuditLog(createdUser, 'INITIAL_ADMIN_CREATED', 'profile', id, { email });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  const { token, expiresAt } = signToken(createdUser.id, createdUser.role);
  res.status(201).json({ user: createdUser, token, expiresAt, mode: 'local-sqlite' });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }

  const row = db
    .prepare(`
      SELECT p.*, t.name as team_name
      FROM profiles p
      LEFT JOIN teams t ON t.id = p.team_id
      WHERE lower(p.email) = ?
    `)
    .get(email) as Record<string, unknown> | undefined;

  if (!row || !verifyPassword(password, String(row.password_hash || ''))) {
    logSecurityEvent({
      actorName: email,
      eventType: 'login_failed',
      req,
      detail: { email, reason: 'invalid_credentials' },
    });
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  if (!row.is_active) {
    logSecurityEvent({
      actorId: String(row.id),
      actorName: email,
      actorRole: String(row.role || ''),
      eventType: 'login_failed',
      req,
      detail: { email, reason: 'account_deactivated' },
    });
    res.status(403).json({ error: 'Your account has been deactivated. Contact an Administrator.' });
    return;
  }

  db.prepare('UPDATE profiles SET last_active_at = ? WHERE id = ?').run(new Date().toISOString(), String(row.id));

  const user = {
    ...mapProfileRow(row),
    team_name: row.team_name ? String(row.team_name) : undefined,
  };
  const { token, expiresAt } = signToken(user.id, user.role);

  writeAuditLog(user, 'USER_LOGIN', 'profile', user.id, { email: user.email, team_id: user.team_id });
  logSecurityEvent({
    actorId: user.id,
    actorName: user.full_name || user.email,
    actorRole: user.role,
    eventType: 'login_success',
    req,
    detail: { email: user.email, team_id: user.team_id },
  });

  const loginBonus = creditDailyLoginBonus(user);
  const workSessionId = openFreelancerWorkSession(user);

  res.json({ user, token, expiresAt, mode: 'local-sqlite', loginBonus, workSessionId });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const team = u.team_id
    ? (db.prepare('SELECT name FROM teams WHERE id = ?').get(u.team_id) as { name: string } | undefined)
    : undefined;
  res.json({ user: { ...u, team_name: team?.name } });
});

app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters long' });
    return;
  }

  const row = db.prepare('SELECT password_hash FROM profiles WHERE id = ?').get(req.user!.id) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect' });
    return;
  }

  const newHash = hashPassword(newPassword);
  db.prepare("UPDATE profiles SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(newHash, req.user!.id);
  writeAuditLog(req.user!, 'PASSWORD_CHANGED', 'profile', req.user!.id, {});
  res.json({ ok: true });
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  const reason = String(req.body?.reason || 'manual').toLowerCase().includes('timeout') ? 'timeout' : 'manual';
  const session = closeFreelancerWorkSession(req.user!, reason);
  writeAuditLog(req.user!, 'USER_LOGOUT', 'profile', req.user!.id, {
    reason,
    ...(session ? { work_session_id: session.id, duration_seconds: session.duration_seconds, login_at: session.login_at, logout_at: session.logout_at } : {}),
  });
  res.json({ ok: true, session });
});

// ======================== FREELANCER WORK SESSIONS (ATTENDANCE & HOURS) ========================
app.get('/api/work-sessions', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const period = String(req.query.period || 'today'); // 'today' | '7d' | 'all'
  const teamIdFilter = req.query.teamId ? String(req.query.teamId) : '';
  const recruiterIdFilter = req.query.recruiterId ? String(req.query.recruiterId) : '';

  const where: string[] = ["p.role = 'recruiter'"];
  const params: Array<string | number> = [];

  if (u.role === 'team_lead') {
    const ownedTeams = getLeadTeamIdsForLead(u.id);
    if (ownedTeams.length === 0) {
      res.json({ sessions: [], summary: [], totals: { totalSessions: 0, activeNow: 0, totalSeconds: 0, uniqueFreelancers: 0 } });
      return;
    }
    where.push(`COALESCE(ws.team_id, p.team_id) IN (${ownedTeams.map(() => '?').join(',')})`);
    params.push(...ownedTeams);
  } else if (teamIdFilter) {
    where.push('COALESCE(ws.team_id, p.team_id) = ?');
    params.push(teamIdFilter);
  }

  if (recruiterIdFilter) {
    where.push('ws.recruiter_id = ?');
    params.push(recruiterIdFilter);
  }

  const todayKey = getIstDateKey();
  if (period === 'today') {
    where.push('ws.work_date = ?');
    params.push(todayKey);
  } else if (period === '7d') {
    const weekAgo = getIstDateKey(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString());
    where.push('ws.work_date >= ?');
    params.push(weekAgo);
  }

  const rows = db
    .prepare(`
      SELECT ws.*, p.full_name as recruiter_name, p.email as recruiter_email, t.name as team_name
      FROM freelancer_work_sessions ws
      JOIN profiles p ON p.id = ws.recruiter_id
      LEFT JOIN teams t ON t.id = COALESCE(ws.team_id, p.team_id)
      WHERE ${where.join(' AND ')}
      ORDER BY ws.login_at DESC
      LIMIT 300
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const nowMs = Date.now();
  const sessions = rows.map((r) => {
    const status = String(r.status);
    const loginAt = String(r.login_at);
    const logoutAt = r.logout_at ? String(r.logout_at) : null;
    const durationSeconds =
      status === 'active'
        ? Math.max(0, Math.round((nowMs - new Date(loginAt).getTime()) / 1000))
        : Number(r.duration_seconds || 0);
    return {
      id: String(r.id),
      recruiter_id: String(r.recruiter_id),
      recruiter_name: String(r.recruiter_name),
      recruiter_email: String(r.recruiter_email),
      team_id: r.team_id ? String(r.team_id) : null,
      team_name: r.team_name ? String(r.team_name) : 'Unassigned',
      work_date: String(r.work_date),
      login_at: loginAt,
      logout_at: logoutAt,
      last_seen_at: String(r.last_seen_at || loginAt),
      duration_seconds: durationSeconds,
      logout_reason: String(r.logout_reason || ''),
      status: status as 'active' | 'completed',
    };
  });

  // Per-freelancer summary across the filtered sessions
  const summaryMap = new Map<
    string,
    {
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
  >();

  for (const s of sessions) {
    const existing = summaryMap.get(s.recruiter_id);
    if (!existing) {
      summaryMap.set(s.recruiter_id, {
        recruiter_id: s.recruiter_id,
        recruiter_name: s.recruiter_name,
        recruiter_email: s.recruiter_email,
        team_name: s.team_name,
        sessions_count: 1,
        total_seconds: s.duration_seconds,
        is_online: s.status === 'active',
        first_login_at: s.login_at,
        last_logout_at: s.logout_at,
        last_seen_at: s.last_seen_at,
      });
    } else {
      existing.sessions_count += 1;
      existing.total_seconds += s.duration_seconds;
      existing.is_online = existing.is_online || s.status === 'active';
      if (s.login_at < existing.first_login_at) existing.first_login_at = s.login_at;
      if (s.logout_at && (!existing.last_logout_at || s.logout_at > existing.last_logout_at)) {
        existing.last_logout_at = s.logout_at;
      }
      if (s.last_seen_at > existing.last_seen_at) existing.last_seen_at = s.last_seen_at;
    }
  }

  const summary = Array.from(summaryMap.values()).sort((a, b) => {
    if (a.is_online !== b.is_online) return a.is_online ? -1 : 1;
    return b.total_seconds - a.total_seconds;
  });

  const totals = {
    totalSessions: sessions.length,
    activeNow: summary.filter((s) => s.is_online).length,
    totalSeconds: sessions.reduce((acc, s) => acc + s.duration_seconds, 0),
    uniqueFreelancers: summary.length,
  };

  res.json({ sessions, summary, totals });
});

// ======================== TEAMS (CLIENT + ROLE LINKED) ========================
app.get('/api/teams', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  let rows: Array<Record<string, unknown>> = [];
  const baseSql = `
    SELECT t.*,
           p.full_name as lead_name,
           p.phone as lead_phone,
           p.email as lead_email,
           c.name as client_name,
           j.title as job_title
    FROM teams t
    LEFT JOIN profiles p ON p.id = t.lead_id
    LEFT JOIN client_companies c ON c.id = t.client_id
    LEFT JOIN job_openings j ON j.id = t.job_opening_id
  `;
  if (u.role === 'admin') {
    rows = db.prepare(`${baseSql} ORDER BY t.name`).all() as Array<Record<string, unknown>>;
  } else if (u.role === 'team_lead') {
    rows = db.prepare(`${baseSql} WHERE t.lead_id = ? ORDER BY t.name`).all(u.id) as Array<Record<string, unknown>>;
  } else if (u.team_id) {
    rows = db.prepare(`${baseSql} WHERE t.id = ?`).all(u.team_id) as Array<Record<string, unknown>>;
  }
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      region: String(r.region),
      description: String(r.description || ''),
      lead_id: r.lead_id ? String(r.lead_id) : null,
      lead_name: r.lead_name ? String(r.lead_name) : undefined,
      lead_phone: r.lead_phone ? String(r.lead_phone) : null,
      lead_email: r.lead_email ? String(r.lead_email) : null,
      client_id: r.client_id ? String(r.client_id) : null,
      client_name: r.client_name ? String(r.client_name) : undefined,
      job_opening_id: r.job_opening_id ? String(r.job_opening_id) : null,
      job_title: r.job_title ? String(r.job_title) : undefined,
      daily_recruiter_quota: Number(r.daily_recruiter_quota || 10),
      carryover_days: Number(r.carryover_days || 2),
      daily_target: Number(r.daily_target || 100),
      resume_required: Boolean(r.resume_required),
      is_active: Boolean(r.is_active),
      created_at: String(r.created_at),
    }))
  );
});

// List all teams briefly so Team Leads know target client teams for Slot 2 cross-client circulation
app.get('/api/teams/circulation-targets', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT t.id, t.name, t.region, t.lead_id, p.full_name as lead_name,
             t.client_id, c.name as client_name, t.job_opening_id, j.title as job_title
      FROM teams t
      LEFT JOIN profiles p ON p.id = t.lead_id
      LEFT JOIN client_companies c ON c.id = t.client_id
      LEFT JOIN job_openings j ON j.id = t.job_opening_id
      WHERE t.is_active = 1
      ORDER BY c.name, t.name
    `)
    .all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      region: String(r.region),
      lead_id: r.lead_id ? String(r.lead_id) : null,
      lead_name: r.lead_name ? String(r.lead_name) : 'Unassigned TL',
      client_id: r.client_id ? String(r.client_id) : null,
      client_name: r.client_name ? String(r.client_name) : 'General Client',
      job_opening_id: r.job_opening_id ? String(r.job_opening_id) : null,
      job_title: r.job_title ? String(r.job_title) : 'General Role',
      is_own: req.user?.role === 'team_lead' && String(r.lead_id || '') === req.user.id,
    }))
  );
});

app.get('/api/teams/transfer-targets', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT t.id, t.name, t.region, t.client_id, c.name as client_name, t.job_opening_id, j.title as job_title
      FROM teams t
      LEFT JOIN client_companies c ON c.id = t.client_id
      LEFT JOIN job_openings j ON j.id = t.job_opening_id
      WHERE t.is_active = 1 AND t.id != ?
      ORDER BY c.name, t.name
    `)
    .all(req.user!.team_id || '') as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      region: String(r.region),
      client_id: r.client_id ? String(r.client_id) : null,
      client_name: r.client_name ? String(r.client_name) : 'General Client',
      job_opening_id: r.job_opening_id ? String(r.job_opening_id) : null,
      job_title: r.job_title ? String(r.job_title) : 'General Role',
    }))
  );
});

app.post('/api/teams', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const { name, region, description, lead_id, client_id, job_opening_id, daily_recruiter_quota, carryover_days, daily_target, resume_required } = req.body || {};
  if (!name) {
    res.status(400).json({ error: 'Team name is required' });
    return;
  }
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO teams (id, name, region, description, lead_id, client_id, job_opening_id, daily_recruiter_quota, carryover_days, daily_target, resume_required, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    id,
    String(name).trim(),
    String(region || 'Pan India'),
    String(description || ''),
    lead_id || null,
    client_id || null,
    job_opening_id || null,
    Number(daily_recruiter_quota || 10),
    Number(carryover_days || 2),
    Number(daily_target || 100),
    resume_required ? 1 : 0
  );

  if (lead_id) {
    db.prepare('UPDATE profiles SET team_id = ? WHERE id = ?').run(id, String(lead_id));
  }

  writeAuditLog(req.user!, 'TEAM_CREATED', 'team', id, { name, client_id, job_opening_id });
  res.status(201).json({ id });
});

app.patch('/api/teams/:id', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const teamId = String(req.params.id);
  const u = req.user!;
  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (!owned.includes(teamId)) {
      res.status(403).json({ error: 'Cannot modify another team' });
      return;
    }
  }
  const existing = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Team not found' });
    return;
  }

  const dailyTarget = req.body?.daily_target !== undefined ? Number(req.body.daily_target) : Number(existing.daily_target);
  const dailyRecruiterQuota =
    req.body?.daily_recruiter_quota !== undefined ? Number(req.body.daily_recruiter_quota) : Number(existing.daily_recruiter_quota || 10);
  const carryoverDays =
    req.body?.carryover_days !== undefined ? Number(req.body.carryover_days) : Number(existing.carryover_days || 2);
  const name = u.role === 'admin' && req.body?.name ? String(req.body.name) : String(existing.name);
  const region = u.role === 'admin' && req.body?.region ? String(req.body.region) : String(existing.region);
  const description = req.body?.description !== undefined ? String(req.body.description) : String(existing.description);
  const leadId = u.role === 'admin' && req.body?.lead_id !== undefined ? req.body.lead_id : existing.lead_id;
  const clientId = u.role === 'admin' && req.body?.client_id !== undefined ? req.body.client_id : existing.client_id;
  const jobOpeningId = u.role === 'admin' && req.body?.job_opening_id !== undefined ? req.body.job_opening_id : existing.job_opening_id;
  const isActive = u.role === 'admin' && req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active);
  const resumeRequired = u.role === 'admin' && req.body?.resume_required !== undefined ? (req.body.resume_required ? 1 : 0) : Number(existing.resume_required || 0);

  db.prepare(`
    UPDATE teams
    SET name = ?, region = ?, description = ?, lead_id = ?, client_id = ?, job_opening_id = ?,
        daily_recruiter_quota = ?, carryover_days = ?, daily_target = ?, resume_required = ?, is_active = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(name, region, description, leadId, clientId, jobOpeningId, dailyRecruiterQuota, carryoverDays, dailyTarget, resumeRequired, isActive, teamId);

  writeAuditLog(u, 'TEAM_UPDATED', 'team', teamId, { team_id: teamId, daily_target: dailyTarget, daily_recruiter_quota: dailyRecruiterQuota });
  res.json({ ok: true });
});

// ======================== USERS ========================
app.get('/api/users', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  let rows: Array<Record<string, unknown>> = [];
  const baseSql = `
    SELECT p.*, t.name as team_name
    FROM profiles p
    LEFT JOIN teams t ON t.id = p.team_id
  `;

  if (u.role === 'admin') {
    rows = db.prepare(`${baseSql} ORDER BY p.role, p.full_name`).all() as Array<Record<string, unknown>>;
  } else if (u.role === 'team_lead') {
    const ownedTeams = getLeadTeamIdsForLead(u.id);
    if (ownedTeams.length === 0) {
      rows = db.prepare(`${baseSql} WHERE p.id = ?`).all(u.id) as Array<Record<string, unknown>>;
    } else {
      const placeholders = ownedTeams.map(() => '?').join(',');
      rows = db
        .prepare(`${baseSql} WHERE p.id = ? OR p.team_id IN (${placeholders}) ORDER BY p.role, p.full_name`)
        .all(u.id, ...ownedTeams) as Array<Record<string, unknown>>;
    }
  } else {
    rows = db.prepare(`${baseSql} WHERE p.id = ?`).all(u.id) as Array<Record<string, unknown>>;
  }

  res.json(
    rows.map((r) => ({
      ...mapProfileRow(r),
      team_name: r.team_name ? String(r.team_name) : undefined,
    }))
  );
});

app.post('/api/users', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const {
    full_name,
    email,
    password,
    phone,
    role,
    team_id,
    languages,
    region,
    daily_target,
    weekly_target,
    monthly_target,
    notice_start_date,
  } = req.body || {};

  if (!full_name || !email || !password || !role) {
    res.status(400).json({ error: 'Name, email, password, and role are required' });
    return;
  }
  if (!['admin', 'team_lead', 'recruiter'].includes(role)) {
    res.status(400).json({ error: 'Invalid role' });
    return;
  }
  const cleanEmail = String(email).trim().toLowerCase();
  const exists = db.prepare('SELECT id FROM profiles WHERE lower(email) = ?').get(cleanEmail);
  if (exists) {
    res.status(409).json({ error: 'A user with this email already exists' });
    return;
  }

  const id = crypto.randomUUID();
  const daily = Number(daily_target ?? 10);
  const noticeDays = 0;
  const noticeStart = notice_start_date ? String(notice_start_date) : new Date().toISOString();

  db.prepare(`
    INSERT INTO profiles (id, full_name, email, password_hash, phone, role, team_id, languages, region, daily_target, weekly_target, monthly_target, notice_period_days, notice_start_date, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    id,
    String(full_name).trim(),
    cleanEmail,
    hashPassword(String(password)),
    String(phone || ''),
    role,
    team_id || null,
    JSON.stringify(Array.isArray(languages) ? languages : []),
    String(region || '').trim(),
    daily,
    Number(weekly_target ?? daily * 5),
    Number(monthly_target ?? daily * 20),
    noticeDays,
    noticeStart
  );

  if (role === 'team_lead' && team_id) {
    db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(id, team_id);
  }

  writeAuditLog(req.user!, 'USER_CREATED', 'profile', id, { email: cleanEmail, role, team_id, notice_period_days: noticeDays });
  res.status(201).json({ id });
});

app.patch('/api/users/:id', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const targetId = String(req.params.id);
  const u = req.user!;
  const existing = db.prepare('SELECT * FROM profiles WHERE id = ?').get(targetId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (String(existing.role) !== 'recruiter' || !existing.team_id || !owned.includes(String(existing.team_id))) {
      res.status(403).json({ error: 'Team Leads can only manage recruiters in their own team' });
      return;
    }
  }

  const body = req.body || {};
  const fullName = body.full_name !== undefined ? String(body.full_name).trim() : String(existing.full_name);
  const phone = body.phone !== undefined ? String(body.phone) : String(existing.phone || '');
  const role = u.role === 'admin' && body.role ? String(body.role) : String(existing.role);
  const teamId = u.role === 'admin' && body.team_id !== undefined
    ? (body.team_id ? String(body.team_id) : null)
    : (existing.team_id ? String(existing.team_id) : null);
  const languages = body.languages !== undefined ? JSON.stringify(body.languages) : String(existing.languages);
  const region = body.region !== undefined ? String(body.region).trim() : String(existing.region || '');
  const dailyTarget = body.daily_target !== undefined ? Number(body.daily_target) : Number(existing.daily_target);
  const weeklyTarget = body.weekly_target !== undefined ? Number(body.weekly_target) : dailyTarget * 5;
  const monthlyTarget = body.monthly_target !== undefined ? Number(body.monthly_target) : dailyTarget * 20;
  const noticeDays = 0;
  const noticeStartDate =
    u.role === 'admin' && body.notice_start_date !== undefined ? String(body.notice_start_date) : String(existing.notice_start_date || existing.created_at);
  const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
  const passwordHash = u.role === 'admin' && body.new_password ? hashPassword(String(body.new_password)) : String(existing.password_hash);

  db.prepare(`
    UPDATE profiles
    SET full_name = ?, phone = ?, role = ?, team_id = ?, languages = ?, region = ?,
        daily_target = ?, weekly_target = ?, monthly_target = ?,
        notice_period_days = ?, notice_start_date = ?, is_active = ?,
        password_hash = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(fullName, phone, role, teamId, languages, region, dailyTarget, weeklyTarget, monthlyTarget, noticeDays, noticeStartDate, isActive, passwordHash, targetId);

  if (role === 'team_lead' && teamId) {
    db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(targetId, String(teamId));
  }

  writeAuditLog(u, isActive === Number(existing.is_active) ? 'USER_UPDATED' : isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'profile', targetId, {
    team_id: teamId,
    is_active: Boolean(isActive),
    daily_target: dailyTarget,
  });

  res.json({ ok: true });
});

// ======================== CLIENTS & JOB OPENINGS ========================
app.get('/api/clients', requireAuth, (_req, res) => {
  const rows = db.prepare('SELECT * FROM client_companies ORDER BY name').all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      industry: String(r.industry),
      contact_person: String(r.contact_person),
      contact_email: String(r.contact_email),
      contact_phone: String(r.contact_phone),
      city: String(r.city),
      is_active: Boolean(r.is_active),
      created_at: String(r.created_at),
    }))
  );
});

app.post('/api/clients', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const { name, industry, contact_person, contact_email, contact_phone, city } = req.body || {};
  if (!name || !industry) {
    res.status(400).json({ error: 'Client name and industry are required' });
    return;
  }
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO client_companies (id, name, industry, contact_person, contact_email, contact_phone, city, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(id, String(name), String(industry), String(contact_person || ''), String(contact_email || ''), String(contact_phone || ''), String(city || ''));
  writeAuditLog(req.user!, 'CLIENT_CREATED', 'client_company', id, { name });
  res.status(201).json({ id });
});

app.get('/api/jobs', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const rows = db
    .prepare(`
      SELECT j.*, c.name as client_name
      FROM job_openings j
      LEFT JOIN client_companies c ON c.id = j.client_id
      ORDER BY j.created_at DESC
    `)
    .all() as Array<Record<string, unknown>>;

  let scoped = rows;
  if (u.role !== 'admin') {
    const team = u.team_id
      ? (db.prepare('SELECT client_id, job_opening_id FROM teams WHERE id = ?').get(u.team_id) as
          | { client_id: string | null; job_opening_id: string | null }
          | undefined)
      : undefined;
    const clientId = team?.client_id ? String(team.client_id) : null;
    const pinnedJobId = team?.job_opening_id ? String(team.job_opening_id) : null;
    scoped = rows.filter((r) => {
      const rowClient = r.client_id ? String(r.client_id) : null;
      const rowId = String(r.id);
      return (clientId && rowClient === clientId) || (pinnedJobId && rowId === pinnedJobId);
    });
  }

  res.json(
    scoped.map((r) => ({
      id: String(r.id),
      client_id: String(r.client_id),
      client_name: r.client_name ? String(r.client_name) : undefined,
      title: String(r.title),
      department: String(r.department),
      city: String(r.city),
      required_languages: parseJsonArray(r.required_languages),
      min_education: String(r.min_education),
      salary_range: String(r.salary_range),
      description: String(r.description || ''),
      positions_total: Number(r.positions_total),
      positions_filled: Number(r.positions_filled),
      status: String(r.status),
      created_at: String(r.created_at),
    }))
  );
});

app.post('/api/jobs', requireAuth, requireRole('team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const { title, department, city, required_languages, min_education, salary_range, positions_total, description } = req.body || {};
  const team = u.team_id
    ? (db.prepare('SELECT id, client_id, job_opening_id FROM teams WHERE id = ? AND is_active = 1').get(u.team_id) as
        | { id: string; client_id: string | null; job_opening_id: string | null }
        | undefined)
    : undefined;
  if (!team?.client_id) {
    res.status(400).json({ error: 'Your team is not linked to a client company. Ask Admin to assign one.' });
    return;
  }
  if (!title) {
    res.status(400).json({ error: 'Job title is required' });
    return;
  }
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO job_openings (id, client_id, title, department, city, required_languages, min_education, salary_range, description, positions_total, positions_filled, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'open')
  `).run(
    id,
    team.client_id,
    String(title),
    String(department || 'Operations'),
    String(city || 'Remote'),
    JSON.stringify(Array.isArray(required_languages) ? required_languages : ['English']),
    String(min_education || 'Graduate'),
    String(salary_range || 'Competitive'),
    String(description || ''),
    Number(positions_total || 5)
  );
  if (!team.job_opening_id) {
    db.prepare('UPDATE teams SET job_opening_id = ? WHERE id = ?').run(id, team.id);
  }
  writeAuditLog(u, 'JOB_OPENING_CREATED', 'job_opening', id, { title, client_id: team.client_id });
  res.status(201).json({ id });
});

app.patch('/api/jobs/:id', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM job_openings WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Job opening not found' });
    return;
  }
  if (u.role === 'team_lead') {
    const team = u.team_id
      ? (db.prepare('SELECT client_id FROM teams WHERE id = ?').get(u.team_id) as { client_id: string | null } | undefined)
      : undefined;
    if (!team?.client_id || String(existing.client_id) !== String(team.client_id)) {
      res.status(403).json({ error: 'You can only manage roles for your own client' });
      return;
    }
  }
  const body = req.body || {};
  db.prepare(`
    UPDATE job_openings SET status = ?, positions_total = ?, positions_filled = ?, description = COALESCE(?, description) WHERE id = ?
  `).run(
    body.status || existing.status,
    body.positions_total ?? existing.positions_total,
    body.positions_filled ?? existing.positions_filled,
    body.description !== undefined ? String(body.description) : null,
    id
  );
  writeAuditLog(u, 'JOB_OPENING_UPDATED', 'job_opening', id, body);
  res.json({ ok: true });
});

app.delete('/api/jobs/:id', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM job_openings WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Job opening not found' });
    return;
  }
  if (u.role === 'team_lead') {
    const team = u.team_id
      ? (db.prepare('SELECT client_id FROM teams WHERE id = ?').get(u.team_id) as { client_id: string | null } | undefined)
      : undefined;
    if (!team?.client_id || String(existing.client_id) !== String(team.client_id)) {
      res.status(403).json({ error: 'You can only delete roles for your own client' });
      return;
    }
  }
  db.prepare('UPDATE teams SET job_opening_id = NULL WHERE job_opening_id = ?').run(id);
  db.prepare('DELETE FROM job_openings WHERE id = ?').run(id);
  writeAuditLog(u, 'JOB_OPENING_DELETED', 'job_opening', id, { title: existing.title });
  res.json({ ok: true });
});

// ======================== CANDIDATE LEADS ========================
app.get('/api/leads', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (u.role === 'recruiter') {
    conditions.push('cl.assigned_to = ?');
    params.push(u.id);
  } else if (u.role === 'team_lead') {
    const ownedTeams = getLeadTeamIdsForLead(u.id);
    if (ownedTeams.length === 0) {
      res.json([]);
      return;
    }
    const placeholders = ownedTeams.map(() => '?').join(',');
    conditions.push(`(cl.team_id IN (${placeholders}) OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${placeholders})))`);
    params.push(...ownedTeams, ...ownedTeams);
  }

  const { teamId, status, slot, classification, language, assignedTo, search } = req.query;
  if (teamId && u.role === 'admin' && teamId !== 'all') {
    conditions.push('cl.team_id = ?');
    params.push(String(teamId));
  }
  if (status && status !== 'all') {
    conditions.push('cl.status = ?');
    params.push(String(status));
  }
  if (slot && slot !== 'all') {
    conditions.push('cl.slot = ?');
    params.push(String(slot));
  }
  if (classification && classification !== 'all') {
    conditions.push('cl.classification = ?');
    params.push(String(classification));
  }
  if (language && language !== 'all') {
    conditions.push('lower(cl.preferred_language) = lower(?)');
    params.push(String(language));
  }
  if (assignedTo && u.role !== 'recruiter') {
    if (assignedTo === 'unassigned') {
      conditions.push('cl.assigned_to IS NULL');
    } else if (assignedTo !== 'all') {
      conditions.push('cl.assigned_to = ?');
      params.push(String(assignedTo));
    }
  }
  if (search) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    conditions.push('(lower(cl.full_name) LIKE ? OR cl.phone LIKE ? OR lower(cl.city) LIKE ? OR lower(cl.preferred_language) LIKE ?)');
    params.push(q, q, q, q);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    ${LEAD_SELECT_SQL}
    ${whereClause}
    ORDER BY cl.updated_at DESC, cl.created_at DESC
  `;
  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  res.json(rows.map((r) => {
    const lead = enrichLeadRow(r);
    return u.role === 'recruiter' ? maskLeadContact(lead) : lead;
  }));
});

// Slot 2 Cross-Client Circulation Pool: TL sees Slot 2 leads across clients (with noted reasons)
app.get('/api/leads/slot2-pool', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const scope = String(req.query.scope || 'all');
  const u = req.user!;
  const owned = u.role === 'team_lead' ? getLeadTeamIdsForLead(u.id) : [];

  let sql = `${LEAD_SELECT_SQL} WHERE cl.slot = 'slot2_reason'`;
  const params: string[] = [];

  if (scope === 'other_clients' && u.role === 'team_lead' && owned.length > 0) {
    sql += ` AND (cl.team_id IS NULL OR cl.team_id NOT IN (${owned.map(() => '?').join(',')}))`;
    params.push(...owned);
  } else if (scope === 'own_team' && u.role === 'team_lead' && owned.length > 0) {
    sql += ` AND cl.team_id IN (${owned.map(() => '?').join(',')})`;
    params.push(...owned);
  }

  sql += ' ORDER BY cl.updated_at DESC';
  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  res.json(rows.map(enrichLeadRow));
});

app.get('/api/leads/circulations', requireAuth, requireRole('admin', 'team_lead'), (_req, res) => {
  const rows = db
    .prepare(`
      SELECT lc.*,
             cl.full_name as lead_name,
             ft.name as from_team_name,
             fc.name as from_client_name,
             tt.name as to_team_name,
             tc.name as to_client_name
      FROM lead_circulations lc
      LEFT JOIN candidate_leads cl ON cl.id = lc.lead_id
      LEFT JOIN teams ft ON ft.id = lc.from_team_id
      LEFT JOIN client_companies fc ON fc.id = lc.from_client_id
      LEFT JOIN teams tt ON tt.id = lc.to_team_id
      LEFT JOIN client_companies tc ON tc.id = lc.to_client_id
      ORDER BY lc.circulated_at DESC
      LIMIT 100
    `)
    .all();
  res.json(rows);
});

// Circulate Slot 2 leads to a different Team Lead / Client
app.post('/api/leads/circulate', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadIds: string[] = Array.isArray(req.body?.leadIds) ? (req.body.leadIds as unknown[]).map(String) : [];
  const toTeamId = String(req.body?.toTeamId || '');

  if (leadIds.length === 0 || !toTeamId) {
    res.status(400).json({ error: 'Select Slot 2 leads and a destination Team/Client' });
    return;
  }

  const targetTeam = db.prepare('SELECT * FROM teams WHERE id = ? AND is_active = 1').get(toTeamId) as Record<string, unknown> | undefined;
  if (!targetTeam) {
    res.status(404).json({ error: 'Destination team not found or inactive' });
    return;
  }

  const ph = leadIds.map(() => '?').join(',');
  const candidates = db
    .prepare(`SELECT * FROM candidate_leads WHERE id IN (${ph}) AND slot = 'slot2_reason'`)
    .all(...leadIds) as Array<Record<string, unknown>>;

  if (candidates.length === 0) {
    res.status(400).json({ error: 'No eligible Slot 2 leads found to circulate' });
    return;
  }

  const updateLead = db.prepare(`
    UPDATE candidate_leads
    SET team_id = ?,
        client_id = ?,
        job_opening_id = ?,
        assigned_to = NULL,
        assigned_at = NULL,
        carryover_expires_at = NULL,
        slot = 'unclassified',
        status = 'New Lead',
        circulation_count = circulation_count + 1,
        updated_at = datetime('now')
    WHERE id = ?
  `);

  const insertCirc = db.prepare(`
    INSERT INTO lead_circulations (id, lead_id, from_team_id, from_client_id, to_team_id, to_client_id, to_job_id, reason_summary, circulated_by, circulated_by_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertHist = db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, ?, 'New Lead', ?, ?, ?)
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const lead of candidates) {
      const id = String(lead.id);
      const reason = String(lead.slot2_reason || lead.last_remark || 'Circulated from Slot 2');
      const targetClientId = targetTeam.client_id ? String(targetTeam.client_id) : null;
      const targetJobId = targetTeam.job_opening_id ? String(targetTeam.job_opening_id) : null;
      const fromTeamId = lead.team_id ? String(lead.team_id) : null;
      const fromClientId = lead.client_id ? String(lead.client_id) : null;
      updateLead.run(toTeamId, targetClientId, targetJobId, id);
      insertCirc.run(
        crypto.randomUUID(),
        id,
        fromTeamId,
        fromClientId,
        toTeamId,
        targetClientId,
        targetJobId,
        reason,
        u.id,
        u.full_name
      );
      insertHist.run(
        crypto.randomUUID(),
        id,
        String(lead.status),
        `Circulated from Slot 2 to ${String(targetTeam.name)} (Prior reason: ${reason})`,
        u.id,
        u.full_name
      );
    }

    if (targetTeam.lead_id) {
      db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, message)
        VALUES (?, ?, 'lead_assigned', 'Slot 2 Leads Circulated to Your Team', ?)
      `).run(
        crypto.randomUUID(),
        String(targetTeam.lead_id),
        `${candidates.length} Slot 2 candidate(s) were circulated to ${String(targetTeam.name)} by ${u.full_name}. Ready for language distribution.`
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  writeAuditLog(u, 'SLOT2_LEADS_CIRCULATED', 'team', toTeamId, {
    team_id: toTeamId,
    count: candidates.length,
    target_team: targetTeam.name,
  });

  res.json({ circulatedCount: candidates.length });
});

// Recycle 2-day expired carryover leads back into team unassigned queue
app.post('/api/leads/recycle-expired', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const teamId = req.body?.teamId ? String(req.body.teamId) : getLeadTeamIdsForLead(u.id)[0];
  if (!teamId) {
    res.status(400).json({ error: 'Team ID required' });
    return;
  }
  if (u.role === 'team_lead' && !getLeadTeamIdsForLead(u.id).includes(teamId)) {
    res.status(403).json({ error: 'Cannot recycle leads for another team' });
    return;
  }

  const info = db
    .prepare(`
      UPDATE candidate_leads
      SET assigned_to = NULL,
          assigned_at = NULL,
          carryover_expires_at = NULL,
          updated_at = datetime('now')
      WHERE team_id = ?
        AND assigned_to IS NOT NULL
        AND carryover_expires_at IS NOT NULL
        AND datetime(carryover_expires_at) <= datetime('now')
        AND status IN ('New Lead', 'Contacted', 'Not Reachable', 'Follow-up')
    `)
    .run(teamId);

  writeAuditLog(u, 'CARRYOVER_EXPIRED_RECYCLED', 'team', teamId, { team_id: teamId, recycled_count: info.changes });
  res.json({ recycledCount: Number(info.changes) });
});

// Slot 3 Referral Submission by HR Recruiter (₹1,000 conversion payout tier)
app.post('/api/leads/referral', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const { full_name, phone, email, education, city, preferred_language, occupation, job_preference, region, client_id, job_opening_id, remark, consent_given, resume_data, resume_name } = req.body || {};
  const cleanName = String(full_name || '').trim();
  const cleanPhone = String(phone || '').trim();
  const cleanEmail = String(email || '').trim().slice(0, 120);
  const norm = normalizePhone(cleanPhone);

  if (!cleanName || norm.length < 7) {
    res.status(400).json({ error: 'Valid candidate name and phone number are required' });
    return;
  }
  if (consent_given !== true) {
    res.status(400).json({ error: 'Candidate consent is required before submitting a referral.' });
    return;
  }

  const team = u.team_id
    ? (db.prepare('SELECT * FROM teams WHERE id = ?').get(u.team_id) as Record<string, unknown> | undefined)
    : undefined;
  const resumeRequired = Number(team?.resume_required || 0) === 1;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'A valid candidate email is required for referrals.' });
    return;
  }

  // Resume upload: required for resume-enabled teams (Bajaj/Hinduja), optional otherwise. Max 10 MB.
  let resumeBuffer: Buffer | null = null;
  let resumeExt = '';
  let originalName = '';
  const resumeDataUrl = String(resume_data || '');
  const resumeMatch = resumeDataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (resumeMatch) {
    const resumeMime = resumeMatch[1];
    resumeBuffer = Buffer.from(resumeMatch[2], 'base64');
    const extByMime: Record<string, string> = {
      'application/pdf': 'pdf',
      'application/msword': 'doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
      'image/jpeg': 'jpg',
      'image/png': 'png',
    };
    resumeExt = extByMime[resumeMime] || '';
    if (!resumeExt) {
      res.status(400).json({ error: 'Resume must be PDF, DOC, DOCX, JPG or PNG.' });
      return;
    }
    if (resumeBuffer.length === 0 || resumeBuffer.length > RESUME_MAX_BYTES) {
      res.status(400).json({ error: 'Resume must be a file up to 10 MB.' });
      return;
    }
    originalName = String(resume_name || `resume.${resumeExt}`).replace(/[^\w.\- ()]/g, '_').slice(0, 120);
  } else if (resumeRequired) {
    res.status(400).json({ error: 'Candidate resume upload is required (PDF/DOC/DOCX/JPG/PNG, max 10 MB).' });
    return;
  }

  const dup = db.prepare('SELECT id, full_name FROM candidate_leads WHERE normalized_phone = ?').get(norm) as
    | { id: string; full_name: string }
    | undefined;
  if (dup) {
    res.status(409).json({ error: `Duplicate phone number: already registered under "${dup.full_name}"` });
    return;
  }

  const targetClientId = client_id ? String(client_id) : team?.client_id ? String(team.client_id) : null;
  const targetJobId = job_opening_id ? String(job_opening_id) : team?.job_opening_id ? String(team.job_opening_id) : null;
  const carryoverDays = Number(team?.carryover_days || 2);
  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + carryoverDays * 24 * 60 * 60 * 1000).toISOString();
  const storedName = resumeBuffer ? `resume_${id}.${resumeExt}` : '';
  if (resumeBuffer) {
    fs.writeFileSync(path.join(UPLOADS_DIR, storedName), resumeBuffer);
  }

  db.prepare(`
    INSERT INTO candidate_leads (
      id, full_name, phone, normalized_phone, email, education, city, preferred_language,
      occupation, job_preference, region, consent_given, status, slot, classification,
      referred_by, team_id, client_id, assigned_to, job_opening_id, lead_kind,
      source_batch, last_remark, assigned_at, carryover_expires_at, created_by, processed_at,
      resume_file, resume_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Interested', 'slot3_referral', 'interested', ?, ?, ?, ?, ?, 'self_referral', 'Personal Referral', ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    cleanName,
    cleanPhone,
    norm,
    cleanEmail,
    String(education || ''),
    String(city || ''),
    String(preferred_language || 'English'),
    String(occupation || ''),
    String(job_preference || ''),
    String(region || ''),
    u.id,
    u.team_id,
    targetClientId,
    null,
    targetJobId,
    String(remark || 'Personal referral (self-referral incentive tier)'),
    nowIso,
    expiresIso,
    u.id,
    nowIso,
    storedName,
    originalName
  );
  recomputeFreelancerBatches(u.id);

  db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, NULL, 'Interested', ?, ?, ?)
  `).run(crypto.randomUUID(), id, `Slot 3 Referral submitted by ${u.full_name}`, u.id, u.full_name);

  writeAuditLog(u, 'SLOT3_REFERRAL_CREATED', 'candidate_lead', id, {
    candidate_name: cleanName,
    team_id: u.team_id,
    payout_tier: 1000,
  });

  res.status(201).json({ id });
});

// Referral approval decision by Admin / Team Lead (controls self-referral incentive eligibility)
app.patch('/api/leads/:id/referral-decision', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadId = String(req.params.id);
  const decision = String(req.body?.decision || '');
  if (decision !== 'approve' && decision !== 'reject') {
    res.status(400).json({ error: 'Decision must be approve or reject' });
    return;
  }

  const lead = db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId) as Record<string, unknown> | undefined;
  if (!lead) {
    res.status(404).json({ error: 'Lead not found' });
    return;
  }
  const isReferral =
    Boolean(lead.referred_by) ||
    String(lead.slot || '') === 'slot3_referral' ||
    String(lead.lead_kind || '') === 'self_referral';
  if (!isReferral) {
    res.status(400).json({ error: 'This lead is not a referral' });
    return;
  }
  if (String(lead.referral_status || 'pending') !== 'pending') {
    res.status(409).json({ error: 'This referral has already been decided' });
    return;
  }

  if (u.role === 'team_lead') {
    const ownedTeams = getLeadTeamIdsForLead(u.id);
    if (ownedTeams.length === 0) {
      res.status(403).json({ error: 'No teams assigned to you' });
      return;
    }
    const placeholders = ownedTeams.map(() => '?').join(',');
    const inScope = db
      .prepare(
        `SELECT 1 FROM candidate_leads cl WHERE cl.id = ? AND (cl.team_id IN (${placeholders}) OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${placeholders})))`
      )
      .get(leadId, ...ownedTeams, ...ownedTeams);
    if (!inScope) {
      res.status(403).json({ error: 'You can only decide referrals for your own team' });
      return;
    }
  }

  const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
  const nowIso = new Date().toISOString();
  db.prepare('UPDATE candidate_leads SET referral_status = ?, updated_at = ? WHERE id = ?').run(nextStatus, nowIso, leadId);
  db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, NULL, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    leadId,
    nextStatus === 'approved' ? 'Referral Approved' : 'Referral Rejected',
    `Referral ${nextStatus} by ${u.full_name}`,
    u.id,
    u.full_name
  );

  const referrerId = lead.referred_by ? String(lead.referred_by) : lead.assigned_to ? String(lead.assigned_to) : null;
  if (nextStatus === 'approved' && referrerId) {
    db.prepare(`
      UPDATE candidate_leads
      SET assigned_to = ?, assigned_at = ?, batch_number = 0, batch_unlocked = 0, updated_at = ?
      WHERE id = ? AND assigned_to IS NULL
    `).run(referrerId, nowIso, nowIso, leadId);
    recomputeFreelancerBatches(referrerId);
  }
  if (referrerId) {
    notifyUser(
      referrerId,
      nextStatus === 'approved' ? 'Referral Approved' : 'Referral Rejected',
      `Your referral ${String(lead.full_name)} was ${nextStatus} by ${u.full_name}.`,
      leadId
    );
  }
  writeAuditLog(u, nextStatus === 'approved' ? 'REFERRAL_APPROVED' : 'REFERRAL_REJECTED', 'candidate_lead', leadId, {
    candidate_name: lead.full_name,
    referral_status: nextStatus,
  });

  // If the candidate already converted before approval, create the referral incentive now
  if (nextStatus === 'approved' && lead.joined_company_at && incentivesEnabled()) {
    createReferralConversionEarnings({ ...lead, referral_status: 'approved' });
  }

  res.json({ ok: true, referral_status: nextStatus });
});

// ======================== ANNOUNCEMENTS / ALERTS ========================
function announcementVisibleTo(u: NonNullable<AuthenticatedRequest['user']>, a: Record<string, unknown>): boolean {
  if (u.role === 'admin') return true;
  if (!Number(a.is_active)) return false;
  const audience = String(a.audience || 'all');
  const teamId = a.team_id ? String(a.team_id) : null;
  if (audience === 'all') return true;
  if (audience === 'team_lead') return u.role === 'team_lead';
  if (audience === 'recruiter') return u.role === 'recruiter';
  if (audience === 'team' && teamId) {
    if (u.role === 'recruiter') return u.team_id === teamId;
    if (u.role === 'team_lead') {
      return u.team_id === teamId || getLeadTeamIdsForLead(u.id).includes(teamId);
    }
  }
  return false;
}

app.get('/api/announcements', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const rows = db
    .prepare(`
      SELECT a.*,
        (SELECT COUNT(*) FROM profiles p WHERE p.role = 'recruiter' AND p.is_active = 1 AND (a.team_id IS NULL OR p.team_id = a.team_id)) as audience_size,
        (SELECT COUNT(*) FROM announcement_acks k WHERE k.announcement_id = a.id) as acked_count
      FROM announcements a
      ORDER BY a.created_at DESC LIMIT 50
    `)
    .all() as Array<Record<string, unknown>>;
  const visible = rows.filter((a) => announcementVisibleTo(u, a));
  res.json(
    visible.map((a) => ({
      id: String(a.id),
      title: String(a.title),
      message: String(a.message),
      audience: String(a.audience || 'all'),
      team_id: a.team_id ? String(a.team_id) : null,
      team_name: a.team_id
        ? String((db.prepare('SELECT name FROM teams WHERE id = ?').get(String(a.team_id)) as { name?: string } | undefined)?.name || '')
        : undefined,
      created_by: a.created_by ? String(a.created_by) : null,
      created_by_name: String(a.created_by_name || ''),
      created_by_role: String(a.created_by_role || ''),
      is_active: Boolean(a.is_active),
      created_at: String(a.created_at),
      can_manage: u.role === 'admin',
      audience_size: Number(a.audience_size || 0),
      acked_count: Number(a.acked_count || 0),
    }))
  );
});

app.post('/api/announcements', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const title = String(req.body?.title || '').trim();
  const message = String(req.body?.message || '').trim();
  if (!title || !message) {
    res.status(400).json({ error: 'Title and message are required' });
    return;
  }

  let audience = String(req.body?.audience || 'all');
  let teamId: string | null = req.body?.team_id ? String(req.body.team_id) : null;

  if (u.role === 'team_lead') {
    // Team Leads can only announce to their own team's freelancers
    const owned = getLeadTeamIdsForLead(u.id);
    teamId = u.team_id || owned[0] || null;
    if (!teamId) {
      res.status(400).json({ error: 'You have no team to announce to' });
      return;
    }
    audience = 'team';
  } else if (u.role === 'recruiter') {
    res.status(403).json({ error: 'Only Admins and Team Leads can post announcements' });
    return;
  } else {
    if (!['all', 'team_lead', 'recruiter', 'team'].includes(audience)) {
      res.status(400).json({ error: 'Invalid audience' });
      return;
    }
    if (audience === 'team' && !teamId) {
      res.status(400).json({ error: 'Select a team for team announcements' });
      return;
    }
    if (audience !== 'team') teamId = null;
  }

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO announcements (id, title, message, audience, team_id, created_by, created_by_name, created_by_role, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(id, title.slice(0, 140), message.slice(0, 1000), audience, teamId, u.id, u.full_name, u.role);

  const targets = db
    .prepare(`
      SELECT id FROM profiles
      WHERE role = 'recruiter' AND is_active = 1
        AND (? IN ('all', 'recruiter') OR (? = 'team' AND team_id IS NOT NULL AND team_id = ?))
    `)
    .all(audience, audience, teamId) as Array<{ id: string }>;
  const notif = db.prepare('INSERT INTO notifications (id, user_id, type, title, message) VALUES (?, ?, ?, ?, ?)');
  for (const t of targets) {
    notif.run(crypto.randomUUID(), t.id, 'system', `Update from ${u.full_name || 'Team'}: ${title}`, message);
  }

  writeAuditLog(u, 'ANNOUNCEMENT_POSTED', 'announcement', id, { title, audience, team_id: teamId, recipients: targets.length });
  res.status(201).json({ id, recipients: targets.length });
});

app.patch('/api/announcements/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Announcement not found' });
    return;
  }
  const isActive = req.body?.is_active === undefined ? Boolean(existing.is_active) : Boolean(req.body.is_active);
  db.prepare('UPDATE announcements SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, id);
  res.json({ ok: true, is_active: isActive });
});

app.delete('/api/announcements/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Announcement not found' });
    return;
  }
  db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
  writeAuditLog(u, 'ANNOUNCEMENT_DELETED', 'announcement', id, { title: existing.title });
  res.json({ ok: true });
});

// ======================== FREELANCER WORKSPACE, SHARED POOL & REQUESTS ========================
app.get('/api/freelancer/workspace', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  runAutomation();
  const u = req.user!;
  creditDailyLoginBonus(u);
  const isMyReferral = (r: Record<string, unknown>) =>
    String(r.lead_kind || '') === 'self_referral' ||
    String(r.slot || '') === 'slot3_referral' ||
    (r.referred_by ? String(r.referred_by) === u.id : false);
  const isBatchLead = (r: Record<string, unknown>) =>
    String(r.lead_kind || 'team') !== 'shared_pool' && !isMyReferral(r);
  const allAssigned = db
    .prepare(`${LEAD_SELECT_SQL} WHERE cl.assigned_to = ? ORDER BY COALESCE(cl.assigned_at, cl.created_at) ASC`)
    .all(u.id) as Array<Record<string, unknown>>;
  const leads = allAssigned.filter(isBatchLead);
  const referralLeads = allAssigned.filter(isMyReferral);
  const slotCapacity = leadSlotCapacity(u.id);
  const visibleLeads = leads.slice(0, slotCapacity);
  const poolLeads = db
    .prepare(`${LEAD_SELECT_SQL} WHERE cl.assigned_to = ? AND cl.lead_kind = 'shared_pool' ORDER BY cl.pool_claimed_at DESC`)
    .all(u.id) as Array<Record<string, unknown>>;
  const pendingReferralRows = db
    .prepare(`${LEAD_SELECT_SQL} WHERE cl.referred_by = ? AND cl.assigned_to IS NULL AND COALESCE(cl.referral_status, 'pending') = 'pending' ORDER BY cl.created_at DESC`)
    .all(u.id) as Array<Record<string, unknown>>;
  const pendingRequest = db
    .prepare("SELECT * FROM lead_requests WHERE freelancer_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1")
    .get(u.id) as Record<string, unknown> | undefined;

  const batchMap = new Map<number, { batch_number: number; total: number; processed: number; unlocked: boolean }>();
  for (const row of visibleLeads) {
    const b = Number(row.batch_number || 0);
    if (!batchMap.has(b)) batchMap.set(b, { batch_number: b, total: 0, processed: 0, unlocked: Boolean(row.batch_unlocked) });
    const item = batchMap.get(b)!;
    item.total++;
    if (isLeadProcessed(row)) item.processed++;
  }

  // Referrals are released only after all assigned batch leads are processed
  const referralsUnlocked = leads.length === 0 || leads.every(isLeadProcessed);

  res.json({
    leads: visibleLeads.map((r) => maskLeadContact(enrichLeadRow(r))),
    referralLeads: (referralsUnlocked ? referralLeads : []).map((r) => maskLeadContact(enrichLeadRow(r))),
    referralsLocked: !referralsUnlocked,
    pendingReferralLeads: pendingReferralRows.map((r) => {
      const masked = maskLeadContact(enrichLeadRow(r));
      return { ...masked, full_name: 'Referral Submitted', city: '', education: '', phone: '', email: '' };
    }),
    poolLeads: poolLeads.map((r) => maskLeadContact(enrichLeadRow(r))),
    slots: { used: visibleLeads.length, capacity: slotCapacity, hidden: leads.length - visibleLeads.length },
    dailyUsed: dailyAssignedCount(u.id),
    dailyLimit: dailyLeadLimit(),
    batchSize: batchSize(),
    retentionDays: retentionDays(),
    incentivesEnabled: incentivesEnabled(),
    incentiveAmounts: {
      regular: Math.round(numericSetting('regular_incentive', 500)),
      sharedPool: Math.round(numericSetting('shared_pool_incentive', 700)),
      selfReferral: Math.round(numericSetting('self_referral_incentive', 1000)),
      crossTeamTotal: Math.round(numericSetting('cross_team_referral_total', 1000)),
      loginBonus: loginBonusAmount(),
      loginBonusDays: loginBonusDays(),
    },
    loginBonus: loginBonusStatus(u.id),
    batches: Array.from(batchMap.values()).sort((a, b) => a.batch_number - b.batch_number),
    pendingRequest: pendingRequest || null,
  });
});

app.get('/api/leads/shared-pool', requireAuth, (req: AuthenticatedRequest, res) => {
  const { language, city, region, search } = req.query;
  const conditions = [
    'cl.is_shared_pool = 1',
    'cl.assigned_to IS NULL',
    'COALESCE(cl.do_not_contact, 0) = 0',
    'COALESCE(cl.consent_given, 0) = 1',
    '(cl.pool_hidden_for IS NULL OR cl.pool_hidden_for != ?)',
  ];
  const params: string[] = [String(req.user?.id || '')];
  if (language && language !== 'all') {
    conditions.push('lower(cl.preferred_language) = lower(?)');
    params.push(String(language));
  }
  if (city && city !== 'all') {
    conditions.push('lower(cl.city) = lower(?)');
    params.push(String(city));
  }
  if (region && region !== 'all') {
    conditions.push('lower(cl.region) = lower(?)');
    params.push(String(region));
  }
  if (search) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    conditions.push('(lower(cl.full_name) LIKE ? OR cl.phone LIKE ? OR lower(cl.city) LIKE ? OR lower(cl.education) LIKE ?)');
    params.push(q, q, q, q);
  }
  const rows = db
    .prepare(`${LEAD_SELECT_SQL} WHERE ${conditions.join(' AND ')} ORDER BY cl.pending_since ASC, cl.created_at ASC`)
    .all(...params) as Array<Record<string, unknown>>;
  const remarkCounts = db.prepare(`
    SELECT lead_id, COUNT(*) as cnt FROM lead_remarks GROUP BY lead_id
  `).all() as Array<{ lead_id: string; cnt: number }>;
  const countMap = new Map(remarkCounts.map((r) => [r.lead_id, Number(r.cnt)]));
  res.json(
    rows.map((r) => {
      const lead = {
        ...enrichLeadRow(r),
        call_count: countMap.get(String(r.id)) || 0,
      };
      return req.user?.role === 'recruiter' ? maskLeadContact(lead) : lead;
    })
  );
});

app.post('/api/leads/:id/claim', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadId = String(req.params.id);
  const lead = db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId) as Record<string, unknown> | undefined;
  if (!lead) {
    res.status(404).json({ error: 'Pool lead not found' });
    return;
  }
  if (Number(lead.is_shared_pool || 0) !== 1 || lead.assigned_to || Number(lead.do_not_contact || 0) === 1 || Number(lead.consent_given || 0) !== 1) {
    res.status(409).json({ error: 'Lead is no longer available in the shared pool' });
    return;
  }
  if (!u.team_id) {
    res.status(400).json({ error: 'Your freelancer account is not attached to a team' });
    return;
  }
  const team = db.prepare('SELECT client_id, job_opening_id FROM teams WHERE id = ?').get(u.team_id) as
    | { client_id: string | null; job_opening_id: string | null }
    | undefined;
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const info = db
      .prepare(`
        UPDATE candidate_leads
        SET assigned_to = ?, team_id = ?, client_id = ?, job_opening_id = ?,
            is_shared_pool = 0, lead_kind = 'shared_pool', pool_claimed_at = ?,
            assigned_at = ?, batch_number = 0, batch_unlocked = 0,
            classification = 'unclassified', status = 'New Lead', pending_since = NULL,
            updated_at = ?
        WHERE id = ? AND is_shared_pool = 1 AND assigned_to IS NULL
      `)
      .run(u.id, u.team_id, team?.client_id || null, team?.job_opening_id || null, nowIso, nowIso, nowIso, leadId);
    if (info.changes === 0) {
      db.exec('ROLLBACK');
      res.status(409).json({ error: 'Another freelancer claimed this lead first' });
      return;
    }
    db.prepare(`
      INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
      VALUES (?, ?, ?, 'New Lead', ?, ?, ?)
    `).run(crypto.randomUUID(), leadId, String(lead.status), `Claimed from shared pool by ${u.full_name}`, u.id, u.full_name);
    db.prepare(`
      INSERT INTO lead_remarks (id, lead_id, author_id, author_name, call_outcome, remark, created_at)
      VALUES (?, ?, ?, ?, 'Shared Pool Claim', 'Lead claimed from shared pool for exclusive calling', ?)
    `).run(crypto.randomUUID(), leadId, u.id, u.full_name, nowIso);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  writeAuditLog(u, 'SHARED_POOL_LEAD_CLAIMED', 'candidate_lead', leadId, { candidate_name: lead.full_name });
  res.json({ ok: true });
});

app.post('/api/leads/request-more', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  runAutomation();
  const existing = db
    .prepare("SELECT id FROM lead_requests WHERE freelancer_id = ? AND status = 'pending' LIMIT 1")
    .get(u.id);
  if (existing) {
    res.status(409).json({ error: 'You already have a pending or approved lead request.' });
    return;
  }
  const count = Math.max(1, Math.min(batchSize(), Number(req.body?.count || batchSize())));
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO lead_requests (id, freelancer_id, team_id, requested_count, status, note)
    VALUES (?, ?, ?, ?, 'pending', ?)
  `).run(id, u.id, u.team_id, count, String(req.body?.note || `Request for ${count} additional leads`));

  const teamLeads = u.team_id
    ? (db.prepare("SELECT id FROM profiles WHERE role = 'team_lead' AND is_active = 1 AND (team_id = ? OR id = (SELECT lead_id FROM teams WHERE id = ?))").all(u.team_id, u.team_id) as Array<{ id: string }>)
    : [];
  for (const tl of teamLeads) {
    notifyUser(tl.id, 'Additional Lead Request', `${u.full_name} requested ${count} more leads.`, null);
  }
  writeAuditLog(u, 'LEAD_REQUEST_CREATED', 'lead_request', id, { requested_count: count, team_id: u.team_id });
  res.status(201).json({ id, requested_count: count });
});

app.get('/api/lead-requests', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const owned = u.role === 'team_lead' ? getLeadTeamIdsForLead(u.id) : null;
  const rows = db
    .prepare(`
      SELECT lr.*, p.full_name as freelancer_name, p.email as freelancer_email, t.name as team_name
      FROM lead_requests lr
      JOIN profiles p ON p.id = lr.freelancer_id
      LEFT JOIN teams t ON t.id = lr.team_id
      ORDER BY CASE lr.status WHEN 'pending' THEN 0 ELSE 1 END, lr.created_at DESC
    `)
    .all() as Array<Record<string, unknown>>;
  const filtered = owned
    ? rows.filter((r) => {
        const freelancerTeam = String(r.team_id || '');
        return freelancerTeam && owned.includes(freelancerTeam);
      })
    : rows;
  res.json(filtered);
});

app.patch('/api/lead-requests/:id/decision', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const id = String(req.params.id);
  const request = db.prepare('SELECT * FROM lead_requests WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!request) {
    res.status(404).json({ error: 'Lead request not found' });
    return;
  }
  if (request.status !== 'pending') {
    res.status(409).json({ error: 'This request has already been decided' });
    return;
  }
  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    const freelancerTeam = db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(request.freelancer_id)) as { team_id: string | null } | undefined;
    if (!request.team_id || !owned.includes(String(request.team_id)) || (freelancerTeam?.team_id && !owned.includes(String(freelancerTeam.team_id)))) {
      res.status(403).json({ error: 'You can only decide requests for your own team' });
      return;
    }
  }

  const decision = String(req.body?.decision || '');
  const nowIso = new Date().toISOString();
  if (decision === 'reject') {
    db.prepare(`UPDATE lead_requests SET status = 'rejected', decided_by = ?, decided_by_name = ?, decided_at = ?, updated_at = ? WHERE id = ?`).run(
      u.id,
      u.full_name,
      nowIso,
      nowIso,
      id
    );
    notifyUser(String(request.freelancer_id), 'Lead Request Rejected', `Your request for ${Number(request.requested_count)} leads was rejected by ${u.full_name}.`, null);
    writeAuditLog(u, 'LEAD_REQUEST_REJECTED', 'lead_request', id, { freelancer_id: request.freelancer_id });
    res.json({ ok: true, status: 'rejected' });
    return;
  }
  if (decision !== 'approve') {
    res.status(400).json({ error: 'Decision must be approve or reject' });
    return;
  }

  const freelancerId = String(request.freelancer_id);
  const requestedCount = Number(request.requested_count);
  const hiddenCount = Math.max(0, assignedLeadSlotCount(freelancerId) - leadSlotCapacity(freelancerId));
  const releasedCount = Math.min(hiddenCount, requestedCount);
  const assigned = releasedCount + assignLeadsToFreelancer(freelancerId, requestedCount - releasedCount, true);
  const finalStatus = assigned > 0 ? 'fulfilled' : 'approved';
  db.prepare(`
    UPDATE lead_requests
    SET status = ?, decided_by = ?, decided_by_name = ?, decided_at = ?, fulfilled_count = ?, updated_at = ?
    WHERE id = ?
  `).run(finalStatus, u.id, u.full_name, nowIso, assigned, nowIso, id);
  notifyUser(
    freelancerId,
    assigned > 0 ? 'Additional Leads Assigned' : 'Lead Request Approved',
    assigned > 0
      ? `${assigned} additional lead${assigned > 1 ? 's' : ''} assigned by ${u.full_name}.`
      : `Your request was approved by ${u.full_name}, but no unassigned leads are currently available.`,
    null
  );
  writeAuditLog(u, 'LEAD_REQUEST_APPROVED', 'lead_request', id, { freelancer_id: request.freelancer_id, assigned_count: assigned });
  res.json({ ok: true, status: finalStatus, assignedCount: assigned });
});

app.post('/api/leads/:id/transfer', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadId = String(req.params.id);
  const toTeamId = String(req.body?.toTeamId || '');
  const note = String(req.body?.note || '').trim();
  const lead = db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId) as Record<string, unknown> | undefined;
  const targetTeam = db.prepare('SELECT * FROM teams WHERE id = ? AND is_active = 1').get(toTeamId) as Record<string, unknown> | undefined;
  if (!lead || !targetTeam) {
    res.status(404).json({ error: 'Lead or destination team not found' });
    return;
  }
  if (String(lead.assigned_to || '') !== u.id) {
    res.status(403).json({ error: 'You can only transfer leads assigned to you' });
    return;
  }
  if (lead.team_id && String(lead.team_id) === toTeamId) {
    res.status(400).json({ error: 'Candidate is already in that team' });
    return;
  }
  const pending = db.prepare("SELECT id FROM lead_transfers WHERE lead_id = ? AND status = 'pending' LIMIT 1").get(leadId);
  if (pending) {
    res.status(409).json({ error: 'A transfer request is already pending for this candidate' });
    return;
  }
  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO lead_transfers (id, lead_id, from_user_id, from_user_name, to_team_id, note, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, leadId, u.id, u.full_name, toTeamId, note, nowIso, nowIso);
  if (!lead.referred_by) {
    db.prepare('UPDATE candidate_leads SET referred_by = ? WHERE id = ?').run(u.id, leadId);
  }
  const targetLead = targetTeam.lead_id ? String(targetTeam.lead_id) : null;
  if (targetLead) {
    notifyUser(targetLead, 'Candidate Transfer Request', `${u.full_name} wants to transfer ${String(lead.full_name)} to ${String(targetTeam.name)}.`, leadId);
  }
  writeAuditLog(u, 'LEAD_TRANSFER_REQUESTED', 'candidate_lead', leadId, { to_team_id: toTeamId });
  res.status(201).json({ id });
});

app.get('/api/lead-transfers', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const owned = u.role === 'team_lead' ? getLeadTeamIdsForLead(u.id) : [];
  const rows = db
    .prepare(`
      SELECT lt.*, cl.full_name as lead_name, cl.phone as lead_phone, cl.preferred_language as lead_language,
             ft.name as from_team_name, tt.name as to_team_name, p.full_name as from_user_name,
             ref.full_name as referred_by_name
      FROM lead_transfers lt
      JOIN candidate_leads cl ON cl.id = lt.lead_id
      JOIN teams tt ON tt.id = lt.to_team_id
      LEFT JOIN teams ft ON ft.id = cl.team_id
      LEFT JOIN profiles p ON p.id = lt.from_user_id
      LEFT JOIN profiles ref ON ref.id = cl.referred_by
      ORDER BY CASE lt.status WHEN 'pending' THEN 0 ELSE 1 END, lt.created_at DESC
    `)
    .all() as Array<Record<string, unknown>>;
  const filtered = rows.filter((r) => {
    if (u.role === 'admin') return true;
    if (u.role === 'recruiter') return String(r.from_user_id) === u.id;
    return owned.includes(String(r.to_team_id)) || owned.includes(String(r.from_team_id || ''));
  });
  res.json(
    filtered.map((r) =>
      u.role === 'recruiter' ? { ...r, lead_phone: MASKED_CONTACT } : r
    )
  );
});

app.patch('/api/lead-transfers/:id/decision', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const id = String(req.params.id);
  const transfer = db.prepare('SELECT * FROM lead_transfers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!transfer) {
    res.status(404).json({ error: 'Transfer request not found' });
    return;
  }
  if (transfer.status !== 'pending') {
    res.status(409).json({ error: 'Transfer already decided' });
    return;
  }
  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (!owned.includes(String(transfer.to_team_id))) {
      res.status(403).json({ error: 'Only the destination team lead can approve this transfer' });
      return;
    }
  }
  const decision = String(req.body?.decision || '');
  const nowIso = new Date().toISOString();
  if (decision === 'reject') {
    db.prepare(`UPDATE lead_transfers SET status = 'rejected', decided_by = ?, decided_by_name = ?, decided_at = ?, updated_at = ? WHERE id = ?`).run(
      u.id,
      u.full_name,
      nowIso,
      nowIso,
      id
    );
    notifyUser(String(transfer.from_user_id), 'Transfer Rejected', `Your transfer request for lead ${String(transfer.lead_id)} was rejected by ${u.full_name}.`, String(transfer.lead_id));
    res.json({ ok: true, status: 'rejected' });
    return;
  }
  if (decision !== 'approve') {
    res.status(400).json({ error: 'Decision must be approve or reject' });
    return;
  }

  const team = db.prepare('SELECT client_id, job_opening_id, name FROM teams WHERE id = ?').get(String(transfer.to_team_id)) as
    | { client_id: string | null; job_opening_id: string | null; name: string }
    | undefined;
  const lead = db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(String(transfer.lead_id)) as Record<string, unknown> | undefined;
  if (!team || !lead) {
    res.status(404).json({ error: 'Lead or team no longer exists' });
    return;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      UPDATE candidate_leads
      SET team_id = ?, client_id = ?, job_opening_id = ?, assigned_to = NULL, assigned_at = NULL,
          is_shared_pool = 0, lead_kind = 'cross_team', classification = 'unclassified', status = 'New Lead',
          pending_since = NULL, processed_at = NULL, batch_number = 0, batch_unlocked = 0, updated_at = ?
      WHERE id = ?
    `).run(String(transfer.to_team_id), team.client_id, team.job_opening_id, nowIso, String(transfer.lead_id));
    db.prepare(`
      INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
      VALUES (?, ?, ?, 'New Lead', ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      String(transfer.lead_id),
      String(lead.status),
      `Transferred to ${team.name}. Original referrer remains eligible for cross-team incentive split.`,
      u.id,
      u.full_name
    );
    db.prepare(`UPDATE lead_transfers SET status = 'approved', decided_by = ?, decided_by_name = ?, decided_at = ?, updated_at = ? WHERE id = ?`).run(
      u.id,
      u.full_name,
      nowIso,
      nowIso,
      id
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  notifyUser(String(transfer.from_user_id), 'Transfer Approved', `Your transfer request was approved. The candidate is now in ${team.name}'s queue.`, String(transfer.lead_id));
  if (team.client_id) {
    db.prepare('UPDATE teams SET job_opening_id = COALESCE(job_opening_id, ?) WHERE id = ?').run(team.job_opening_id, String(transfer.to_team_id));
  }
  writeAuditLog(u, 'LEAD_TRANSFER_APPROVED', 'candidate_lead', String(transfer.lead_id), { to_team_id: transfer.to_team_id });
  res.json({ ok: true, status: 'approved' });
});

app.get('/api/settings', requireAuth, (_req, res) => {
  res.json(getSettings());
});

app.patch('/api/settings', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const allowed = new Set([
    'batch_size',
    'daily_lead_limit',
    'retention_days',
    'incentives_enabled',
    'regular_incentive',
    'shared_pool_incentive',
    'self_referral_incentive',
    'cross_team_referral_total',
    'cross_team_origin_percent',
    'cross_team_converting_percent',
    'pending_pool_days',
    'stale_pool_days',
  ]);
  const body = req.body || {};
  const stmt = db.prepare(`
    INSERT INTO portal_settings (key, value, updated_by, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `);
  const changes: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.has(key)) continue;
    const clean = String(value);
    stmt.run(key, clean, req.user!.id);
    changes[key] = clean;
  }
  writeAuditLog(req.user!, 'SETTINGS_UPDATED', 'portal_settings', 'incentives', changes);
  res.json({ ok: true, settings: getSettings() });
});

app.get('/api/leads/:id/details', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadId = String(req.params.id);
  const row = db
    .prepare(`${LEAD_SELECT_SQL} WHERE cl.id = ?`)
    .get(leadId) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Candidate lead not found' });
    return;
  }

  const isOpenPoolLead = Number(row.is_shared_pool || 0) === 1 && !row.assigned_to;
  if (u.role === 'recruiter' && String(row.assigned_to || '') !== u.id && !isOpenPoolLead) {
    res.status(403).json({ error: 'Access denied: you cannot view another recruiter’s candidate' });
    return;
  }
  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    const assigneeTeam = row.assigned_to
      ? (db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(row.assigned_to)) as { team_id: string | null } | undefined)?.team_id
      : null;
    const visible =
      (row.team_id && owned.includes(String(row.team_id))) ||
      (assigneeTeam && owned.includes(String(assigneeTeam))) ||
      row.slot === 'slot2_reason';
    if (!visible) {
      res.status(403).json({ error: 'Access denied: candidate belongs to another team' });
      return;
    }
  }

  // Fallback: if the lead/team has no pinned role, show the client's latest open JD
  if (!row.job_title) {
    const clientId = row.client_id ? String(row.client_id) : null;
    const teamId = row.team_id ? String(row.team_id) : null;
    const fbJob = db
      .prepare(`
        SELECT title, description, city, department, salary_range, min_education, required_languages,
               positions_total, positions_filled
        FROM job_openings
        WHERE status = 'open' AND (client_id = ? OR id = (SELECT job_opening_id FROM teams WHERE id = ?))
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(clientId, teamId) as Record<string, unknown> | undefined;
    if (fbJob) {
      row.job_title = fbJob.title;
      row.job_description = fbJob.description;
      row.job_city = fbJob.city;
      row.job_department = fbJob.department;
      row.job_salary_range = fbJob.salary_range;
      row.job_min_education = fbJob.min_education;
      row.job_required_languages = fbJob.required_languages;
      row.job_positions_total = fbJob.positions_total;
      row.job_positions_filled = fbJob.positions_filled;
    }
  }

  const history = db
    .prepare('SELECT * FROM lead_status_history WHERE lead_id = ? ORDER BY changed_at DESC')
    .all(leadId);
  const remarks = db
    .prepare('SELECT * FROM lead_remarks WHERE lead_id = ? ORDER BY created_at DESC')
    .all(leadId);
  const followUps = db
    .prepare('SELECT * FROM follow_ups WHERE lead_id = ? ORDER BY scheduled_at DESC')
    .all(leadId);

  res.json({
    lead: u.role === 'recruiter' ? maskLeadContact(enrichLeadRow(row)) : enrichLeadRow(row),
    history,
    remarks,
    followUps: (followUps as Array<Record<string, unknown>>).map((f) => ({
      ...f,
      is_completed: Boolean(f.is_completed),
    })),
  });
});

app.post('/api/leads/check-duplicates', requireAuth, requireRole('admin', 'team_lead', 'recruiter'), (req, res) => {
  const phones: string[] = Array.isArray(req.body?.phones) ? (req.body.phones as unknown[]).map(String) : [];
  const normalizedList: string[] = Array.from(new Set(phones.map(normalizePhone).filter(Boolean)));
  if (normalizedList.length === 0) {
    res.json([]);
    return;
  }
  const placeholders = normalizedList.map(() => '?').join(',');
  const existing = db
    .prepare(`SELECT id as existing_lead_id, full_name as existing_name, normalized_phone, assigned_to as existing_assigned_to FROM candidate_leads WHERE normalized_phone IN (${placeholders})`)
    .all(...normalizedList);
  res.json(existing);
});

app.post('/api/leads/bulk-import', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const sourceBatch = String(req.body?.sourceBatch || `Upload ${new Date().toISOString().slice(0, 10)}`);
  let teamId = req.body?.teamId ? String(req.body.teamId) : u.team_id;

  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (!teamId || !owned.includes(teamId)) {
      teamId = owned[0] || null;
    }
  }

  if (!teamId) {
    res.status(400).json({ error: 'Target team is required for lead import' });
    return;
  }

  const teamRow = db.prepare('SELECT client_id, job_opening_id FROM teams WHERE id = ?').get(teamId) as
    | { client_id: string | null; job_opening_id: string | null }
    | undefined;

  const insertLead = db.prepare(`
    INSERT INTO candidate_leads (
      id, full_name, phone, normalized_phone, email, education, city, preferred_language,
      occupation, job_preference, region, consent_given, status, slot, classification,
      team_id, client_id, job_opening_id, assigned_to, source_batch, lead_kind, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'New Lead', 'unclassified', 'unclassified', ?, ?, ?, NULL, ?, 'team', ?)
  `);
  const insertHist = db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, NULL, 'New Lead', ?, ?, ?)
  `);
  const findDup = db.prepare('SELECT id, full_name FROM candidate_leads WHERE normalized_phone = ?');

  let insertedCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;
  const insertedIds: string[] = [];
  const duplicateDetails: Array<{ phone: string; full_name: string; existing_name: string }> = [];
  const seenInBatch = new Set<string>();

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const raw of rows) {
      const fullName = String(raw.full_name || '').trim();
      const phone = String(raw.phone || '').trim();
      const norm = normalizePhone(phone);
      const education = String(raw.education || '').trim();
      const city = String(raw.city || '').trim();
      const preferredLanguage = String(raw.preferred_language || 'English').trim() || 'English';
      const occupation = String(raw.occupation || '').trim();
      const jobPreference = String(raw.job_preference || '').trim();
      const region = String(raw.region || '').trim();
      const email = String(raw.email || '').trim().slice(0, 120);
      const consentGiven = req.body?.consentGiven === true || req.body?.consent_given === true ? 1 : 0;

      if (!fullName || norm.length < 7) {
        invalidCount++;
        continue;
      }

      if (seenInBatch.has(norm)) {
        duplicateCount++;
        duplicateDetails.push({ phone, full_name: fullName, existing_name: 'Duplicate within file' });
        continue;
      }

      const existing = findDup.get(norm) as { id: string; full_name: string } | undefined;
      if (existing) {
        duplicateCount++;
        duplicateDetails.push({ phone, full_name: fullName, existing_name: existing.full_name });
        continue;
      }

      seenInBatch.add(norm);
      const id = crypto.randomUUID();
      insertLead.run(
        id,
        fullName,
        phone,
        norm,
        email,
        education,
        city,
        preferredLanguage,
        occupation,
        jobPreference,
        region,
        consentGiven,
        teamId,
        teamRow?.client_id || null,
        teamRow?.job_opening_id || null,
        sourceBatch,
        u.id
      );
      insertHist.run(crypto.randomUUID(), id, `Imported via ${sourceBatch}`, u.id, u.full_name);
      insertedIds.push(id);
      insertedCount++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  writeAuditLog(u, 'LEADS_BULK_IMPORTED', 'team', teamId, {
    team_id: teamId,
    source_batch: sourceBatch,
    inserted_count: insertedCount,
    duplicate_count: duplicateCount,
    invalid_count: invalidCount,
  });

  res.status(201).json({
    insertedCount,
    duplicateCount,
    invalidCount,
    insertedIds,
    duplicateDetails,
  });
});

// Language-Compatible Equal Auto-Distribution (respecting 10/day quota & setting 2-day carryover)
// Manual Assign / Reassign
app.post('/api/leads/assign', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadIds: string[] = Array.isArray(req.body?.leadIds) ? (req.body.leadIds as unknown[]).map(String) : [];
  const recruiterId = String(req.body?.recruiterId || '');

  if (leadIds.length === 0 || !recruiterId) {
    res.status(400).json({ error: 'Lead IDs and target recruiter are required' });
    return;
  }

  const targetRec = db.prepare("SELECT * FROM profiles WHERE id = ? AND role = 'recruiter' AND is_active = 1").get(recruiterId) as Record<string, unknown> | undefined;
  if (!targetRec) {
    res.status(400).json({ error: 'Target recruiter not found or inactive' });
    return;
  }

  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (!targetRec.team_id || !owned.includes(String(targetRec.team_id))) {
      res.status(403).json({ error: 'Cannot assign leads to a recruiter outside your team' });
      return;
    }
  }

  const ph = leadIds.map(() => '?').join(',');
  const existingLeads = db.prepare(`SELECT id, team_id, assigned_to, full_name FROM candidate_leads WHERE id IN (${ph})`).all(...leadIds) as Array<{
    id: string;
    team_id: string | null;
    assigned_to: string | null;
    full_name: string;
  }>;

  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    for (const l of existingLeads) {
      if (!l.team_id || !owned.includes(l.team_id)) {
        res.status(403).json({ error: 'Cannot reassign leads belonging to another team' });
        return;
      }
    }
  }

  const teamInfo = targetRec.team_id
    ? (db.prepare('SELECT client_id, job_opening_id, carryover_days FROM teams WHERE id = ?').get(String(targetRec.team_id)) as
        | { client_id: string | null; job_opening_id: string | null; carryover_days: number }
        | undefined)
    : undefined;

  const carryoverDays = Number(teamInfo?.carryover_days || 2);
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + carryoverDays * 24 * 60 * 60 * 1000).toISOString();

  let updated = 0;
  const stmt = db.prepare(`
    UPDATE candidate_leads
    SET assigned_to = ?,
        team_id = COALESCE(team_id, ?),
        client_id = COALESCE(client_id, ?),
        job_opening_id = COALESCE(job_opening_id, ?),
        assigned_at = ?,
        carryover_expires_at = ?,
        batch_number = 0,
        batch_unlocked = 0,
        updated_at = ?
    WHERE id = ?
  `);

  for (const l of existingLeads) {
    if (l.assigned_to === recruiterId) continue;
    stmt.run(
      recruiterId,
      targetRec.team_id ? String(targetRec.team_id) : null,
      teamInfo?.client_id || null,
      teamInfo?.job_opening_id || null,
      nowIso,
      expiresIso,
      nowIso,
      l.id
    );
    updated++;
  }

  if (updated > 0) {
    recomputeFreelancerBatches(recruiterId);
    db.prepare('INSERT INTO notifications (id, user_id, type, title, message) VALUES (?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      recruiterId,
      'lead_assigned',
      `${updated} Lead${updated > 1 ? 's' : ''} Assigned`,
      `${u.full_name} manually assigned ${updated} candidate lead${updated > 1 ? 's' : ''} to you (${carryoverDays}-day window).`
    );
    writeAuditLog(u, 'LEADS_MANUALLY_ASSIGNED', 'profile', recruiterId, {
      team_id: targetRec.team_id,
      count: updated,
      recruiter_name: targetRec.full_name,
    });
  }

  res.json({ updatedCount: updated });
});

// Update Lead Status + Slot Classification + Mandatory Slot 2 Reason + 30-45 Day Earnings Record
// Maps free-text client feedback statuses (from the client's Excel sheet) to pipeline statuses.
function mapClientFeedbackStatus(raw: string): string | null {
  const s = raw.trim();
  const lower = s.toLowerCase();
  if (!lower) return null;
  if (VALID_STATUSES.has(s)) return s;
  if (/not\s*selected|not\s*shortlist|reject/.test(lower)) return 'Rejected';
  if (/not\s*interested|declin|not\s*int/.test(lower)) return 'Not Interested';
  if (/not\s*reachable|unreachable|no\s*answer/.test(lower)) return 'Not Reachable';
  if (/interview/.test(lower)) return 'Interview Scheduled';
  if (/join/.test(lower)) return 'Joined';
  if (/offer/.test(lower)) return 'Offer Released';
  if (/submit/.test(lower)) return 'Submitted to Client';
  if (/shortlist|select/.test(lower)) return 'Selected';
  if (/follow/.test(lower)) return 'Follow-up';
  if (/contact/.test(lower)) return 'Contacted';
  if (/interest/.test(lower)) return 'Interested';
  if (/new|fresh/.test(lower)) return 'New Lead';
  return null;
}

// Bulk import of client feedback Excel: updates candidate statuses for leads in the caller's scope.
app.post('/api/leads/import-feedback', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const rows = Array.isArray(req.body?.rows) ? (req.body.rows as Array<Record<string, unknown>>) : [];
  if (rows.length === 0) {
    res.status(400).json({ error: 'No feedback rows provided' });
    return;
  }
  const owned = u.role === 'team_lead' ? getLeadTeamIdsForLead(u.id) : null;
  const nowIso = new Date().toISOString();

  const leadVisibleToCaller = (lead: Record<string, unknown>): boolean => {
    if (!owned) return true;
    if (lead.team_id && owned.includes(String(lead.team_id))) return true;
    if (lead.assigned_to) {
      const t = db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(lead.assigned_to)) as { team_id: string | null } | undefined;
      if (t?.team_id && owned.includes(String(t.team_id))) return true;
    }
    return false;
  };

  const findByPhone = db.prepare('SELECT * FROM candidate_leads WHERE normalized_phone = ? LIMIT 1');
  const findByName = db.prepare("SELECT * FROM candidate_leads WHERE lower(full_name) = lower(?) LIMIT 1");

  const results = { updated: 0, skipped: 0, unmatched: [] as string[] };

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of rows) {
      const name = String(row.name || '').trim();
      const phone = String(row.phone || '').trim();
      const rawStatus = String(row.status || '').trim();
      const remark = String(row.remark || '').trim();
      const label = name || phone || '(blank row)';

      const status = mapClientFeedbackStatus(rawStatus);
      if (!status) {
        results.skipped++;
        continue;
      }

      const norm = normalizePhone(phone);
      let lead = (norm ? findByPhone.get(norm) : undefined) as Record<string, unknown> | undefined;
      if (!lead && name) lead = findByName.get(name) as Record<string, unknown> | undefined;
      if (!lead || !leadVisibleToCaller(lead)) {
        results.unmatched.push(label);
        continue;
      }

      const leadId = String(lead.id);
      const oldStatus = String(lead.status || '');
      const note = `Client feedback import: ${rawStatus}${remark ? ` — ${remark}` : ''}`;
      const rejectionReason = status === 'Rejected' ? (remark || 'Rejected via client feedback') : String(lead.rejection_reason || '');

      db.prepare(`
        UPDATE candidate_leads
        SET status = ?,
            rejection_reason = ?,
            last_remark = ?,
            last_contacted_at = ?,
            joined_company_at = CASE WHEN ? = 'Joined' AND joined_company_at IS NULL THEN ? ELSE joined_company_at END,
            updated_at = ?
        WHERE id = ?
      `).run(status, rejectionReason, note, nowIso, status, nowIso, nowIso, leadId);

      db.prepare(`
        INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), leadId, oldStatus, status, note, u.id, u.full_name, nowIso);

      db.prepare(`
        INSERT INTO lead_remarks (id, lead_id, author_id, author_name, call_outcome, remark, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), leadId, u.id, u.full_name, `Client Feedback: ${rawStatus}`, remark || note, nowIso);

      const refreshed = db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId) as Record<string, unknown>;
      createConversionEarnings(refreshed, u.id);
      results.updated++;
    }

    writeAuditLog(u, 'CLIENT_FEEDBACK_IMPORT', 'candidate_leads', 'bulk', {
      updated: results.updated,
      skipped: results.skipped,
      unmatched: results.unmatched.length,
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  res.json(results);
});

// Marks leads as exported/shared with the client so they can be filtered out of My Work.
app.post('/api/leads/mark-exported', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadIds: string[] = Array.isArray(req.body?.leadIds) ? (req.body.leadIds as unknown[]).map(String).slice(0, 500) : [];
  if (leadIds.length === 0) {
    res.status(400).json({ error: 'leadIds is required' });
    return;
  }
  const owned = u.role === 'team_lead' ? getLeadTeamIdsForLead(u.id) : null;
  const nowIso = new Date().toISOString();
  const placeholders = leadIds.map(() => '?').join(',');
  const scopeSql = owned
    ? `AND (team_id IN (${owned.map(() => '?').join(',')}) OR assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${owned.map(() => '?').join(',')})))`
    : '';
  const scopeParams = owned ? [...owned, ...owned] : [];
  const info = db
    .prepare(`UPDATE candidate_leads SET client_exported_at = ?, updated_at = ? WHERE id IN (${placeholders}) ${scopeSql}`)
    .run(nowIso, nowIso, ...leadIds, ...scopeParams);
  res.json({ updated: Number(info.changes || 0) });
});

app.patch('/api/leads/:id/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadId = String(req.params.id);
  const {
    status,
    slot,
    slot2Reason,
    remark,
    callOutcome,
    followUpAt,
    followUpNote,
    jobOpeningId,
    vestingDays,
    classification,
    rejectionReason,
    doNotContact,
    consentGiven,
    occupation,
    jobPreference,
    region,
    interviewAt,
    interviewNote,
    interviewStatus,
  } = req.body || {};

  if (!VALID_STATUSES.has(String(status))) {
    res.status(400).json({ error: 'Invalid candidate status' });
    return;
  }
  const VALID_CLASSIFICATIONS = new Set(['unclassified', 'interested', 'pending', 'rejected']);
  if (classification !== undefined && !VALID_CLASSIFICATIONS.has(String(classification))) {
    res.status(400).json({ error: 'Invalid candidate classification' });
    return;
  }

  const lead = db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId) as Record<string, unknown> | undefined;
  if (!lead) {
    res.status(404).json({ error: 'Candidate lead not found' });
    return;
  }

  if (u.role === 'recruiter' && String(lead.assigned_to || '') !== u.id) {
    res.status(403).json({ error: 'Access denied: you can only update leads assigned to you' });
    return;
  }
  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    const assigneeTeam = lead.assigned_to
      ? (db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(lead.assigned_to)) as { team_id: string | null } | undefined)?.team_id
      : null;
    const visible =
      (lead.team_id && owned.includes(String(lead.team_id))) ||
      (assigneeTeam && owned.includes(String(assigneeTeam))) ||
      lead.slot === 'slot2_reason';
    if (!visible) {
      res.status(403).json({ error: 'Access denied: lead belongs to another team' });
      return;
    }
  }
  if (Number(lead.do_not_contact || 0) === 1 && ['interested', 'pending', 'rejected'].includes(String(classification || ''))) {
    res.status(400).json({ error: 'Candidate requested do-not-contact; classification is locked.' });
    return;
  }

  const nextSlot = slot && VALID_SLOTS.has(String(slot)) ? String(slot) : String(lead.slot || 'unclassified');
  const cleanReason = String(slot2Reason !== undefined ? slot2Reason : remark || lead.slot2_reason || '').trim();
  const cleanRemark = String(remark || '').trim();
  const nextClassification = classification !== undefined ? String(classification) : String(lead.classification || 'unclassified');
  const cleanRejectionReason = String(rejectionReason !== undefined ? rejectionReason : lead.rejection_reason || '').trim();
  const nextDoNotContact = doNotContact !== undefined ? (doNotContact ? 1 : 0) : Number(lead.do_not_contact || 0);
  const nextConsent = consentGiven !== undefined ? (consentGiven ? 1 : 0) : Number(lead.consent_given || 0);
  const nextOccupation = occupation !== undefined ? String(occupation).trim() : String(lead.occupation || '');
  const nextJobPreference = jobPreference !== undefined ? String(jobPreference).trim() : String(lead.job_preference || '');
  const nextRegion = region !== undefined ? String(region).trim() : String(lead.region || '');
  const nextInterviewAt = interviewAt !== undefined ? (interviewAt ? String(interviewAt) : null) : lead.interview_at ? String(lead.interview_at) : null;
  const nextInterviewNote = interviewNote !== undefined ? String(interviewNote).trim() : String(lead.interview_note || '');
  const nextInterviewStatus = interviewStatus !== undefined ? String(interviewStatus).trim() : String(lead.interview_status || '');

  // Mandatory reason checks
  if (nextSlot === 'slot2_reason' && !cleanReason) {
    res.status(400).json({ error: 'Every Slot 2 candidate must have a noted reason before saving.' });
    return;
  }
  if ((nextClassification === 'rejected' || String(status) === 'Rejected') && !cleanRejectionReason) {
    res.status(400).json({ error: 'A rejection reason is mandatory before closing a candidate.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const nextFollowUp = followUpAt === '' ? null : followUpAt ? String(followUpAt) : lead.next_follow_up_at ? String(lead.next_follow_up_at) : null;
  const nextJobId = jobOpeningId !== undefined ? (jobOpeningId ? String(jobOpeningId) : null) : lead.job_opening_id ? String(lead.job_opening_id) : null;
  const reqVesting = vestingDays !== undefined ? retentionDays() : Number(lead.vesting_days_required || retentionDays());
  const becameProcessed = isLeadProcessed({ ...lead, classification: nextClassification, status });
  const processedAt = becameProcessed ? (lead.processed_at ? String(lead.processed_at) : nowIso) : null;
  const pendingSince =
    nextClassification === 'pending'
      ? lead.classification === 'pending' && lead.pending_since
        ? String(lead.pending_since)
        : nowIso
      : null;

  let nextClientId = lead.client_id ? String(lead.client_id) : null;
  if (nextJobId) {
    const jRow = db.prepare('SELECT client_id FROM job_openings WHERE id = ?').get(nextJobId) as { client_id: string } | undefined;
    if (jRow) nextClientId = jRow.client_id;
  }

  const isSelectedOrJoined = String(status) === 'Joined' || String(status) === 'Selected';
  const joinedCompanyAt =
    String(status) === 'Joined'
      ? lead.joined_company_at
        ? String(lead.joined_company_at)
        : nowIso
      : lead.joined_company_at
        ? String(lead.joined_company_at)
        : null;

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      UPDATE candidate_leads
      SET status = ?,
          slot = ?,
          slot2_reason = ?,
          classification = ?,
          rejection_reason = ?,
          do_not_contact = ?,
          consent_given = ?,
          occupation = ?,
          job_preference = ?,
          region = ?,
          pending_since = ?,
          processed_at = COALESCE(?, processed_at),
          interview_at = ?,
          interview_note = ?,
          interview_status = ?,
          last_remark = CASE WHEN ? <> '' THEN ? ELSE last_remark END,
          last_contacted_at = ?,
          next_follow_up_at = ?,
          job_opening_id = ?,
          client_id = ?,
          joined_company_at = ?,
          vesting_days_required = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      String(status),
      nextSlot,
      nextSlot === 'slot2_reason' ? cleanReason : String(lead.slot2_reason || ''),
      nextClassification,
      nextClassification === 'rejected' ? cleanRejectionReason : String(lead.rejection_reason || ''),
      nextDoNotContact,
      nextConsent,
      nextOccupation,
      nextJobPreference,
      nextRegion,
      pendingSince,
      processedAt,
      nextInterviewAt,
      nextInterviewNote,
      nextInterviewStatus,
      cleanRemark || cleanReason,
      cleanRemark || cleanReason,
      nowIso,
      nextFollowUp,
      nextJobId,
      nextClientId,
      joinedCompanyAt,
      reqVesting,
      nowIso,
      leadId
    );

    const statusChanged =
      String(lead.status) !== String(status) ||
      String(lead.slot || 'unclassified') !== nextSlot ||
      String(lead.classification || 'unclassified') !== nextClassification;
    const hasNote = Boolean(cleanRemark || cleanReason || callOutcome);
    if (statusChanged || hasNote) {
      db.prepare(`
        INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        leadId,
        String(lead.status),
        String(status),
        `${nextSlot !== 'unclassified' ? `[${nextSlot}] ` : ''}${cleanReason || cleanRemark || String(callOutcome || '')}`.trim(),
        u.id,
        u.full_name,
        nowIso
      );
    }

    if (cleanRemark || cleanReason || callOutcome) {
      db.prepare(`
        INSERT INTO lead_remarks (id, lead_id, author_id, author_name, call_outcome, remark, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        leadId,
        u.id,
        u.full_name,
        String(callOutcome || `${status} (${nextSlot})`),
        cleanRemark || cleanReason || `Updated status to ${status}`,
        nowIso
      );
    }

    // Not Interested → return the lead to Slot 2 for other recruiters (hidden from whoever marked it)
    const isNotInterestedRecycle =
      String(status) === 'Not Interested' &&
      (u.role !== 'recruiter' || String(lead.assigned_to || '') === u.id);
    if (isNotInterestedRecycle) {
      const poolNote = `Moved to shared pool: marked Not Interested by ${u.full_name}${cleanRemark ? ` — ${cleanRemark}` : ''}`;
      db.prepare(`
        UPDATE candidate_leads
        SET is_shared_pool = 1,
            slot = 'slot2_reason',
            slot2_reason = ?,
            consent_given = 1,
            pool_hidden_for = ?,
            origin_team_id = COALESCE(origin_team_id, team_id),
            origin_client_id = COALESCE(origin_client_id, client_id),
            assigned_to = NULL,
            assigned_at = NULL,
            batch_number = 0,
            batch_unlocked = 0,
            pool_claimed_at = NULL,
            next_follow_up_at = NULL,
            last_remark = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(cleanRemark || 'Marked Not Interested', u.id, poolNote, leadId);
      db.prepare(`
        INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name, changed_at)
        VALUES (?, ?, ?, 'Shared Pool', ?, ?, ?, ?)
      `).run(crypto.randomUUID(), leadId, String(status), poolNote, u.id, u.full_name, nowIso);
    }

    if (followUpAt) {
      const targetRecruiter = lead.assigned_to ? String(lead.assigned_to) : u.id;
      db.prepare(`
        INSERT INTO follow_ups (id, lead_id, recruiter_id, scheduled_at, note, is_completed)
        VALUES (?, ?, ?, ?, ?, 0)
      `).run(crypto.randomUUID(), leadId, targetRecruiter, String(followUpAt), String(followUpNote || cleanRemark || 'Scheduled follow-up call'));

      db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, message, lead_id)
        VALUES (?, ?, 'follow_up', 'Follow-up Scheduled', ?, ?)
      `).run(
        crypto.randomUUID(),
        targetRecruiter,
        `Reminder for ${String(lead.full_name)} at ${new Date(String(followUpAt)).toLocaleString()}`,
        leadId
      );
    }

    // Create incentive ledger entries when a candidate actually joins (60-day retention rule)
    if (isSelectedOrJoined && incentivesEnabled()) {
      const converterId = lead.assigned_to ? String(lead.assigned_to) : u.id;
      const referredById = lead.referred_by ? String(lead.referred_by) : null;
      const existingCount = (db.prepare('SELECT COUNT(*) as cnt FROM recruiter_earnings WHERE lead_id = ?').get(leadId) as { cnt: number }).cnt;

      if (existingCount === 0) {
        const tenureCompleted = joinedCompanyAt && daysBetween(joinedCompanyAt) >= reqVesting ? 1 : 0;
        const entries: Array<{ recruiterId: string; incentiveType: string; amount: number; note: string }> = [];

        const referrerProfile = referredById
          ? (db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(referredById) as { team_id: string | null } | undefined)
          : undefined;
        const converterProfile = db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(converterId) as
          | { team_id: string | null }
          | undefined;
        const isCrossTeamReferral = Boolean(
          referredById &&
            referredById !== converterId &&
            referrerProfile?.team_id &&
            converterProfile?.team_id &&
            String(referrerProfile.team_id) !== String(converterProfile.team_id)
        );
        const isReferralLead =
          Boolean(referredById) ||
          String(lead.slot || '') === 'slot3_referral' ||
          String(lead.lead_kind || '') === 'self_referral';
        const referralApproved = String(lead.referral_status || 'pending') === 'approved';

        if (isReferralLead && !referralApproved) {
          // Referral incentive is only created after TL/Admin approves the referral
        } else if (isCrossTeamReferral) {
          const total = Math.max(1, Math.round(numericSetting('cross_team_referral_total', 1000)));
          const originPct = Math.min(90, Math.max(0, Math.round(numericSetting('cross_team_origin_percent', 30))));
          const originAmount = Math.round((total * originPct) / 100);
          entries.push(
            {
              recruiterId: referredById!,
              incentiveType: 'cross_team_origin',
              amount: originAmount,
              note: `Cross-team referral origin share (${originPct}%)`,
            },
            {
              recruiterId: converterId,
              incentiveType: 'cross_team_converting',
              amount: total - originAmount,
              note: `Cross-team referral converting share (${100 - originPct}%)`,
            }
          );
        } else if (referredById === converterId || String(lead.lead_kind || '') === 'self_referral') {
          entries.push({
            recruiterId: converterId,
            incentiveType: 'self_referral',
            amount: Math.round(numericSetting('self_referral_incentive', 1000)),
            note: 'Self-referral conversion',
          });
        } else if (String(lead.lead_kind || '') === 'shared_pool') {
          entries.push({
            recruiterId: converterId,
            incentiveType: 'shared_pool',
            amount: Math.round(numericSetting('shared_pool_incentive', 700)),
            note: 'Shared pool conversion',
          });
        } else {
          entries.push({
            recruiterId: converterId,
            incentiveType: 'regular',
            amount: Math.round(numericSetting('regular_incentive', 500)),
            note: 'Regular team lead conversion',
          });
        }

        const insertEarning = db.prepare(`
          INSERT INTO recruiter_earnings (
            id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount,
            candidate_joined_at, vesting_days_required, recruiter_notice_completed,
            candidate_tenure_completed, status, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'pending', ?)
        `);
        for (const entry of entries) {
          if (!entry.recruiterId) continue;
          insertEarning.run(
            crypto.randomUUID(),
            entry.recruiterId,
            leadId,
            nextClientId,
            nextJobId,
            entry.incentiveType,
            entry.amount,
            joinedCompanyAt || nowIso,
            reqVesting,
            tenureCompleted,
            `${entry.note} — eligible after ${reqVesting} days of employment`
          );
          notifyUser(
            entry.recruiterId,
            'Incentive Pending',
            `₹${entry.amount} incentive recorded for ${String(lead.full_name)}. It becomes eligible after ${reqVesting} days of employment.`,
            leadId
          );
        }
      }
    }

    if (lead.assigned_to) {
      recomputeFreelancerBatches(String(lead.assigned_to));
    }

    writeAuditLog(u, 'LEAD_STATUS_CHANGED', 'candidate_lead', leadId, {
      candidate_name: lead.full_name,
      old_status: lead.status,
      new_status: status,
      classification: nextClassification,
      slot: nextSlot,
      team_id: lead.team_id,
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: (err as Error).message });
    return;
  }

  res.json({ ok: true });
});

app.get('/api/leads/:id/resume', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadId = String(req.params.id);
  const lead = db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId) as Record<string, unknown> | undefined;
  if (!lead) {
    res.status(404).json({ error: 'Candidate lead not found' });
    return;
  }
  const stored = String(lead.resume_file || '');
  if (!stored) {
    res.status(404).json({ error: 'No resume uploaded for this candidate' });
    return;
  }
  // Admin: all. Team Lead: own teams. Recruiter: only own assigned leads.
  if (u.role === 'recruiter' && String(lead.assigned_to || '') !== u.id && String(lead.referred_by || '') !== u.id) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    const assigneeTeam = lead.assigned_to
      ? (db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(lead.assigned_to)) as { team_id: string | null } | undefined)?.team_id
      : null;
    const visible =
      (lead.team_id && owned.includes(String(lead.team_id))) ||
      (assigneeTeam && owned.includes(String(assigneeTeam)));
    if (!visible) {
      res.status(403).json({ error: 'Access denied: lead belongs to another team' });
      return;
    }
  }

  const filePath = path.join(UPLOADS_DIR, path.basename(stored));
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Resume file is missing on the server' });
    return;
  }
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const mime =
    ext === 'pdf' ? 'application/pdf'
    : ext === 'doc' ? 'application/msword'
    : ext === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    : ext === 'png' ? 'image/png'
    : 'image/jpeg';
  const downloadName = String(lead.resume_name || `resume_${leadId}.${ext}`);
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName.replace(/"/g, '')}"`);
  fs.createReadStream(filePath).pipe(res);
});

app.post('/api/leads/:id/click-to-call', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadId = String(req.params.id);
  const lead = db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId) as Record<string, unknown> | undefined;
  if (!lead) {
    res.status(404).json({ error: 'Lead not found' });
    return;
  }
  if (u.role === 'recruiter' && String(lead.assigned_to || '') !== u.id) {
    logSecurityEvent({
      actorId: u.id,
      actorName: u.full_name,
      actorRole: u.role,
      eventType: 'unauthorized_reveal_attempt',
      leadId,
      req,
      detail: { channel: 'click_to_call', candidate_name: String(lead.full_name || '') },
    });
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  if (u.role === 'recruiter') {
    const recentReveals = countSecurityEvents(u.id, ['contact_reveal'], 60);
    if (recentReveals >= CONTACT_REVEAL_LIMIT_PER_HOUR) {
      logSecurityEvent({
        actorId: u.id,
        actorName: u.full_name,
        actorRole: u.role,
        eventType: 'security_rate_limited',
        leadId,
        req,
        detail: { limit: CONTACT_REVEAL_LIMIT_PER_HOUR, window_minutes: 60, action: 'click_to_call' },
      });
      res.status(429).json({ error: 'Dial rate limit exceeded. Please try again later.' });
      return;
    }
    logSecurityEvent({
      actorId: u.id,
      actorName: u.full_name,
      actorRole: u.role,
      eventType: 'contact_reveal',
      leadId,
      req,
      detail: { channel: 'click_to_call', candidate_name: String(lead.full_name || '') },
    });
  }

  const nowIso = new Date().toISOString();
  db.prepare('UPDATE candidate_leads SET last_contacted_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, leadId);
  db.prepare(`
    INSERT INTO lead_remarks (id, lead_id, author_id, author_name, call_outcome, remark, created_at)
    VALUES (?, ?, ?, ?, 'Click-to-Call Initiated', 'Outbound dial initiated via portal', ?)
  `).run(crypto.randomUUID(), leadId, u.id, u.full_name, nowIso);
  writeAuditLog(u, 'CLICK_TO_CALL', 'candidate_lead', leadId, { candidate_name: lead.full_name, team_id: lead.team_id });
  res.json({ ok: true, phone: lead.phone });
});

app.delete('/api/leads/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const leadId = String(req.params.id);
  db.prepare('DELETE FROM candidate_leads WHERE id = ?').run(leadId);
  writeAuditLog(req.user!, 'LEAD_DELETED', 'candidate_lead', leadId, {});
  res.json({ ok: true });
});

// ======================== EARNINGS & 30-45 DAY VESTING ========================
app.get('/api/earnings', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  let where = '';
  const params: string[] = [];

  if (u.role === 'recruiter') {
    where = 'WHERE e.recruiter_id = ?';
    params.push(u.id);
  } else if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (owned.length === 0) {
      res.json({ items: [], summary: { pendingVestingTotal: 0, pendingTotal: 0, eligibleTotal: 0, approvedTotal: 0, paidTotal: 0 } });
      return;
    }
    where = `WHERE p.team_id IN (${owned.map(() => '?').join(',')})`;
    params.push(...owned);
  }

  const rows = db
    .prepare(`
      SELECT e.*,
             p.full_name as recruiter_name,
             p.notice_period_days as recruiter_notice_days,
             p.notice_start_date as recruiter_notice_start_date,
             p.created_at as recruiter_created_at,
             cl.full_name as lead_name,
             ref.full_name as referred_by_name,
             c.name as client_name,
             j.title as job_title
      FROM recruiter_earnings e
      JOIN profiles p ON p.id = e.recruiter_id
      JOIN candidate_leads cl ON cl.id = e.lead_id
      LEFT JOIN profiles ref ON ref.id = cl.referred_by
      LEFT JOIN client_companies c ON c.id = e.client_id
      LEFT JOIN job_openings j ON j.id = e.job_opening_id
      ${where}
      ORDER BY e.created_at DESC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const items = rows.map((r) => {
    const noticeDays = Number(r.recruiter_notice_days || 30);
    const noticeElapsed = daysBetween(String(r.recruiter_notice_start_date || r.recruiter_created_at));
    const candidateDaysWorked = daysBetween(String(r.candidate_joined_at));
    const vestingReq = Number(r.vesting_days_required || retentionDays());
    const tenureCompleted = Boolean(r.candidate_tenure_completed) || candidateDaysWorked >= vestingReq;
    const storedStatus = String(r.status || 'pending');
    const status = storedStatus === 'paid' || storedStatus === 'approved'
      ? storedStatus
      : tenureCompleted
        ? 'eligible'
        : 'pending';

    return {
      id: String(r.id),
      recruiter_id: String(r.recruiter_id),
      recruiter_name: String(r.recruiter_name),
      recruiter_notice_days: noticeDays,
      recruiter_notice_elapsed_days: noticeElapsed,
      lead_id: String(r.lead_id),
      lead_name: String(r.lead_name),
      referred_by_name: r.referred_by_name ? String(r.referred_by_name) : null,
      client_id: r.client_id ? String(r.client_id) : null,
      client_name: r.client_name ? String(r.client_name) : 'Client',
      job_opening_id: r.job_opening_id ? String(r.job_opening_id) : null,
      job_title: r.job_title ? String(r.job_title) : 'Role',
      incentive_type: String(r.incentive_type || 'regular'),
      conversion_type: String(r.incentive_type || 'regular') === 'regular' ? 'normal' : 'referral',
      amount: Number(r.amount),
      candidate_joined_at: String(r.candidate_joined_at),
      vesting_days_required: vestingReq,
      candidate_days_worked: candidateDaysWorked,
      recruiter_notice_completed: true,
      candidate_tenure_completed: tenureCompleted,
      status: status as 'pending' | 'eligible' | 'approved' | 'paid',
      approved_at: r.approved_at ? String(r.approved_at) : null,
      paid_at: r.paid_at ? String(r.paid_at) : null,
      notes: String(r.notes || ''),
      created_at: String(r.created_at),
    };
  });

  const bonusConds: string[] = [];
  const bonusParams: string[] = [];
  if (u.role === 'recruiter') {
    bonusConds.push('lbc.recruiter_id = ?');
    bonusParams.push(u.id);
  } else if (u.role === 'team_lead') {
    const ownedTeams = getLeadTeamIdsForLead(u.id);
    if (ownedTeams.length === 0) {
      bonusConds.push('1 = 0');
    } else {
      bonusConds.push(`p2.team_id IN (${ownedTeams.map(() => '?').join(',')})`);
      bonusParams.push(...ownedTeams);
    }
  }
  const bonusRows = db
    .prepare(`
      SELECT lbc.*, p2.full_name as recruiter_name
      FROM login_bonus_credits lbc
      JOIN profiles p2 ON p2.id = lbc.recruiter_id
      ${bonusConds.length ? `WHERE ${bonusConds.join(' AND ')}` : ''}
      ORDER BY lbc.created_at DESC
    `)
    .all(...bonusParams) as Array<Record<string, unknown>>;

  for (const r of bonusRows) {
    const createdAt = String(r.created_at);
    const daysWorked = daysBetween(createdAt);
    const vestingReq = retentionDays();
    const tenureCompleted = daysWorked >= vestingReq;
    const storedStatus = String(r.status || 'pending');
    const status = storedStatus === 'paid' || storedStatus === 'approved'
      ? storedStatus
      : tenureCompleted
        ? 'eligible'
        : 'pending';
    items.push({
      id: `lb_${String(r.id)}`,
      recruiter_id: String(r.recruiter_id),
      recruiter_name: String(r.recruiter_name),
      recruiter_notice_days: 0,
      recruiter_notice_elapsed_days: 0,
      lead_id: '',
      lead_name: `Daily Login Bonus — Day ${Number(r.day_number)}`,
      referred_by_name: null,
      client_id: null,
      client_name: 'Internal',
      job_opening_id: null,
      job_title: 'Login Reward',
      incentive_type: 'login_bonus',
      conversion_type: 'normal',
      amount: Number(r.amount),
      candidate_joined_at: createdAt,
      vesting_days_required: vestingReq,
      candidate_days_worked: daysWorked,
      recruiter_notice_completed: true,
      candidate_tenure_completed: tenureCompleted,
      status: status as 'pending' | 'eligible' | 'approved' | 'paid',
      approved_at: r.approved_at ? String(r.approved_at) : null,
      paid_at: r.paid_at ? String(r.paid_at) : null,
      notes: String(r.notes || ''),
      created_at: createdAt,
    });
  }

  const pendingVestingTotal = items.filter((i) => i.status === 'pending').reduce((s, i) => s + i.amount, 0);
  const eligibleTotal = items.filter((i) => i.status === 'eligible').reduce((s, i) => s + i.amount, 0);
  const approvedTotal = items.filter((i) => i.status === 'approved').reduce((s, i) => s + i.amount, 0);
  const paidTotal = items.filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount, 0);

  res.json({ items, summary: { pendingVestingTotal, pendingTotal: pendingVestingTotal, eligibleTotal, approvedTotal, paidTotal } });
});

app.patch('/api/earnings/:id/verify', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);

  if (id.startsWith('lb_')) {
    const bonusId = id.slice(3);
    const bonus = db.prepare('SELECT * FROM login_bonus_credits WHERE id = ?').get(bonusId) as Record<string, unknown> | undefined;
    if (!bonus) {
      res.status(404).json({ error: 'Earning record not found' });
      return;
    }
    const body = req.body || {};
    const validStatuses = new Set(['pending', 'eligible', 'approved', 'paid']);
    const requestedStatus = body.status ? String(body.status) : null;
    if (requestedStatus && !validStatuses.has(requestedStatus)) {
      res.status(400).json({ error: 'Invalid incentive status' });
      return;
    }
    const tenureDone = daysBetween(String(bonus.created_at)) >= retentionDays();
    let nextStatus = requestedStatus || (tenureDone ? 'eligible' : 'pending');
    if ((nextStatus === 'approved' || nextStatus === 'paid') && !tenureDone) {
      res.status(400).json({ error: 'Retention period of ' + retentionDays() + ' days has not elapsed yet' });
      return;
    }
    if (nextStatus === 'pending' && tenureDone) nextStatus = 'eligible';
    const approvedAt = nextStatus === 'approved' ? new Date().toISOString() : bonus.approved_at ? String(bonus.approved_at) : null;
    const paidAt = nextStatus === 'paid' ? new Date().toISOString() : bonus.paid_at ? String(bonus.paid_at) : null;
    db.prepare(`
      UPDATE login_bonus_credits
      SET status = ?,
          approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END,
          approved_at = COALESCE(?, approved_at),
          paid_at = ?,
          notes = COALESCE(?, notes),
          updated_at = datetime('now')
      WHERE id = ?
    `).run(nextStatus, nextStatus, req.user!.id, approvedAt, paidAt, body.notes ?? null, bonusId);
    writeAuditLog(req.user!, 'INCENTIVE_STATUS_UPDATED', 'login_bonus', bonusId, { status: nextStatus });
    notifyUser(String(bonus.recruiter_id), 'Payment Update', `Daily login bonus ₹${Number(bonus.amount)} is now ${nextStatus.replace('_', ' ')}.`, null);
    res.json({ ok: true });
    return;
  }

  const existing = db.prepare('SELECT * FROM recruiter_earnings WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Earning record not found' });
    return;
  }

  const body = req.body || {};
  const vestingDays = body.vesting_days_required !== undefined ? Math.max(1, Math.round(Number(body.vesting_days_required))) : Number(existing.vesting_days_required || retentionDays());
  const tenureDone = body.candidate_tenure_completed !== undefined ? (body.candidate_tenure_completed ? 1 : 0) : Number(existing.candidate_tenure_completed);
  const requestedStatus = body.status ? String(body.status) : null;
  const validStatuses = new Set(['pending', 'eligible', 'approved', 'paid']);
  if (requestedStatus && !validStatuses.has(requestedStatus)) {
    res.status(400).json({ error: 'Invalid incentive status' });
    return;
  }
  let nextStatus = requestedStatus || (tenureDone ? 'eligible' : 'pending');
  if (nextStatus === 'approved' || nextStatus === 'paid') {
    const tenureCheck = tenureDone || daysBetween(String(existing.candidate_joined_at)) >= vestingDays;
    if (!tenureCheck) {
      res.status(400).json({ error: 'Candidate has not completed the configured retention period' });
      return;
    }
  }
  if (nextStatus === 'pending' && tenureDone) nextStatus = 'eligible';
  const approvedAt = nextStatus === 'approved' ? new Date().toISOString() : existing.approved_at ? String(existing.approved_at) : null;
  const paidAt = nextStatus === 'paid' ? new Date().toISOString() : existing.paid_at ? String(existing.paid_at) : null;

  db.prepare(`
    UPDATE recruiter_earnings
    SET vesting_days_required = ?,
        candidate_tenure_completed = ?,
        status = ?,
        approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END,
        approved_at = COALESCE(?, approved_at),
        paid_at = ?,
        notes = COALESCE(?, notes),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(vestingDays, tenureDone, nextStatus, nextStatus, req.user!.id, approvedAt, paidAt, body.notes ?? null, id);

  writeAuditLog(req.user!, 'INCENTIVE_STATUS_UPDATED', 'recruiter_earning', id, { status: nextStatus, vesting_days_required: vestingDays });
  notifyUser(String(existing.recruiter_id), 'Payment Update', `Incentive ₹${Number(existing.amount)} is now ${nextStatus.replace('_', ' ')}.`, String(existing.lead_id));
  res.json({ ok: true });
});

app.get('/api/earnings/insights', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const teamId = u.team_id ? String(u.team_id) : null;

  const amountRows = teamId
    ? (db.prepare(`
        SELECT e.recruiter_id, e.incentive_type, e.status, SUM(e.amount) as amt, COUNT(*) as cnt
        FROM recruiter_earnings e
        JOIN profiles p ON p.id = e.recruiter_id
        WHERE p.team_id = ? AND p.role = 'recruiter'
        GROUP BY e.recruiter_id, e.incentive_type, e.status
      `).all(teamId) as Array<Record<string, unknown>>)
    : [];

  const bonusAmountRows = teamId
    ? (db.prepare(`
        SELECT lbc.recruiter_id, 'login_bonus' as incentive_type, lbc.status, SUM(lbc.amount) as amt, COUNT(*) as cnt
        FROM login_bonus_credits lbc
        JOIN profiles p ON p.id = lbc.recruiter_id
        WHERE p.team_id = ? AND p.role = 'recruiter'
        GROUP BY lbc.recruiter_id, lbc.status
      `).all(teamId) as Array<Record<string, unknown>>)
    : (db.prepare(`
        SELECT lbc.recruiter_id, 'login_bonus' as incentive_type, lbc.status, SUM(lbc.amount) as amt, COUNT(*) as cnt
        FROM login_bonus_credits lbc
        WHERE lbc.recruiter_id = ?
        GROUP BY lbc.recruiter_id, lbc.status
      `).all(u.id) as Array<Record<string, unknown>>);
  amountRows.push(...bonusAmountRows);

  const conversionRows = teamId
    ? (db.prepare(`
        SELECT e.recruiter_id, COUNT(DISTINCT e.lead_id) as conv
        FROM recruiter_earnings e
        JOIN profiles p ON p.id = e.recruiter_id
        WHERE p.team_id = ? AND p.role = 'recruiter'
        GROUP BY e.recruiter_id
      `).all(teamId) as Array<{ recruiter_id: string; conv: number }>)
    : [];

  const names = teamId
    ? (db.prepare("SELECT id, full_name FROM profiles WHERE team_id = ? AND role = 'recruiter' AND is_active = 1 ORDER BY full_name").all(teamId) as Array<{ id: string; full_name: string }>)
    : [{ id: u.id, full_name: u.full_name }];

  const convMap = new Map(conversionRows.map((r) => [String(r.recruiter_id), Number(r.conv)]));
  const board = names.map((n) => {
    const acc = { pending: 0, eligible: 0, approved: 0, paid: 0 };
    for (const r of amountRows) {
      if (String(r.recruiter_id) !== String(n.id)) continue;
      const amt = Number(r.amt || 0);
      const st = String(r.status || 'pending');
      if (st === 'paid') acc.paid += amt;
      else if (st === 'approved') acc.approved += amt;
      else if (st === 'eligible') acc.eligible += amt;
      else acc.pending += amt;
    }
    return {
      recruiter_id: String(n.id),
      full_name: String(n.full_name),
      conversions: convMap.get(String(n.id)) || 0,
      ...acc,
      total: acc.pending + acc.eligible + acc.approved + acc.paid,
      is_me: String(n.id) === u.id,
    };
  }).sort((a, b) => b.total - a.total || b.conversions - a.conversions);

  const mineRow = board.find((b) => b.is_me) || {
    recruiter_id: u.id,
    full_name: u.full_name,
    conversions: 0,
    pending: 0,
    eligible: 0,
    approved: 0,
    paid: 0,
    total: 0,
    is_me: true,
  };

  const total = Math.max(1, Math.round(numericSetting('cross_team_referral_total', 1000)));
  const originPct = Math.min(90, Math.max(0, Math.round(numericSetting('cross_team_origin_percent', 30))));

  res.json({
    amounts: {
      regular: Math.round(numericSetting('regular_incentive', 500)),
      sharedPool: Math.round(numericSetting('shared_pool_incentive', 700)),
      selfReferral: Math.round(numericSetting('self_referral_incentive', 1000)),
      crossTeamConverting: total - Math.round((total * originPct) / 100),
      loginBonus: loginBonusAmount(),
      loginBonusDays: loginBonusDays(),
      retentionDays: retentionDays(),
      incentivesEnabled: incentivesEnabled(),
    },
    mine: {
      pending: mineRow.pending,
      eligible: mineRow.eligible,
      approved: mineRow.approved,
      paid: mineRow.paid,
      conversions: mineRow.conversions,
    },
    leaderboard: board,
  });
});

// ======================== CONTACT REVEAL & CLIENT SECURITY ========================
app.post('/api/leads/:id/reveal-contact', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const leadId = String(req.params.id);
  const lead = db
    .prepare('SELECT id, full_name, phone, email, assigned_to FROM candidate_leads WHERE id = ?')
    .get(leadId) as Record<string, unknown> | undefined;

  if (!lead) {
    res.status(404).json({ error: 'Candidate lead not found' });
    return;
  }

  // Freelancers may only reveal contact details for candidates assigned to them
  if (String(lead.assigned_to || '') !== u.id) {
    logSecurityEvent({
      actorId: u.id,
      actorName: u.full_name,
      actorRole: u.role,
      eventType: 'unauthorized_reveal_attempt',
      leadId,
      req,
      detail: { candidate_name: String(lead.full_name || ''), assigned_to: lead.assigned_to ? String(lead.assigned_to) : null },
    });
    writeAuditLog(u, 'UNAUTHORIZED_CONTACT_REVEAL', 'candidate_lead', leadId, { candidate_name: lead.full_name });
    res.status(403).json({ error: 'Access denied: candidate is not assigned to you' });
    return;
  }

  const recentReveals = countSecurityEvents(u.id, ['contact_reveal'], 60);
  if (recentReveals >= CONTACT_REVEAL_LIMIT_PER_HOUR) {
    logSecurityEvent({
      actorId: u.id,
      actorName: u.full_name,
      actorRole: u.role,
      eventType: 'security_rate_limited',
      leadId,
      req,
      detail: { limit: CONTACT_REVEAL_LIMIT_PER_HOUR, window_minutes: 60, action: 'contact_reveal' },
    });
    res.status(429).json({ error: 'Contact reveal rate limit exceeded. Please try again later.' });
    return;
  }

  logSecurityEvent({
    actorId: u.id,
    actorName: u.full_name,
    actorRole: u.role,
    eventType: 'contact_reveal',
    leadId,
    req,
    detail: { channel: 'manual_reveal', candidate_name: String(lead.full_name || '') },
  });
  writeAuditLog(u, 'CONTACT_REVEALED', 'candidate_lead', leadId, { candidate_name: lead.full_name });

  res.json({ phone: String(lead.phone || ''), email: String(lead.email || '') });
});

const CLIENT_EVENT_TYPES = new Set([
  'copy_attempt',
  'cut_attempt',
  'print_attempt',
  'context_menu',
  'drag_attempt',
  'text_select_attempt',
  'devtools_suspected',
]);

app.post('/api/security/client-event', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const eventType = String(req.body?.event_type || '');
  if (!CLIENT_EVENT_TYPES.has(eventType)) {
    res.status(400).json({ error: 'Unsupported client event type' });
    return;
  }
  const recent = countSecurityEvents(u.id, Array.from(CLIENT_EVENT_TYPES), 60);
  if (recent >= CLIENT_EVENT_LIMIT_PER_HOUR) {
    res.status(429).json({ error: 'Too many client events' });
    return;
  }
  logSecurityEvent({
    actorId: u.id,
    actorName: u.full_name,
    actorRole: u.role,
    eventType: `client_${eventType}`,
    req,
    detail: {
      page: String(req.body?.page || '').slice(0, 120),
      note: String(req.body?.note || '').slice(0, 300),
    },
  });
  res.json({ ok: true });
});

// ======================== ADMIN SECURITY DASHBOARD ========================
app.get('/api/admin/security/overview', requireAuth, requireRole('admin'), (_req, res) => {
  const revealHistory = (db.prepare(`
    SELECT se.*, cl.full_name as lead_name
    FROM security_events se
    LEFT JOIN candidate_leads cl ON cl.id = se.lead_id
    WHERE se.event_type = 'contact_reveal'
    ORDER BY se.created_at DESC
    LIMIT 200
  `).all() as Array<Record<string, unknown>>).map((r) => ({ ...r, detail: safeJson(r.detail) }));

  const events = (db.prepare(`
    SELECT se.*, cl.full_name as lead_name
    FROM security_events se
    LEFT JOIN candidate_leads cl ON cl.id = se.lead_id
    ORDER BY se.created_at DESC
    LIMIT 300
  `).all() as Array<Record<string, unknown>>).map((r) => ({ ...r, detail: safeJson(r.detail) }));

  const loginHistory = (db.prepare(`
    SELECT * FROM security_events
    WHERE event_type IN ('login_success', 'login_failed')
    ORDER BY created_at DESC
    LIMIT 200
  `).all() as Array<Record<string, unknown>>).map((r) => ({ ...r, detail: safeJson(r.detail) }));

  // Stateless 2-hour tokens: a profile seen active within the token TTL counts as an active session
  const sessionCutoff = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const sessions = (db.prepare(`
    SELECT p.id, p.full_name, p.email, p.role, p.last_active_at, t.name as team_name
    FROM profiles p
    LEFT JOIN teams t ON t.id = p.team_id
    WHERE p.is_active = 1 AND p.last_active_at IS NOT NULL AND p.last_active_at >= ?
    ORDER BY p.last_active_at DESC
  `).all(sessionCutoff) as Array<Record<string, unknown>>);

  const freelancers = (db.prepare(`
    SELECT p.id, p.full_name, p.email, p.phone, p.is_active, p.can_export_data, p.last_active_at,
           t.name as team_name
    FROM profiles p
    LEFT JOIN teams t ON t.id = p.team_id
    WHERE p.role = 'recruiter'
    ORDER BY p.full_name
  `).all() as Array<Record<string, unknown>>);

  res.json({ revealHistory, events, loginHistory, sessions, freelancers });
});

app.patch('/api/admin/users/:id/export-permission', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const targetId = String(req.params.id);
  const allowed = req.body?.can_export === true || req.body?.can_export === 1 || req.body?.can_export === 'true';
  const target = db.prepare('SELECT id, full_name, role FROM profiles WHERE id = ?').get(targetId) as
    | { id: string; full_name: string; role: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  db.prepare('UPDATE profiles SET can_export_data = ? WHERE id = ?').run(allowed ? 1 : 0, targetId);
  writeAuditLog(req.user!, 'EXPORT_PERMISSION_CHANGED', 'profile', targetId, {
    target_name: target.full_name,
    target_role: target.role,
    can_export: allowed,
  });
  res.json({ ok: true, can_export_data: allowed });
});

function safeJson(val: unknown): unknown {
  try {
    return JSON.parse(String(val || '{}'));
  } catch {
    return {};
  }
}

// ======================== FOLLOW-UPS ========================
app.get('/api/follow-ups', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  let where = '';
  const params: string[] = [];

  if (u.role === 'recruiter') {
    where = 'WHERE f.recruiter_id = ?';
    params.push(u.id);
  } else if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (owned.length === 0) {
      res.json([]);
      return;
    }
    const ph = owned.map(() => '?').join(',');
    where = `WHERE cl.team_id IN (${ph})`;
    params.push(...owned);
  }

  const rows = db
    .prepare(`
      SELECT f.*, cl.full_name as lead_name, cl.phone as lead_phone, cl.preferred_language as lead_language, p.full_name as recruiter_name
      FROM follow_ups f
      JOIN candidate_leads cl ON cl.id = f.lead_id
      JOIN profiles p ON p.id = f.recruiter_id
      ${where}
      ORDER BY f.is_completed ASC, f.scheduled_at ASC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      ...r,
      lead_phone: u.role === 'recruiter' ? MASKED_CONTACT : r.lead_phone,
      is_completed: Boolean(r.is_completed),
    }))
  );
});

app.patch('/api/follow-ups/:id/complete', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const id = String(req.params.id);
  const f = db.prepare('SELECT * FROM follow_ups WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!f) {
    res.status(404).json({ error: 'Follow-up not found' });
    return;
  }
  if (u.role === 'recruiter' && String(f.recruiter_id) !== u.id) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  db.prepare('UPDATE follow_ups SET is_completed = 1, completed_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  res.json({ ok: true });
});

// ======================== TARGETS ========================
app.get('/api/targets', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  let where = '';
  const params: string[] = [];
  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    const ph = owned.map(() => '?').join(',');
    where = owned.length > 0 ? `WHERE rt.team_id IN (${ph}) OR rt.scope = 'global'` : `WHERE rt.scope = 'global'`;
    params.push(...owned);
  } else if (u.role === 'recruiter') {
    where = 'WHERE rt.recruiter_id = ? OR rt.team_id = ? OR rt.scope = "global"';
    params.push(u.id, u.team_id || '');
  }

  const rows = db
    .prepare(`
      SELECT rt.*, t.name as team_name, p.full_name as recruiter_name
      FROM recruitment_targets rt
      LEFT JOIN teams t ON t.id = rt.team_id
      LEFT JOIN profiles p ON p.id = rt.recruiter_id
      ${where}
      ORDER BY rt.updated_at DESC
    `)
    .all(...params);
  res.json(rows);
});

app.post('/api/targets', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const { scope, team_id, recruiter_id, period, calls_target, conversions_target, joined_target } = req.body || {};

  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (!team_id || !owned.includes(String(team_id)) || scope === 'global') {
      res.status(403).json({ error: 'Team Leads can only set targets for their own team or team recruiters' });
      return;
    }
  }

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO recruitment_targets (id, scope, team_id, recruiter_id, period, calls_target, conversions_target, joined_target, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    String(scope || 'team'),
    team_id || null,
    recruiter_id || null,
    String(period || 'daily'),
    Number(calls_target || 10),
    Number(conversions_target || 3),
    Number(joined_target || 1),
    u.id
  );

  if (scope === 'team' && team_id && period === 'daily') {
    db.prepare('UPDATE teams SET daily_target = ? WHERE id = ?').run(Number(calls_target || 10), team_id);
  }
  if (scope === 'recruiter' && recruiter_id && period === 'daily') {
    db.prepare('UPDATE profiles SET daily_target = ? WHERE id = ?').run(Number(calls_target || 10), recruiter_id);
  }

  writeAuditLog(u, 'TARGET_UPDATED', 'recruitment_target', id, { scope, team_id, recruiter_id, period, calls_target });
  res.status(201).json({ id });
});

// ======================== NOTIFICATIONS ========================
app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY is_read ASC, created_at DESC LIMIT 40')
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json(rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })));
});

app.patch('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(String(req.params.id), req.user!.id);
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

// ======================== TEAM UPDATES / ANNOUNCEMENTS ========================
app.get('/api/announcements/pending', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const rows = db
    .prepare(`
      SELECT a.*, t.name as team_name
      FROM announcements a
      LEFT JOIN teams t ON t.id = a.team_id
      WHERE COALESCE(a.is_active, 1) = 1
        AND COALESCE(a.audience, 'all') != 'team_lead'
        AND (a.team_id IS NULL OR a.team_id = ?)
        AND NOT EXISTS (SELECT 1 FROM announcement_acks k WHERE k.announcement_id = a.id AND k.user_id = ?)
      ORDER BY a.created_at DESC
      LIMIT 10
    `)
    .all(u.team_id ?? null, u.id) as Array<Record<string, unknown>>;
  res.json(rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    message: String(r.message),
    team_id: r.team_id ? String(r.team_id) : null,
    team_name: r.team_name ? String(r.team_name) : null,
    created_by_name: String(r.created_by_name),
    created_at: String(r.created_at),
  })));
});

app.get('/api/announcements/active', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const rows = db
    .prepare(`
      SELECT a.*, t.name as team_name
      FROM announcements a
      LEFT JOIN teams t ON t.id = a.team_id
      WHERE COALESCE(a.is_active, 1) = 1
        AND COALESCE(a.audience, 'all') != 'team_lead'
        AND (a.team_id IS NULL OR a.team_id = ?)
      ORDER BY a.created_at DESC
      LIMIT 50
    `)
    .all(u.team_id ?? null) as Array<Record<string, unknown>>;
  res.json(rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    message: String(r.message),
    team_id: r.team_id ? String(r.team_id) : null,
    team_name: r.team_name ? String(r.team_name) : null,
    created_by_name: String(r.created_by_name),
    created_at: String(r.created_at),
  })));
});

app.post('/api/announcements/:id/ack', requireAuth, requireRole('recruiter'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const a = db.prepare('SELECT * FROM announcements WHERE id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
  if (!a || (a.team_id && String(a.team_id) !== String(u.team_id || ''))) {
    res.status(404).json({ error: 'Announcement not found' });
    return;
  }
  db.prepare('INSERT OR IGNORE INTO announcement_acks (announcement_id, user_id) VALUES (?, ?)').run(String(a.id), u.id);
  res.json({ ok: true });
});

// ======================== ANALYTICS & REPORTS ========================
app.get('/api/analytics/summary', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  const period = String(req.query.period || 'monthly');
  const teamIdFilter = req.query.teamId ? String(req.query.teamId) : null;

  let leadScopeSql = '1=1';
  const scopeParams: string[] = [];

  if (u.role === 'recruiter') {
    leadScopeSql = 'cl.assigned_to = ?';
    scopeParams.push(u.id);
  } else if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (owned.length === 0) {
      res.json({
        metrics: { totalLeads: 0, assignedLeads: 0, unassignedLeads: 0, pendingCalls: 0, interviews: 0, conversions: 0, joined: 0, rejected: 0, conversionRate: 0 },
        statusBreakdown: [],
        trendSeries: [],
        teamPerformance: [],
        recruiterPerformance: [],
      });
      return;
    }
    const ph = owned.map(() => '?').join(',');
    leadScopeSql = `cl.team_id IN (${ph})`;
    scopeParams.push(...owned);
  } else if (teamIdFilter && teamIdFilter !== 'all') {
    leadScopeSql = 'cl.team_id = ?';
    scopeParams.push(teamIdFilter);
  }

  let dateClause = '';
  if (period === 'daily') {
    dateClause = "AND date(cl.updated_at) >= date('now', '-1 day')";
  } else if (period === 'weekly') {
    dateClause = "AND date(cl.updated_at) >= date('now', '-7 days')";
  } else if (period === 'monthly') {
    dateClause = "AND date(cl.updated_at) >= date('now', '-30 days')";
  }

  const leads = db
    .prepare(`SELECT cl.* FROM candidate_leads cl WHERE ${leadScopeSql} ${dateClause}`)
    .all(...scopeParams) as Array<Record<string, unknown>>;

  const totalLeads = leads.length;
  const assignedLeads = leads.filter((l) => Boolean(l.assigned_to)).length;
  const unassignedLeads = totalLeads - assignedLeads;
  const pendingCalls = leads.filter((l) => ['New Lead', 'Not Reachable', 'Follow-up'].includes(String(l.status))).length;
  const interviews = leads.filter((l) => String(l.status) === 'Interview Scheduled').length;
  const conversions = leads.filter((l) => ['Selected', 'Offer Released', 'Joined'].includes(String(l.status))).length;
  const joined = leads.filter((l) => String(l.status) === 'Joined').length;
  const rejected = leads.filter((l) => String(l.status) === 'Rejected').length;
  const conversionRate = totalLeads > 0 ? Number(((conversions / totalLeads) * 100).toFixed(1)) : 0;

  const statusCounts = new Map<string, number>();
  for (const s of VALID_STATUSES) statusCounts.set(s, 0);
  for (const l of leads) {
    const st = String(l.status);
    statusCounts.set(st, (statusCounts.get(st) || 0) + 1);
  }
  const statusBreakdown = Array.from(statusCounts.entries()).map(([status, count]) => ({ status, count }));

  const daysBack = period === 'daily' ? 3 : period === 'weekly' ? 7 : 14;
  const trendMap = new Map<string, { date: string; calls: number; interviews: number; conversions: number; joined: number }>();
  for (let i = daysBack - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    trendMap.set(key, {
      date: d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
      calls: 0,
      interviews: 0,
      conversions: 0,
      joined: 0,
    });
  }

  const histRows = db
    .prepare(`
      SELECT date(h.changed_at) as d, h.new_status
      FROM lead_status_history h
      JOIN candidate_leads cl ON cl.id = h.lead_id
      WHERE ${leadScopeSql} AND date(h.changed_at) >= date('now', ?)
    `)
    .all(...scopeParams, `-${daysBack} days`) as Array<{ d: string; new_status: string }>;

  for (const h of histRows) {
    const dObj = new Date(h.d);
    const label = dObj.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
    const entry = Array.from(trendMap.values()).find((v) => v.date === label);
    if (entry) {
      entry.calls++;
      if (h.new_status === 'Interview Scheduled') entry.interviews++;
      if (['Selected', 'Offer Released', 'Joined'].includes(h.new_status)) entry.conversions++;
      if (h.new_status === 'Joined') entry.joined++;
    }
  }

  let teamPerformance: Array<Record<string, unknown>> = [];
  if (u.role !== 'recruiter') {
    const teamQuery =
      u.role === 'admin'
        ? `SELECT t.*, p.full_name as lead_name, c.name as client_name, j.title as job_title
           FROM teams t
           LEFT JOIN profiles p ON p.id = t.lead_id
           LEFT JOIN client_companies c ON c.id = t.client_id
           LEFT JOIN job_openings j ON j.id = t.job_opening_id`
        : `SELECT t.*, p.full_name as lead_name, c.name as client_name, j.title as job_title
           FROM teams t
           LEFT JOIN profiles p ON p.id = t.lead_id
           LEFT JOIN client_companies c ON c.id = t.client_id
           LEFT JOIN job_openings j ON j.id = t.job_opening_id
           WHERE t.lead_id = ?`;
    const teams = (u.role === 'admin' ? db.prepare(teamQuery).all() : db.prepare(teamQuery).all(u.id)) as Array<Record<string, unknown>>;

    teamPerformance = teams.map((t) => {
      const tId = String(t.id);
      const tLeads = db.prepare('SELECT * FROM candidate_leads WHERE team_id = ?').all(tId) as Array<Record<string, unknown>>;
      const recCount = (db.prepare("SELECT COUNT(*) as cnt FROM profiles WHERE team_id = ? AND role = 'recruiter' AND is_active = 1").get(tId) as { cnt: number }).cnt;
      const tConv = tLeads.filter((l) => ['Selected', 'Offer Released', 'Joined'].includes(String(l.status))).length;
      return {
        teamId: tId,
        teamName: String(t.name),
        region: String(t.region),
        leadName: String(t.lead_name || 'Unassigned'),
        clientName: t.client_name ? String(t.client_name) : undefined,
        jobTitle: t.job_title ? String(t.job_title) : undefined,
        dailyTarget: Number(t.daily_target || 100),
        recruiterCount: recCount,
        totalLeads: tLeads.length,
        assignedLeads: tLeads.filter((l) => Boolean(l.assigned_to)).length,
        pendingCalls: tLeads.filter((l) => ['New Lead', 'Not Reachable', 'Follow-up'].includes(String(l.status))).length,
        interviews: tLeads.filter((l) => String(l.status) === 'Interview Scheduled').length,
        conversions: tConv,
        joined: tLeads.filter((l) => String(l.status) === 'Joined').length,
        conversionRate: tLeads.length > 0 ? Number(((tConv / tLeads.length) * 100).toFixed(1)) : 0,
      };
    });
  }

  let recSql = `
    SELECT p.*, t.name as team_name
    FROM profiles p
    LEFT JOIN teams t ON t.id = p.team_id
    WHERE p.role = 'recruiter'
  `;
  const recParams: string[] = [];
  if (u.role === 'recruiter') {
    recSql += ' AND p.id = ?';
    recParams.push(u.id);
  } else if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (owned.length > 0) {
      recSql += ` AND p.team_id IN (${owned.map(() => '?').join(',')})`;
      recParams.push(...owned);
    }
  } else if (teamIdFilter && teamIdFilter !== 'all') {
    recSql += ' AND p.team_id = ?';
    recParams.push(teamIdFilter);
  }

  const recRows = db.prepare(recSql).all(...recParams) as Array<Record<string, unknown>>;
  const recruiterPerformance = recRows
    .map((r) => {
      const rId = String(r.id);
      const rLeads = db.prepare('SELECT * FROM candidate_leads WHERE assigned_to = ?').all(rId) as Array<Record<string, unknown>>;
      const followUpsDue = (db.prepare('SELECT COUNT(*) as cnt FROM follow_ups WHERE recruiter_id = ? AND is_completed = 0').get(rId) as { cnt: number }).cnt;
      const rConv = rLeads.filter((l) => ['Selected', 'Offer Released', 'Joined'].includes(String(l.status))).length;
      const rJoined = rLeads.filter((l) => String(l.status) === 'Joined').length;
      return {
        recruiterId: rId,
        fullName: String(r.full_name),
        email: String(r.email),
        teamId: r.team_id ? String(r.team_id) : null,
        teamName: String(r.team_name || 'Unassigned'),
        languages: parseJsonArray(r.languages),
        isActive: Boolean(r.is_active),
        dailyTarget: Number(r.daily_target || 10),
        assignedCount: rLeads.length,
        contactedCount: rLeads.filter((l) => String(l.status) !== 'New Lead').length,
        pendingCalls: rLeads.filter((l) => ['New Lead', 'Not Reachable', 'Follow-up'].includes(String(l.status))).length,
        followUpsDue,
        interviews: rLeads.filter((l) => String(l.status) === 'Interview Scheduled').length,
        conversions: rConv,
        joined: rJoined,
        conversionRate: rLeads.length > 0 ? Number(((rConv / rLeads.length) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.conversions - a.conversions || b.conversionRate - a.conversionRate);

  res.json({
    metrics: {
      totalLeads,
      assignedLeads,
      unassignedLeads,
      pendingCalls,
      interviews,
      conversions,
      joined,
      rejected,
      conversionRate,
    },
    statusBreakdown,
    trendSeries: Array.from(trendMap.values()),
    teamPerformance,
    recruiterPerformance,
  });
});

app.get('/api/reports/export-data', requireAuth, (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  // Data export is admin-only by default; Team Leads need an explicit admin-granted permission.
  // Freelancers are always denied and the attempt is logged as a security event.
  if (u.role === 'recruiter' || (u.role === 'team_lead' && !u.can_export_data)) {
    logSecurityEvent({
      actorId: u.id,
      actorName: u.full_name,
      actorRole: u.role,
      eventType: 'export_denied',
      req,
      detail: { endpoint: '/api/reports/export-data' },
    });
    res.status(403).json({ error: 'You do not have permission to export candidate data. Contact an Administrator.' });
    return;
  }

  const leads = db
    .prepare(`${LEAD_SELECT_SQL} ORDER BY cl.created_at DESC`)
    .all() as Array<Record<string, unknown>>;

  writeAuditLog(req.user!, 'REPORT_EXPORTED_EXCEL', 'report', 'recruitment-export', {
    record_count: leads.length,
  });

  res.json({ leads: leads.map(enrichLeadRow) });
});

// ======================== TEAM ACTIVITY FEED ========================
app.get('/api/team-activity', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  let scope = '';
  const params: string[] = [];

  if (u.role === 'team_lead') {
    const owned = getLeadTeamIdsForLead(u.id);
    if (owned.length === 0) {
      res.json([]);
      return;
    }
    const ph = owned.map(() => '?').join(',');
    scope = `AND (cl.team_id IN (${ph}) OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${ph})))`;
    params.push(...owned, ...owned);
  }

  const history = db
    .prepare(`
      SELECT h.id, h.lead_id, h.old_status, h.new_status, h.remark, h.changed_by_name, h.changed_at,
             cl.full_name AS lead_name, cl.status AS lead_status,
             cl.lead_kind, cl.slot, cl.referred_by
      FROM lead_status_history h
      JOIN candidate_leads cl ON cl.id = h.lead_id
      WHERE 1=1 ${scope}
      ORDER BY h.changed_at DESC LIMIT 150
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const remarks = db
    .prepare(`
      SELECT r.id, r.lead_id, r.author_name, r.call_outcome, r.remark, r.created_at,
             cl.full_name AS lead_name, cl.status AS lead_status,
             cl.lead_kind, cl.slot, cl.referred_by
      FROM lead_remarks r
      JOIN candidate_leads cl ON cl.id = r.lead_id
      WHERE 1=1 ${scope}
      ORDER BY r.created_at DESC LIMIT 150
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const sourceOf = (r: Record<string, unknown>) =>
    ['self_referral', 'cross_team'].includes(String(r.lead_kind || '')) ||
    String(r.slot || '') === 'slot3_referral' ||
    Boolean(r.referred_by)
      ? 'Referral'
      : 'Assigned Lead';

  const items = [
    ...history.map((r) => ({
      id: `h-${String(r.id)}`,
      kind: 'status' as const,
      lead_id: String(r.lead_id),
      lead_name: String(r.lead_name),
      lead_status: String(r.lead_status || ''),
      actor: String(r.changed_by_name || ''),
      source: sourceOf(r),
      title: `${r.old_status ? `${String(r.old_status)} → ` : ''}${String(r.new_status)}`,
      detail: String(r.remark || ''),
      at: String(r.changed_at),
    })),
    ...remarks.map((r) => ({
      id: `r-${String(r.id)}`,
      kind: 'remark' as const,
      lead_id: String(r.lead_id),
      lead_name: String(r.lead_name),
      lead_status: String(r.lead_status || ''),
      actor: String(r.author_name || ''),
      source: sourceOf(r),
      title: String(r.call_outcome || 'Remark'),
      detail: String(r.remark || ''),
      at: String(r.created_at),
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 150);

  res.json(items);
});

// ======================== AUDIT LOGS ========================
app.get('/api/audit-logs', requireAuth, requireRole('admin', 'team_lead'), (req: AuthenticatedRequest, res) => {
  const u = req.user!;
  let rows: Array<Record<string, unknown>> = [];

  if (u.role === 'admin') {
    rows = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all() as Array<Record<string, unknown>>;
  } else {
    const owned = getLeadTeamIdsForLead(u.id);
    const allLogs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 300').all() as Array<Record<string, unknown>>;
    rows = allLogs.filter((l) => {
      if (String(l.actor_id || '') === u.id) return true;
      try {
        const d = JSON.parse(String(l.details || '{}'));
        return d.team_id && owned.includes(String(d.team_id));
      } catch {
        return false;
      }
    });
  }

  res.json(
    rows.map((r) => {
      let details: Record<string, unknown> = {};
      try {
        details = JSON.parse(String(r.details || '{}'));
      } catch {
        details = {};
      }
      return {
        id: String(r.id),
        actor_id: r.actor_id ? String(r.actor_id) : null,
        actor_name: String(r.actor_name),
        actor_role: String(r.actor_role),
        action: String(r.action),
        entity_type: String(r.entity_type),
        entity_id: String(r.entity_id),
        details,
        created_at: String(r.created_at),
      };
    })
  );
});

const PORT = Number(process.env.PORT || 4000);
seedDemoData();
runAutomation();
setInterval(runAutomation, 60 * 60 * 1000).unref();
app.listen(PORT, () => {
  console.log(`[Reqra API] Running on http://localhost:${PORT} (SQLite persistence active)`);
});
