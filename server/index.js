import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import {
    db,
    databaseContextMiddleware,
    getSetting,
    getSettings,
    initializeDatabase,
    normalizePhone,
    withDatabaseContext,
} from './db.js';
import { hashPassword, mapProfileRow, requireAuth, requireRole, signToken, verifyPassword, } from './auth.js';
import { seedDemoData } from './seed.js';
import { isValidLeadTransition, VALID_LEAD_STATUSES } from './leadIntegrity.js';
import { removeUnpaidConversionIncentives } from './earningsLedger.js';
import { candidateMeetsMinimumForPool, educationRank, filterCandidatesForJob } from './leadMatching.js';
import { recruiterMatchesJob } from './recruiterMatching.js';
import { isJobAssignableToLeadTeam, isJobOpeningInLeadScope } from './teamScope.js';
import { calendarDaysBetween, loginStreakWindows, splitAmountIntoHalves } from './incentiveRules.js';
import {
    calculateWithdrawalDeductions,
    createWithdrawalPdf,
    initiateRazorpayPayout,
    ledgerHash,
    paiseToRupees,
    sendWithdrawalEmail,
} from './payoutFinancial.js';
const app = express();
app.disable('x-powered-by');
function technicalSupportContact() {
    const email = String(process.env.TECH_SUPPORT_EMAIL || '').trim();
    return email
        ? `For technical help with the withdrawal, contact ${email}.`
        : 'For technical help with the withdrawal, contact your Admin (TECH_SUPPORT_EMAIL is not configured yet).';
}
// The local Cloudflare tunnel connects over loopback and forwards visitor IPs.
app.set('trust proxy', 'loopback');
app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
}));
const configuredOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
const allowedOrigins = new Set([
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
    'http://127.0.0.1:4173',
    ...configuredOrigins,
]);
app.use(cors({
    origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
            callback(null, true);
            return;
        }
        try {
            const originUrl = new URL(origin);
            if (originUrl.protocol === 'https:' && originUrl.hostname.endsWith('.trycloudflare.com')) {
                callback(null, true);
                return;
            }
        } catch {}
        callback(null, false);
    },
    credentials: true,
}));
app.post('/api/webhooks/razorpayx', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    const signature = String(req.headers['x-razorpay-signature'] || '');
    const secret = process.env.RAZORPAYX_WEBHOOK_SECRET || '';
    if (!secret) {
        res.status(503).json({ error: 'RazorpayX webhook secret is not configured' });
        return;
    }
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    if (!signature || signature.length !== expected.length ||
        !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
        res.status(401).json({ error: 'Invalid RazorpayX webhook signature' });
        return;
    }
    let payload;
    try {
        payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
        res.status(400).json({ error: 'Invalid webhook payload' });
        return;
    }
    const eventType = String(payload.event || '');
    const payoutEntity = payload.payload?.payout?.entity || {};
    const payoutId = String(payoutEntity.id || '');
    const eventId = String(payload.event_id || payload.id || `${eventType}:${payoutId}:${payoutEntity.updated_at || ''}`);
    const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
    let webhookPaidRequest = null;
    await db.exec('BEGIN');
    try {
        await db.prepare(`
            INSERT IGNORE INTO payout_webhook_events
            (id, event_id, payout_id, event_type, payload_hash)
            VALUES (?, ?, ?, ?, ?)
        `).run(crypto.randomUUID(), eventId, payoutId, eventType, payloadHash);
        const existingEvent = await db.prepare('SELECT processed FROM payout_webhook_events WHERE event_id = ? FOR UPDATE').get(eventId);
        if (existingEvent?.processed) {
            await db.exec('COMMIT');
            res.json({ ok: true, duplicate: true });
            return;
        }
        const payout = payoutId
            ? await db.prepare('SELECT * FROM payout_requests WHERE payout_id = ? FOR UPDATE').get(payoutId)
            : null;
        if (payout) {
            const status = eventType.includes('reversed') ? 'reversed'
                : eventType.includes('failed') ? 'failed'
                    : eventType.includes('processed') || eventType.includes('paid') ? 'paid'
                        : null;
            if (status) {
                const utr = payoutEntity.utr ? String(payoutEntity.utr) : payout.utr;
                await db.prepare(`
                    UPDATE payout_requests
                    SET status = ?, utr = COALESCE(?, utr),
                        paid_at = CASE WHEN ? = 'paid' THEN COALESCE(?, CURRENT_TIMESTAMP(3)) ELSE paid_at END,
                        failure_reason = CASE WHEN ? IN ('failed', 'reversed') THEN COALESCE(?, failure_reason) ELSE failure_reason END,
                        updated_at = CURRENT_TIMESTAMP(3)
                    WHERE id = ?
                `).run(status, utr, status, payoutEntity.processed_at ? new Date(payoutEntity.processed_at * 1000).toISOString() : null, status, payoutEntity.failure_reason ? String(payoutEntity.failure_reason) : null, payout.id);
                if (status === 'paid') {
                    webhookPaidRequest = {
                        ...payout,
                        payout_id: payoutId,
                        utr: utr || payout.utr,
                        paid_at: payoutEntity.processed_at
                            ? new Date(payoutEntity.processed_at * 1000).toISOString()
                            : new Date().toISOString(),
                    };
                    await db.prepare(`
                        UPDATE payout_request_items i
                        JOIN payout_requests r ON r.id = i.payout_request_id
                        JOIN recruiter_earnings e ON i.source_type = 'conversion' AND e.id = i.source_id
                        SET e.status = 'paid', e.paid_at = CURRENT_TIMESTAMP(3)
                        WHERE r.id = ? AND i.source_type = 'conversion'
                    `).run(payout.id);
                }
            }
        }
        await db.prepare('UPDATE payout_webhook_events SET processed = 1 WHERE event_id = ?').run(eventId);
        await db.exec('COMMIT');
        if (webhookPaidRequest) {
            const recruiter = await db.prepare('SELECT id, full_name, email FROM profiles WHERE id = ?').get(webhookPaidRequest.recruiter_id);
            const candidateRows = await db.prepare(`
                SELECT DISTINCT cl.id, cl.full_name
                FROM payout_request_items i
                JOIN recruiter_earnings e ON i.source_type = 'conversion' AND e.id = i.source_id
                JOIN candidate_leads cl ON cl.id = e.lead_id
                WHERE i.payout_request_id = ?
            `).all(webhookPaidRequest.id);
            const receiptPath = await createWithdrawalPdf({
                request: {
                    id: webhookPaidRequest.id,
                    invoice_number: `NT-RC-${webhookPaidRequest.id}`,
                    platform_fee_percent: webhookPaidRequest.platform_fee_percent || 0.02,
                    payout_id: webhookPaidRequest.payout_id,
                    utr: webhookPaidRequest.utr,
                    paid_at: webhookPaidRequest.paid_at,
                    requester_name: webhookPaidRequest.requester_name,
                    requester_pan_name: webhookPaidRequest.requester_pan_name,
                    requester_pan_number: webhookPaidRequest.requester_pan_number,
                    requester_bank_name: webhookPaidRequest.requester_bank_name,
                    requester_bank_account_name: webhookPaidRequest.requester_bank_account_name,
                    requester_bank_account_number: webhookPaidRequest.requester_bank_account_number,
                    requester_bank_ifsc: webhookPaidRequest.requester_bank_ifsc,
                    requester_bank_branch: webhookPaidRequest.requester_bank_branch,
                    requester_upi_id: webhookPaidRequest.requester_upi_id,
                },
                recruiter: recruiter ? { id: recruiter.id, full_name: recruiter.full_name, email: recruiter.email } : { id: webhookPaidRequest.recruiter_id },
                breakdown: {
                    grossAmountPaise: Number(webhookPaidRequest.gross_amount_paise || 0),
                    tdsAmountPaise: Number(webhookPaidRequest.tds_amount_paise || 0),
                    platformFeePaise: Number(webhookPaidRequest.platform_fee_paise || 0),
                    netAmountPaise: Number(webhookPaidRequest.net_amount_paise || 0),
                },
                status: 'Paid',
                receipt: true,
                candidates: candidateRows.map((row) => ({ id: String(row.id), full_name: String(row.full_name) })),
            });
            const financeRecipients = String(process.env.FINANCE_EMAILS || '')
                .split(',').map((email) => email.trim()).filter(Boolean);
            const paidRecipients = [...new Set([recruiter?.email || '', ...financeRecipients].filter(Boolean))];
            if (paidRecipients.length) {
                await sendWithdrawalEmail({
                    to: paidRecipients.join(','),
                    subject: `Payment Receipt – ${recruiter.full_name} – ₹${paiseToRupees(Number(webhookPaidRequest.net_amount_paise || 0)).toFixed(2)}`,
                    text: [
                        `Payment completed: Your RazorpayX payout for withdrawal ${webhookPaidRequest.id} is paid.`,
                        `Payment ID: ${payoutId}`,
                        `Net paid: ₹${paiseToRupees(Number(webhookPaidRequest.net_amount_paise || 0)).toFixed(2)}`,
                        `UTR: ${webhookPaidRequest.utr || 'Not provided by Razorpay yet'}`,
                        'The final payment receipt is attached.',
                        technicalSupportContact(),
                    ].join('\n'),
                    attachments: [{ filename: `NT-Payment-Receipt-${webhookPaidRequest.id}.pdf`, path: receiptPath }],
                });
            }
        }
        res.json({ ok: true });
    } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
    }
});
app.use(express.json({ limit: '20mb' }));
app.use(databaseContextMiddleware);
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Try again later.' },
});
const UPLOADS_DIR = fileURLToPath(new URL('./uploads/', import.meta.url));
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const RESUME_MAX_BYTES = 10 * 1024 * 1024;
const VALID_STATUSES = new Set(VALID_LEAD_STATUSES);
const VALID_SLOTS = new Set(['unclassified', 'slot1_yes', 'slot2_reason', 'slot3_referral']);
async function writeAuditLog(actor, action, entityType, entityId, details = {}) {
    await db.prepare(`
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
function clientIp(req) {
    return String(req.ip || req.socket?.remoteAddress || '');
}
function clientUserAgent(req) {
    return String(req.headers['user-agent'] || '').slice(0, 300);
}
async function logSecurityEvent(opts) {
    try {
        await db.prepare(`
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
    }
    catch {
        // Never let security logging break the request path
    }
}
async function countSecurityEvents(actorKey, eventTypes, windowMinutes) {
    const placeholders = eventTypes.map(() => '?').join(',');
    const since = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString();
    const row = await db
        .prepare(`SELECT COUNT(*) as cnt FROM security_events WHERE actor_id = ? AND event_type IN (${placeholders}) AND created_at >= ?`)
        .get(actorKey, ...eventTypes, since);
    return Number(row?.cnt || 0);
}
function maskLeadContact(lead) {
    return {
        ...lead,
        phone: MASKED_CONTACT,
        normalized_phone: '',
        email: lead.email ? MASKED_CONTACT : '',
        contact_masked: true,
    };
}
async function getLeadTeamIdsForLead(userId) {
    const rows = await db.prepare(`
      SELECT id FROM teams WHERE lead_id = ?
      UNION
      SELECT team_id AS id FROM team_lead_assignments WHERE lead_id = ?
    `).all(userId, userId);
    return rows.map((r) => r.id);
}
async function getActiveLeadTeamScopes(userId) {
    const rows = await db
        .prepare(`
          SELECT DISTINCT t.id, t.name, t.client_id, t.job_opening_id, t.is_active
          FROM teams t
          LEFT JOIN team_lead_assignments tla ON tla.team_id = t.id
          WHERE (t.lead_id = ? OR tla.lead_id = ?) AND t.is_active = 1
        `)
        .all(userId, userId);
    return rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        client_id: row.client_id ? String(row.client_id) : null,
        job_opening_id: row.job_opening_id ? String(row.job_opening_id) : null,
        is_active: Boolean(row.is_active),
    }));
}
async function assignTeamLeadToTeam(leadId, teamId) {
    await db.prepare(
        'INSERT IGNORE INTO team_lead_assignments (team_id, lead_id) VALUES (?, ?)'
    ).run(teamId, leadId);
    await db.prepare('UPDATE teams SET lead_id = COALESCE(lead_id, ?) WHERE id = ?').run(leadId, teamId);
    await db.prepare('UPDATE profiles SET team_id = COALESCE(team_id, ?) WHERE id = ?').run(teamId, leadId);
}
async function reconcileLeadDefaultTeam(leadId, removedTeamId) {
    await db.prepare(`
      UPDATE profiles p
      SET team_id = (
        SELECT tla.team_id FROM team_lead_assignments tla
        WHERE tla.lead_id = p.id
        ORDER BY tla.created_at, tla.team_id
        LIMIT 1
      )
      WHERE p.id = ? AND p.team_id = ?
    `).run(leadId, removedTeamId);
}
async function replaceTeamLeadAssignments(leadId, teamIds) {
    const previousTeamIds = await getLeadTeamIdsForLead(leadId);
    await db.prepare('DELETE FROM team_lead_assignments WHERE lead_id = ?').run(leadId);
    for (const teamId of teamIds) {
        await db.prepare(
            'INSERT INTO team_lead_assignments (team_id, lead_id) VALUES (?, ?)'
        ).run(teamId, leadId);
        await db.prepare('UPDATE teams SET lead_id = COALESCE(lead_id, ?) WHERE id = ?').run(leadId, teamId);
    }
    for (const teamId of previousTeamIds) {
        if (teamIds.includes(String(teamId))) continue;
        await db.prepare(`
          UPDATE teams t
          SET lead_id = (
            SELECT tla.lead_id FROM team_lead_assignments tla
            WHERE tla.team_id = t.id
            ORDER BY tla.created_at, tla.lead_id
            LIMIT 1
          )
          WHERE t.id = ? AND t.lead_id = ?
        `).run(teamId, leadId);
        await reconcileLeadDefaultTeam(leadId, teamId);
    }
}
async function replaceTeamAssignmentsForTeam(teamId, leadIds) {
    const previousLeadIds = (await db.prepare(
        'SELECT lead_id FROM team_lead_assignments WHERE team_id = ?'
    ).all(teamId)).map((row) => String(row.lead_id));
    await db.prepare('DELETE FROM team_lead_assignments WHERE team_id = ?').run(teamId);
    for (const leadId of leadIds) {
        await db.prepare(
            'INSERT INTO team_lead_assignments (team_id, lead_id) VALUES (?, ?)'
        ).run(teamId, leadId);
        await db.prepare('UPDATE profiles SET team_id = COALESCE(team_id, ?) WHERE id = ?').run(teamId, leadId);
    }
    await db.prepare('UPDATE teams SET lead_id = ? WHERE id = ?').run(leadIds[0] || null, teamId);
    const currentLeadIds = new Set(leadIds);
    for (const leadId of previousLeadIds) {
        if (!currentLeadIds.has(leadId)) {
            await reconcileLeadDefaultTeam(leadId, teamId);
        }
    }
}
function parseJsonArray(val) {
    try {
        const parsed = JSON.parse(String(val || '[]'));
        return Array.isArray(parsed) ? parsed.map(String) : [];
    }
    catch {
        return [];
    }
}
function daysBetween(startIso) {
    if (!startIso)
        return 0;
    const start = new Date(startIso).getTime();
    if (Number.isNaN(start))
        return 0;
    return Math.max(0, Math.floor((Date.now() - start) / (1000 * 60 * 60 * 24)));
}
function workingDaysBetween(startIso, endIso = new Date().toISOString()) {
    if (!startIso)
        return 0;
    const start = new Date(startIso);
    const end = new Date(endIso);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start)
        return 0;
    let count = 0;
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
    const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
    while (cursor < last) {
        cursor.setUTCDate(cursor.getUTCDate() + 1);
        const day = cursor.getUTCDay();
        if (day !== 0 && day !== 6)
            count++;
    }
    return count;
}
async function numericSetting(key, fallback) {
    const value = Number(await getSetting(key, String(fallback)));
    return Number.isFinite(value) && value > 0 ? value : fallback;
}
async function batchSize() {
    return Math.max(1, await numericSetting('batch_size', 5));
}
async function dailyLeadLimit() {
    return Math.max(1, await numericSetting('daily_lead_limit', 10));
}
async function retentionDays() {
    return Math.max(1, Math.round(await numericSetting('retention_days', 60)));
}
async function incentivesEnabled() {
    return (await getSetting('incentives_enabled', '1')) !== '0';
}
const CONVERSION_INSTALLMENTS = [
    { number: 1, vestingDays: 30 },
    { number: 2, vestingDays: 60 },
];
async function insertConversionInstallments(lead, entries, joinedCompanyAt, notificationTitle) {
    const insertEarning = db.prepare(`
        INSERT INTO recruiter_earnings (
          id, recruiter_id, lead_id, client_id, job_opening_id, incentive_type, amount,
          candidate_joined_at, vesting_days_required, recruiter_notice_completed,
          candidate_tenure_completed, status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'pending', ?)
    `);
    let created = 0;
    for (const entry of entries) {
        if (!entry.recruiterId)
            continue;
        const amount = Math.max(0, Math.round(Number(entry.amount)));
        const amounts = splitAmountIntoHalves(amount);
        for (const installment of CONVERSION_INSTALLMENTS) {
            const installmentAmount = amounts[installment.number - 1];
            if (installmentAmount === 0)
                continue;
            const note = `${entry.note} — installment ${installment.number}/2; eligible ${installment.vestingDays} days after the candidate joins`;
            await insertEarning.run(
                crypto.randomUUID(),
                entry.recruiterId,
                String(lead.id),
                lead.client_id ? String(lead.client_id) : null,
                lead.job_opening_id ? String(lead.job_opening_id) : null,
                entry.incentiveType,
                installmentAmount,
                joinedCompanyAt,
                installment.vestingDays,
                0,
                note
            );
            await notifyUser(
                entry.recruiterId,
                notificationTitle,
                `₹${installmentAmount} recorded for ${String(lead.full_name)} (${installment.number}/2). Eligible ${installment.vestingDays} days after the candidate joins.`,
                String(lead.id)
            );
            created++;
        }
    }
    return created;
}
// Creates referral incentive ledger entries for a lead that already converted before approval.
// Mirrors the conversion-time logic in PATCH /api/leads/:id/status.
async function createReferralConversionEarnings(lead) {
    const leadId = String(lead.id);
    const existing = (await db.prepare('SELECT COUNT(*) as cnt FROM recruiter_earnings WHERE lead_id = ?').get(leadId)).cnt;
    if (existing > 0)
        return 0;
    const referredById = lead.referred_by ? String(lead.referred_by) : null;
    const converterId = lead.assigned_to ? String(lead.assigned_to) : referredById;
    if (!converterId)
        return 0;
    const joinedCompanyAt = lead.joined_company_at ? String(lead.joined_company_at) : new Date().toISOString();
    const referrerProfile = referredById
        ? await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(referredById)
        : undefined;
    const converterProfile = await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(converterId);
    const isCrossTeamReferral = Boolean(referredById &&
        referredById !== converterId &&
        referrerProfile?.team_id &&
        converterProfile?.team_id &&
        String(referrerProfile.team_id) !== String(converterProfile.team_id));
    const entries = [];
    if (isCrossTeamReferral) {
        const total = Math.max(1, Math.round(await numericSetting('cross_team_referral_total', 1000)));
        const originPct = Math.min(90, Math.max(0, Math.round(await numericSetting('cross_team_origin_percent', 30))));
        const originAmount = Math.round((total * originPct) / 100);
        entries.push({ recruiterId: referredById, incentiveType: 'cross_team_origin', amount: originAmount, note: `Cross-team referral origin share (${originPct}%)` }, { recruiterId: converterId, incentiveType: 'cross_team_converting', amount: total - originAmount, note: `Cross-team referral converting share (${100 - originPct}%)` });
    }
    else {
        entries.push({
            recruiterId: converterId,
            incentiveType: 'self_referral',
            amount: Math.round(await numericSetting('self_referral_incentive', 1000)),
            note: 'Self-referral conversion',
        });
    }
    const created = await insertConversionInstallments(lead, entries, joinedCompanyAt, 'Referral Incentive Pending');
    if (String(lead.status || '') === 'Joined' && converterId) {
        await awardQualifiedLoginStreaks(String(converterId));
    }
    return created;
}
// Creates conversion incentive ledger entries when a lead reaches Selected/Joined
// outside the status PATCH flow (e.g. client feedback import). Mirrors PATCH /api/leads/:id/status.
async function createConversionEarnings(lead, actorId) {
    const status = String(lead.status || '');
    if (status !== 'Selected' && status !== 'Joined')
        return 0;
    const leadId = String(lead.id);
    const streakRecruiterId = lead.assigned_to || lead.referred_by;
    if (status === 'Joined' && streakRecruiterId) {
        await awardQualifiedLoginStreaks(String(streakRecruiterId));
    }
    if (!await incentivesEnabled())
        return 0;
    if (status === 'Joined' && lead.joined_company_at) {
        await db.prepare(`
            UPDATE recruiter_earnings
            SET candidate_joined_at = ?, candidate_tenure_completed = 0, status = 'pending', updated_at = CURRENT_TIMESTAMP(3)
            WHERE lead_id = ? AND status IN ('pending', 'eligible')
        `).run(String(lead.joined_company_at), leadId);
    }
    const existing = (await db.prepare('SELECT COUNT(*) as cnt FROM recruiter_earnings WHERE lead_id = ?').get(leadId)).cnt;
    if (existing > 0)
        return 0;
    const converterId = lead.assigned_to ? String(lead.assigned_to) : actorId;
    const referredById = lead.referred_by ? String(lead.referred_by) : null;
    const joinedCompanyAt = lead.joined_company_at ? String(lead.joined_company_at) : new Date().toISOString();
    const referrerProfile = referredById
        ? await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(referredById)
        : undefined;
    const converterProfile = await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(converterId);
    const isCrossTeamReferral = Boolean(referredById &&
        referredById !== converterId &&
        referrerProfile?.team_id &&
        converterProfile?.team_id &&
        String(referrerProfile.team_id) !== String(converterProfile.team_id));
    const isReferralLead = Boolean(referredById) ||
        String(lead.slot || '') === 'slot3_referral' ||
        String(lead.lead_kind || '') === 'self_referral';
    const referralApproved = String(lead.referral_status || 'pending') === 'approved';
    const entries = [];
    if (isReferralLead && !referralApproved) {
        // Referral incentive is only created after TL/Admin approves the referral
    }
    else if (isCrossTeamReferral) {
        const total = Math.max(1, Math.round(await numericSetting('cross_team_referral_total', 1000)));
        const originPct = Math.min(90, Math.max(0, Math.round(await numericSetting('cross_team_origin_percent', 30))));
        const originAmount = Math.round((total * originPct) / 100);
        entries.push({ recruiterId: referredById, incentiveType: 'cross_team_origin', amount: originAmount, note: `Cross-team referral origin share (${originPct}%)` }, { recruiterId: converterId, incentiveType: 'cross_team_converting', amount: total - originAmount, note: `Cross-team referral converting share (${100 - originPct}%)` });
    }
    else if (isReferralLead) {
        entries.push({
            recruiterId: converterId,
            incentiveType: 'self_referral',
            amount: Math.round(await numericSetting('self_referral_incentive', 1000)),
            note: 'Self-referral conversion',
        });
    }
    else if (String(lead.lead_kind || '') === 'shared_pool') {
        entries.push({
            recruiterId: converterId,
            incentiveType: 'shared_pool',
            amount: Math.round(await numericSetting('shared_pool_incentive', 500)),
            note: 'Shared pool conversion',
        });
    }
    else {
        entries.push({
            recruiterId: converterId,
            incentiveType: 'regular',
            amount: Math.round(await numericSetting('regular_incentive', 700)),
            note: 'Regular team lead conversion',
        });
    }
    const created = await insertConversionInstallments(lead, entries, joinedCompanyAt, 'Incentive Pending');
    if (status === 'Joined' && lead.assigned_to) {
        await awardQualifiedLoginStreaks(String(lead.assigned_to));
    }
    return created;
}
async function loginBonusAmount() {
    return Math.max(0, Math.round(await numericSetting('login_bonus_amount', 500)));
}
async function loginBonusDays() {
    return Math.max(1, Math.round(await numericSetting('login_bonus_days', 8)));
}
function dateStringDaysAgo(days) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
}
function addDaysToDateString(value, days) {
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}
async function awardQualifiedLoginStreaks(recruiterId) {
    const maxDays = await loginBonusDays();
    const dailyAmount = await loginBonusAmount();
    if (dailyAmount <= 0)
        return;
    const loginDays = await db.prepare(`
        SELECT login_date
        FROM recruiter_login_streak_days
        WHERE recruiter_id = ?
        ORDER BY login_date
    `).all(recruiterId);
    const streakWindows = loginStreakWindows(loginDays.map((row) => row.login_date), maxDays);
    for (const { startDate: streakStartDate, endDate: streakEndDate } of streakWindows) {
        const existing = await db.prepare(`
            SELECT COUNT(*) AS count
            FROM login_bonus_rewards
            WHERE recruiter_id = ? AND streak_start_date = ?
        `).get(recruiterId, streakStartDate);
        if (Number(existing.count) > 0)
            continue;
        const conversions = await db.prepare(`
            SELECT COUNT(DISTINCT id) AS count
            FROM candidate_leads
            WHERE (assigned_to = ? OR (assigned_to IS NULL AND referred_by = ?))
              AND status = 'Joined'
              AND DATE(joined_company_at) BETWEEN ? AND ?
        `).get(recruiterId, recruiterId, streakStartDate, streakEndDate);
        if (Number(conversions.count) < maxDays)
            continue;
        const totalAmount = Math.round(dailyAmount * maxDays);
        const installmentAmounts = splitAmountIntoHalves(totalAmount);
        const qualifiedAt = new Date().toISOString();
        for (const [index, amount] of installmentAmounts.entries()) {
            const installmentNumber = index + 1;
            const vestingDays = installmentNumber * 30;
            const inserted = await db.prepare(`
                INSERT IGNORE INTO login_bonus_rewards (
                    id, recruiter_id, streak_start_date, streak_end_date, installment_number,
                    amount, qualified_at, vesting_days_required, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                crypto.randomUUID(),
                recruiterId,
                streakStartDate,
                streakEndDate,
                installmentNumber,
                amount,
                qualifiedAt,
                vestingDays,
                `${maxDays}-day login streak and ${maxDays} Joined candidates; installment ${installmentNumber}/2`
            );
            if (inserted.changes > 0) {
                await notifyUser(
                    recruiterId,
                    'Login Conversion Reward',
                    `₹${amount} login/conversion reward installment ${installmentNumber}/2 recorded. Eligible after ${vestingDays} days.`,
                    null
                );
            }
        }
    }
}
async function loginBonusStatus(recruiterId) {
    const maxDays = await loginBonusDays();
    const amount = await loginBonusAmount();
    const today = dateStringDaysAgo(0);
    const [loginDays, credits, rewards] = await Promise.all([
        db.prepare('SELECT login_date, streak_day FROM recruiter_login_streak_days WHERE recruiter_id = ? ORDER BY login_date DESC').all(recruiterId),
        db.prepare('SELECT amount, status, created_at FROM login_bonus_credits WHERE recruiter_id = ?').all(recruiterId),
        db.prepare('SELECT amount, status, qualified_at, vesting_days_required, streak_start_date FROM login_bonus_rewards WHERE recruiter_id = ?').all(recruiterId),
    ]);
    const todayRow = loginDays.find((c) => String(c.login_date).slice(0, 10) === today);
    const last = loginDays[0];
    const yesterday = dateStringDaysAgo(1);
    let currentDay = 1;
    let streakStartDate = today;
    if (todayRow) {
        currentDay = Number(todayRow.streak_day);
        streakStartDate = addDaysToDateString(today, -(currentDay - 1));
    }
    else if (last && String(last.login_date).slice(0, 10) === yesterday) {
        currentDay = Number(last.streak_day) + 1;
        streakStartDate = addDaysToDateString(yesterday, -(Number(last.streak_day) - 1));
    }
    const streakComplete = Boolean(
        last &&
        [today, yesterday].includes(String(last.login_date).slice(0, 10)) &&
        Number(last.streak_day) >= maxDays
    );
    const lastLoginDate = last ? String(last.login_date).slice(0, 10) : '';
    const streakEndDate = [today, yesterday].includes(lastLoginDate)
        ? lastLoginDate
        : addDaysToDateString(streakStartDate, maxDays - 1);
    const conversionCount = todayRow || (last && String(last.login_date).slice(0, 10) === yesterday)
        ? Number((await db.prepare(`
            SELECT COUNT(DISTINCT id) AS count
            FROM candidate_leads
            WHERE (assigned_to = ? OR (assigned_to IS NULL AND referred_by = ?))
              AND status = 'Joined'
              AND DATE(joined_company_at) BETWEEN ? AND ?
        `).get(recruiterId, recruiterId, streakStartDate, streakEndDate)).count)
        : 0;
    const rewardQualified = rewards.some((reward) => String(reward.streak_start_date).slice(0, 10) === streakStartDate);
    const legacyEarned = credits.reduce((sum, credit) => sum + Number(credit.amount || 0), 0);
    const rewardEarned = rewards.reduce((sum, reward) => sum + Number(reward.amount || 0), 0);
    const retention = await retentionDays();
    const legacyTotals = { pending: 0, eligible: 0, approved: 0, paid: 0 };
    for (const credit of credits) {
        const retained = daysBetween(String(credit.created_at)) >= retention;
        const storedStatus = String(credit.status);
        const status = storedStatus === 'paid'
            ? 'paid'
            : retained
                ? storedStatus === 'approved' ? 'approved' : 'eligible'
                : 'pending';
        legacyTotals[status] += Number(credit.amount || 0);
    }
    const rewardTotals = { pending: 0, eligible: 0, approved: 0, paid: 0 };
    for (const reward of rewards) {
        const vested = calendarDaysBetween(String(reward.qualified_at)) >= Number(reward.vesting_days_required);
        const storedStatus = String(reward.status);
        const status = storedStatus === 'paid'
            ? 'paid'
            : vested
                ? storedStatus === 'approved' ? 'approved' : 'eligible'
                : 'pending';
        rewardTotals[status] += Number(reward.amount || 0);
    }
    return {
        enabled: amount > 0,
        amount,
        maxDays,
        todayCredited: Boolean(todayRow),
        currentDay: Math.min(currentDay, maxDays),
        streakComplete,
        conversionCount,
        conversionTarget: maxDays,
        rewardQualified,
        rewardAmount: Math.round(amount * maxDays),
        earnedCount: credits.length + rewards.length,
        totalEarned: legacyEarned + rewardEarned,
        pending: legacyTotals.pending + rewardTotals.pending,
        eligible: legacyTotals.eligible + rewardTotals.eligible,
        approved: legacyTotals.approved + rewardTotals.approved,
        paid: legacyTotals.paid + rewardTotals.paid,
        retentionDays: retention,
    };
}
async function creditDailyLoginBonus(user) {
    if (user.role !== 'recruiter' || await loginBonusAmount() <= 0)
        return null;
    const today = dateStringDaysAgo(0);
    const existing = await db
        .prepare('SELECT id FROM recruiter_login_streak_days WHERE recruiter_id = ? AND login_date = ?')
        .get(user.id, today);
    if (existing)
        return await loginBonusStatus(user.id);
    const last = await db
        .prepare('SELECT login_date, streak_day FROM recruiter_login_streak_days WHERE recruiter_id = ? ORDER BY login_date DESC LIMIT 1')
        .get(user.id);
    const yesterday = dateStringDaysAgo(1);
    let day = 1;
    if (last && last.login_date === yesterday)
        day = Number(last.streak_day) + 1;
    const id = crypto.randomUUID();
    await db.prepare(`
        INSERT INTO recruiter_login_streak_days (id, recruiter_id, login_date, streak_day)
        VALUES (?, ?, ?, ?)
    `).run(id, user.id, today, day);
    await writeAuditLog(
        user,
        'LOGIN_STREAK_DAY_RECORDED',
        'login_streak_day',
        id,
        { streak_day: day }
    );
    await awardQualifiedLoginStreaks(user.id);
    await notifyUser(
        user.id,
        'Login Streak Progress',
        `Day ${Math.min(day, await loginBonusDays())} login recorded. Complete a ${await loginBonusDays()}-day streak and join ${await loginBonusDays()} candidates during that same streak to qualify for ₹${(await loginBonusAmount() * await loginBonusDays()).toLocaleString('en-IN')}.`,
        null
    );
    return await loginBonusStatus(user.id);
}
function isLeadProcessed(row) {
    const classification = String(row.classification || 'unclassified');
    const status = String(row.status || 'New Lead');
    if (['interested', 'pending', 'rejected'].includes(classification))
        return true;
    return !['New Lead', 'Contacted'].includes(status);
}
async function recomputeFreelancerBatches(userId) {
    const size = await batchSize();
    const rows = await db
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
        .all(userId, userId);
    const update = db.prepare('UPDATE candidate_leads SET batch_number = ?, batch_unlocked = ?, updated_at = updated_at WHERE id = ?');
    let previousComplete = true;

    for (const [idx, row] of rows.entries()) {
        const batchNo = Math.floor(idx / size) + 1;
        const unlocked = previousComplete ? 1 : 0;
        await update.run(batchNo, unlocked, String(row.id));
        const chunkEnd = Math.min(rows.length, batchNo * size);
        if ((idx + 1) % size === 0 || idx === rows.length - 1) {
            const chunk = rows.slice((batchNo - 1) * size, chunkEnd);
            previousComplete = chunk.every(isLeadProcessed);
        }
    }
}
async function dailyAssignedCount(userId, excludeSharedPool = true) {
    const sql = excludeSharedPool
        ? `SELECT COUNT(*) as cnt FROM candidate_leads WHERE assigned_to = ? AND DATE(assigned_at) = CURRENT_DATE
       AND COALESCE(lead_kind, 'team') != 'shared_pool'
       AND COALESCE(lead_kind, '') != 'self_referral'
       AND COALESCE(slot, '') != 'slot3_referral'
       AND (referred_by IS NULL OR referred_by != ?)`
        : "SELECT COUNT(*) as cnt FROM candidate_leads WHERE assigned_to = ? AND DATE(assigned_at) = CURRENT_DATE";
    const params = excludeSharedPool ? [userId, userId] : [userId];
    return Number((await db.prepare(sql).get(...params))?.cnt || 0);
}
async function approvedExtraToday(userId) {
    const row = await db
        .prepare("SELECT COALESCE(SUM(requested_count), 0) as total FROM lead_requests WHERE freelancer_id = ? AND status = 'approved' AND DATE(decided_at) = CURRENT_DATE")
        .get(userId);
    return Number(row?.total || 0);
}
const BASE_LEAD_SLOTS = 2;
async function approvedLeadRequestCount(userId) {
    const row = await db
        .prepare("SELECT COUNT(*) as cnt FROM lead_requests WHERE freelancer_id = ? AND status IN ('approved', 'fulfilled')")
        .get(userId);
    return Number(row?.cnt || 0);
}
async function leadSlotCapacity(userId) {
    return (BASE_LEAD_SLOTS + await approvedLeadRequestCount(userId)) * await batchSize();
}
async function assignedLeadSlotCount(userId) {
    const row = await db
        .prepare(`SELECT COUNT(*) as cnt FROM candidate_leads WHERE assigned_to = ?
      AND COALESCE(lead_kind, 'team') != 'shared_pool'
      AND COALESCE(lead_kind, '') != 'self_referral'
      AND COALESCE(slot, '') != 'slot3_referral'
      AND (referred_by IS NULL OR referred_by != ?)`)
        .get(userId, userId);
    return Number(row?.cnt || 0);
}
async function pickUnassignedLeadsForFreelancer(userId, limit) {
    const user = await db.prepare('SELECT team_id, languages, region FROM profiles WHERE id = ?').get(userId);
    if (!user?.team_id)
        return [];
    const langs = parseJsonArray(user.languages).map((l) => l.trim().toLowerCase());
    const langPlaceholders = langs.map(() => '?').join(',');
    const langClause = langs.length > 0 ? `AND lower(trim(preferred_language)) IN (${langPlaceholders})` : '';
    const userRegion = String(user.region || '').trim().toLowerCase();
    const regionOrder = userRegion
        ? `ORDER BY CASE WHEN lower(trim(region)) = ? THEN 0 ELSE 1 END, CASE WHEN classification = 'pending' THEN 0 ELSE 1 END, created_at ASC`
        : `ORDER BY CASE WHEN classification = 'pending' THEN 0 ELSE 1 END, created_at ASC`;
    const params = [...langs];
    if (userRegion)
        params.push(userRegion);
    params.push(limit);
    return await db
        .prepare(`
      SELECT * FROM candidate_leads
      WHERE team_id = ? AND assigned_to IS NULL AND COALESCE(is_shared_pool, 0) = 0 AND COALESCE(do_not_contact, 0) = 0
        ${langClause}
      ${regionOrder}
      LIMIT ?
        FOR UPDATE SKIP LOCKED
    `)
        .all(user.team_id, ...params);
}
async function assignLeadsToFreelancer(userId, count, bypassDailyCap = false) {
    await db.exec('BEGIN');
    let assignedCount = 0;
    try {
          const user = await db.prepare('SELECT id, team_id FROM profiles WHERE id = ? AND role = \'recruiter\' AND is_active = 1 FOR UPDATE').get(userId);
          if (!user?.team_id) {
              await db.exec('ROLLBACK');
              return 0;
          }
          const used = await dailyAssignedCount(userId);
          const allowance = await dailyLeadLimit() + await approvedExtraToday(userId);
          const remaining = bypassDailyCap ? count : Math.max(0, Math.min(count, allowance - used));
          if (remaining <= 0) {
              await db.exec('ROLLBACK');
              return 0;
          }
          const leads = await pickUnassignedLeadsForFreelancer(userId, remaining);
          const team = await db.prepare('SELECT client_id, job_opening_id FROM teams WHERE id = ?').get(user.team_id);
          const nowIso = new Date().toISOString();
          const update = db.prepare(`
    UPDATE candidate_leads
    SET assigned_to = ?, assigned_at = ?, batch_number = 0, batch_unlocked = 0,
        client_id = COALESCE(client_id, ?), job_opening_id = COALESCE(job_opening_id, ?), updated_at = ?
    WHERE id = ? AND assigned_to IS NULL
  `);
        for (const lead of leads) {
              const result = await update.run(
                userId,
                nowIso,
                team?.client_id || null,
                team?.job_opening_id || null,
                nowIso,
                String(lead.id)
            );
            assignedCount += Number(result.changes || 0);
        }
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        throw err;
    }
    if (assignedCount > 0) await recomputeFreelancerBatches(userId);
    return assignedCount;
}
async function notifyUser(userId, title, message, leadId = null) {
    await db.prepare('INSERT INTO notifications (id, user_id, type, title, message, lead_id) VALUES (?, ?, ?, ?, ?, ?)').run(crypto.randomUUID(), userId, 'system', title, message, leadId);
}
function formatDurationHuman(totalSeconds) {
    const safe = Math.max(0, Math.round(totalSeconds));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    if (h > 0)
        return `${h}h ${m}m`;
    if (m > 0)
        return `${m}m ${s}s`;
    return `${s}s`;
}
function formatDisplayTime(iso) {
    return new Date(iso).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata',
    });
}
function getIstDateKey(iso) {
    return new Date(iso || Date.now()).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}
async function getSupervisorRecipients(teamId) {
    const recipients = new Set();
    const admins = await db.prepare("SELECT id FROM profiles WHERE role = 'admin' AND is_active = 1").all();
    for (const a of admins)
        recipients.add(String(a.id));
    if (teamId) {
        const teamLeads = await db
            .prepare(`
              SELECT DISTINCT p.id
              FROM team_lead_assignments tla
              JOIN profiles p ON p.id = tla.lead_id
              WHERE tla.team_id = ? AND p.role = 'team_lead' AND p.is_active = 1
            `)
            .all(teamId);
        for (const tl of teamLeads)
            recipients.add(String(tl.id));
        const teamRow = await db.prepare('SELECT lead_id FROM teams WHERE id = ? AND lead_id IS NOT NULL').get(teamId);
        if (teamRow?.lead_id) {
            const leadProfile = await db.prepare('SELECT id FROM profiles WHERE id = ? AND is_active = 1').get(teamRow.lead_id);
            if (leadProfile)
                recipients.add(String(leadProfile.id));
        }
    }
    return Array.from(recipients);
}
async function notifyAdmins(title, message) {
    for (const adminId of await getSupervisorRecipients(null)) {
        await notifyUser(adminId, title, message);
    }
}
async function fulfillPendingRecruiterRequests(excludedRecruiterIds = [], options = {}) {
    await db.exec('BEGIN');
    try {
    let pendingRequests = await db.prepare(`
    SELECT r.id, r.team_id, r.job_opening_id, r.requested_count, r.requested_by,
           t.name AS team_name, t.lead_id, j.title AS job_title, j.job_code,
           j.required_languages, j.is_priority, j.positions_total, j.positions_filled,
           requester.full_name AS requester_name
    FROM recruiter_pool_requests r
    JOIN teams t ON t.id = r.team_id AND t.is_active = 1
    JOIN job_openings j ON j.id = r.job_opening_id AND j.status = 'open'
    JOIN profiles requester ON requester.id = r.requested_by
    WHERE t.lead_id = r.requested_by
       OR EXISTS (
         SELECT 1 FROM team_lead_assignments tla
         WHERE tla.team_id = t.id AND tla.lead_id = r.requested_by
       )
    ORDER BY COALESCE(j.is_priority, 0) DESC, r.created_at ASC, r.id ASC
    FOR UPDATE
  `).all();
    if (options.teamId && options.jobOpeningId) {
        pendingRequests = pendingRequests.filter((request) =>
            String(request.team_id) === String(options.teamId) &&
            String(request.job_opening_id) === String(options.jobOpeningId)
        );
    }
    const assignments = [];
    const nowIso = new Date().toISOString();
    const assignedCount = db.prepare(`
    SELECT COUNT(*) AS count FROM profiles
    WHERE role = 'recruiter' AND is_active = 1 AND team_id = ? AND job_opening_id = ?
  `);
    const updateRecruiter = db.prepare('UPDATE profiles SET team_id = ?, job_opening_id = ?, updated_at = ? WHERE id = ? AND team_id IS NULL');
        for (const request of pendingRequests) {
            if (!Number(request.is_priority || 0)) {
                const [outstandingPriorityJob] = await db
                .prepare(`
                  SELECT j.id
                  FROM job_openings j
                  JOIN teams t ON t.id = ?
                  WHERE j.status = 'open'
                    AND j.is_priority = 1
                    AND j.positions_filled < j.positions_total
                    AND (j.id = t.job_opening_id OR j.client_id = t.client_id)
                  LIMIT 1
                `)
                .all(request.team_id);
                if (outstandingPriorityJob) {
                    continue;
                }
            }
            const currentCount = Number((await assignedCount.get(request.team_id, request.job_opening_id)).count);
            let needed = Math.max(0, Number(request.requested_count) - currentCount);
            if (Number.isInteger(options.maxAssignmentsPerRequest)) {
                needed = Math.min(needed, options.maxAssignmentsPerRequest);
            }
            if (needed === 0)
                continue;
            const requiredLanguages = parseJsonArray(request.required_languages);
            const available = await db
                .prepare("SELECT id, full_name, languages FROM profiles WHERE role = 'recruiter' AND is_active = 1 AND team_id IS NULL ORDER BY created_at ASC FOR UPDATE SKIP LOCKED")
                .all();
            const matching = available.filter((recruiter) => !excludedRecruiterIds.includes(recruiter.id)).filter((recruiter) => recruiterMatchesJob({ languages: parseJsonArray(recruiter.languages) }, { required_languages: requiredLanguages }));
            for (const recruiter of matching) {
                if (needed <= 0)
                    break;
                const result = await updateRecruiter.run(request.team_id, request.job_opening_id, nowIso, recruiter.id);
                if (Number(result.changes) === 0)
                    continue;
                needed--;
                assignments.push({
                    recruiterId: recruiter.id,
                    recruiterName: recruiter.full_name,
                    teamId: request.team_id,
                    teamName: request.team_name,
                    jobOpeningId: request.job_opening_id,
                    jobTitle: request.job_title,
                    jobCode: request.job_code || '',
                });
                const jobLabel = `${request.job_title} (Job ID: ${request.job_code || '—'})`;
                await notifyUser(
                    recruiter.id,
                    'Assigned to Team',
                    `${request.requester_name} assigned you to ${request.team_name} for ${jobLabel}.`,
                    null
                );
                await notifyUser(
                    request.requested_by,
                    'Recruiter Assigned to JD',
                    `${recruiter.full_name} was automatically assigned to ${jobLabel}.`,
                    null
                );
                await notifyAdmins(
                    'Recruiter Automatically Assigned',
                    `${recruiter.full_name} was assigned to ${jobLabel} for ${request.team_name} to fulfill ${request.requester_name}'s recruiter request.`
                );
                await writeAuditLog(
                    { id: request.requested_by, full_name: request.requester_name, role: 'team_lead' },
                    'RECRUITER_POOL_REQUEST_FULFILLED',
                    'profile',
                    recruiter.id,
                    {
                        team_id: request.team_id,
                        job_opening_id: request.job_opening_id,
                        job_code: request.job_code,
                        recruiter_name: recruiter.full_name,
                    }
                );
            }
        }
        await db.exec('COMMIT');
        return assignments;
    }
    catch (error) {
        await db.exec('ROLLBACK');
        throw error;
    }
}
async function decreaseRecruiterPoolTarget(teamId, jobOpeningId) {
    const request = await db.prepare(`
        SELECT requested_count FROM recruiter_pool_requests
        WHERE team_id = ? AND job_opening_id = ? FOR UPDATE
    `).get(teamId, jobOpeningId);
    if (!request)
        return 0;
    const remainingAssigned = Number((await db.prepare(`
        SELECT COUNT(*) AS count FROM profiles
        WHERE role = 'recruiter' AND is_active = 1
          AND team_id = ? AND job_opening_id = ?
    `).get(teamId, jobOpeningId)).count);
    const nextTarget = Math.max(remainingAssigned, Number(request.requested_count) - 1);
    if (nextTarget > 0) {
        await db.prepare(`
            UPDATE recruiter_pool_requests SET requested_count = ?, updated_at = CURRENT_TIMESTAMP(3)
            WHERE team_id = ? AND job_opening_id = ?
        `).run(nextTarget, teamId, jobOpeningId);
    }
    else {
        await db.prepare('DELETE FROM recruiter_pool_requests WHERE team_id = ? AND job_opening_id = ?')
            .run(teamId, jobOpeningId);
    }
    return nextTarget;
}
async function getRecruiterPoolTarget(teamId, jobOpeningId) {
    const request = await db.prepare(`
        SELECT requested_count FROM recruiter_pool_requests
        WHERE team_id = ? AND job_opening_id = ?
    `).get(teamId, jobOpeningId);
    return Number(request?.requested_count || 0);
}
async function openFreelancerWorkSession(user) {
    if (user.role !== 'recruiter')
        return null;
    const nowIso = new Date().toISOString();
    // Close any stale active sessions from a previous tab close / crash using their last_seen_at
    const staleSessions = await db
        .prepare("SELECT id, login_at, last_seen_at FROM freelancer_work_sessions WHERE recruiter_id = ? AND status = 'active'")
        .all(user.id);
    const closeStaleStmt = db.prepare(`
    UPDATE freelancer_work_sessions
    SET status = 'completed', logout_at = ?, duration_seconds = ?, logout_reason = 'auto_closed'
    WHERE id = ?
  `);
    for (const s of staleSessions) {
        const endIso = s.last_seen_at || s.login_at;
        const dur = Math.max(0, Math.round((new Date(endIso).getTime() - new Date(s.login_at).getTime()) / 1000));
        await closeStaleStmt.run(endIso, dur, s.id);
    }
    const sessionId = crypto.randomUUID();
    await db.prepare(`
    INSERT INTO freelancer_work_sessions (id, recruiter_id, team_id, work_date, login_at, last_seen_at, status)
    VALUES (?, ?, ?, ?, ?, ?, 'active')
  `).run(
        sessionId,
        user.id,
        user.team_id || null,
        getIstDateKey(nowIso),
        nowIso,
        nowIso
    );
    const teamLabel = user.team_name ? ` (${user.team_name})` : '';
    const recipients = await getSupervisorRecipients(user.team_id);
    for (const rid of recipients) {
        await notifyUser(
            rid,
            `Freelancer Login: ${user.full_name}`,
            `${user.full_name}${teamLabel} logged in at ${formatDisplayTime(nowIso)}.`
        );
    }
    return sessionId;
}
async function closeFreelancerWorkSession(user, rawReason) {
    if (user.role !== 'recruiter')
        return null;
    const nowIso = new Date().toISOString();
    const reason = rawReason === 'timeout' ? 'timeout' : 'manual';
    const active = await db
        .prepare(`
      SELECT ws.id, ws.login_at, ws.team_id, t.name as team_name
      FROM freelancer_work_sessions ws
      LEFT JOIN teams t ON t.id = ws.team_id
      WHERE ws.recruiter_id = ? AND ws.status = 'active'
      ORDER BY ws.login_at DESC
      LIMIT 1
    `)
        .get(user.id);
    if (!active)
        return null;
    const durationSeconds = Math.max(0, Math.round((new Date(nowIso).getTime() - new Date(active.login_at).getTime()) / 1000));
    await db.prepare(`
    UPDATE freelancer_work_sessions
    SET status = 'completed', logout_at = ?, last_seen_at = ?, duration_seconds = ?, logout_reason = ?
    WHERE id = ?
  `).run(nowIso, nowIso, durationSeconds, reason, active.id);
    const teamLabel = active.team_name ? ` (${active.team_name})` : '';
    const reasonNote = reason === 'timeout' ? ' • inactivity timeout' : '';
    const recipients = await getSupervisorRecipients(active.team_id || user.team_id);
    for (const rid of recipients) {
        await notifyUser(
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
async function runAutomation() {
    const pendingDays = Math.max(1, Math.round(await numericSetting('pending_pool_days', 2)));
    const stalePending = await db
        .prepare(`
      SELECT id, full_name, team_id, client_id, assigned_to, status
      FROM candidate_leads
      WHERE classification = 'pending'
        AND pending_since IS NOT NULL
        AND COALESCE(is_shared_pool, 0) = 0
        AND COALESCE(lead_kind, 'team') != 'shared_pool'
        AND COALESCE(do_not_contact, 0) = 0
        AND status NOT IN ('Joined', 'Selected', 'Offer Released', 'Interview Scheduled')
    `)
        .all();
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
        updated_at = CURRENT_TIMESTAMP(3)
    WHERE id = ?
  `);
    const histStmt = db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, ?, ?, ?, NULL, 'System Automation')
  `);
    for (const lead of stalePending) {
        if (workingDaysBetween(String(lead.pending_since || ''), new Date().toISOString()) < pendingDays)
            continue;
        const pendingNote = `Moved to shared lead pool after ${pendingDays} working days without conversion`;
        await moveStmt.run(pendingNote, String(lead.id));
        if (lead.assigned_to)
            await recomputeFreelancerBatches(String(lead.assigned_to));
        await histStmt.run(
            crypto.randomUUID(),
            String(lead.id),
            String(lead.status || 'New Lead'),
            'Shared Pool',
            pendingNote
        );
    }
    const staleDays = Math.max(1, Math.round(await numericSetting('stale_pool_days', 3)));
    const nowIso = new Date().toISOString();
    const keepStatuses = new Set(['Interview Scheduled', 'Selected', 'Offer Released', 'Joined', 'Rejected', 'Not Interested']);
    const staleCandidates = await db
        .prepare(`
      SELECT id, status, assigned_to, last_contacted_at, next_follow_up_at, interview_at, assigned_at, updated_at
      FROM candidate_leads
      WHERE assigned_to IS NOT NULL
        AND COALESCE(is_shared_pool, 0) = 0
        AND COALESCE(lead_kind, 'team') != 'shared_pool'
        AND COALESCE(do_not_contact, 0) = 0
    `)
        .all();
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
        updated_at = CURRENT_TIMESTAMP(3)
    WHERE id = ?
  `);
    for (const lead of staleCandidates) {
        const status = String(lead.status || '');
        if (keepStatuses.has(status))
            continue;
        const followUpAt = lead.next_follow_up_at ? new Date(String(lead.next_follow_up_at)) : null;
        if (followUpAt && !Number.isNaN(followUpAt.getTime()) && followUpAt.getTime() > Date.now())
            continue;
        const stamps = [lead.last_contacted_at, lead.updated_at, lead.interview_at, lead.assigned_at]
            .map((v) => (v ? new Date(String(v)).getTime() : NaN))
            .filter((t) => Number.isFinite(t));
        if (!stamps.length)
            continue;
        const lastActivityIso = new Date(Math.max(...stamps)).toISOString();
        if (workingDaysBetween(lastActivityIso, nowIso) < staleDays)
            continue;
        const note = `Returned to shared pool: no response or updates for ${staleDays}+ days (last status: ${status || 'New Lead'}, last activity ${lastActivityIso.slice(0, 10)})`;
        await staleMoveStmt.run(note, String(lead.id));
        if (lead.assigned_to)
            await recomputeFreelancerBatches(String(lead.assigned_to));
        await histStmt.run(
            crypto.randomUUID(),
            String(lead.id),
            status || 'New Lead',
            'Shared Pool',
            note
        );
    }
    if (await incentivesEnabled()) {
        await db.prepare(`
      UPDATE recruiter_earnings e
      JOIN candidate_leads cl ON cl.id = e.lead_id
      SET e.candidate_tenure_completed = 1,
          e.status = CASE WHEN e.status = 'pending' THEN 'eligible' ELSE e.status END,
          e.updated_at = CURRENT_TIMESTAMP(3)
      WHERE e.status = 'pending'
        AND cl.status = 'Joined'
        AND cl.joined_company_at IS NOT NULL
        AND DATE_ADD(DATE(cl.joined_company_at), INTERVAL e.vesting_days_required DAY) <= CURRENT_DATE
    `).run();
        await db.prepare(`
      UPDATE login_bonus_credits
      SET status = 'eligible', updated_at = CURRENT_TIMESTAMP(3)
      WHERE status = 'pending'
        AND DATE_ADD(created_at, INTERVAL ? DAY) <= CURRENT_TIMESTAMP(3)
    `).run(String(await retentionDays()));
        await db.prepare(`
            UPDATE login_bonus_rewards
            SET status = 'eligible', updated_at = CURRENT_TIMESTAMP(3)
            WHERE status = 'pending'
              AND DATE_ADD(DATE(qualified_at), INTERVAL vesting_days_required DAY) <= CURRENT_DATE
        `).run();
    }
}
function enrichLeadRow(row) {
    return {
        id: String(row.id),
        external_candidate_id: String(row.external_candidate_id || ''),
        original_recruiter_status: String(row.original_recruiter_status || ''),
        job_code: row.job_code ? String(row.job_code) : undefined,
        ai_call_details: JSON.parse(String(row.ai_call_details || '{}')),
        full_name: String(row.full_name),
        phone: String(row.phone),
        normalized_phone: String(row.normalized_phone),
        email: String(row.email || ''),
        education: String(row.education || ''),
        experience: String(row.experience || ''),
        city: String(row.city || ''),
        area: String(row.region || ''),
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
        is_central_pool: Boolean(row.is_central_pool),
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
         j.job_code as job_code,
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
    res.json({ status: 'ok', database: 'mysql', timestamp: new Date().toISOString() });
});
// ======================== AUTHENTICATION ========================
app.get('/api/auth/setup-status', async (_req, res) => {
    const row = await db.prepare('SELECT COUNT(*) as cnt FROM profiles').get();
    res.json({ needsInitialSetup: Number(row?.cnt || 0) === 0 });
});
app.post('/api/auth/setup-admin', authLimiter, async (req, res) => {
    const fullName = String(req.body?.full_name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const phone = String(req.body?.phone || '').trim();
    if (!fullName || !email || password.length < 8) {
        res.status(400).json({ error: 'Full name, email, and a password of at least 8 characters are required' });
        return;
    }
    let createdUser = null;
    await db.exec('BEGIN');
    try {
        const countRow = await db.prepare('SELECT COUNT(*) as cnt FROM profiles').get();
        if (Number(countRow?.cnt || 0) > 0) {
            await db.exec('ROLLBACK');
            res.status(403).json({ error: 'Initial administrator setup has already been completed' });
            return;
        }
        const id = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const noticeStartDate = nowIso.slice(0, 10);
        await db.prepare(`
      INSERT INTO profiles (id, full_name, email, password_hash, phone, role, team_id, languages, daily_target, weekly_target, monthly_target, notice_period_days, notice_start_date, is_active, last_active_at)
      VALUES (?, ?, ?, ?, ?, 'admin', NULL, '["English"]', 0, 0, 0, 30, ?, 1, ?)
    `).run(id, fullName, email, hashPassword(password), phone, noticeStartDate, nowIso);
        const row = await db.prepare('SELECT * FROM profiles WHERE id = ?').get(id);
        createdUser = mapProfileRow(row);
        await writeAuditLog(createdUser, 'INITIAL_ADMIN_CREATED', 'profile', id, { email });
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    const { token, expiresAt } = signToken(createdUser.id, createdUser.role);
    res.status(201).json({ user: createdUser, token, expiresAt, mode: 'local-mysql' });
});
app.post('/api/auth/login', authLimiter, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required' });
        return;
    }
    const row = await db
        .prepare(`
      SELECT p.*, t.name as team_name
      FROM profiles p
      LEFT JOIN teams t ON t.id = p.team_id
      WHERE lower(p.email) = ?
    `)
        .get(email);
    if (!row || !verifyPassword(password, String(row.password_hash || ''))) {
        await logSecurityEvent({
            actorName: email,
            eventType: 'login_failed',
            req,
            detail: { email, reason: 'invalid_credentials' },
        });
        res.status(401).json({ error: 'Invalid email or password' });
        return;
    }
    if (!row.is_active) {
        await logSecurityEvent({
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
    await db.prepare('UPDATE profiles SET last_active_at = ? WHERE id = ?').run(new Date().toISOString(), String(row.id));
    const user = {
        ...mapProfileRow(row),
        team_name: row.team_name ? String(row.team_name) : undefined,
    };
    const { token, expiresAt } = signToken(user.id, user.role);
    await writeAuditLog(
        user,
        'USER_LOGIN',
        'profile',
        user.id,
        { email: user.email, team_id: user.team_id }
    );
    await logSecurityEvent({
        actorId: user.id,
        actorName: user.full_name || user.email,
        actorRole: user.role,
        eventType: 'login_success',
        req,
        detail: { email: user.email, team_id: user.team_id },
    });
    const loginBonus = await creditDailyLoginBonus(user);
    const workSessionId = await openFreelancerWorkSession(user);
    res.json({ user, token, expiresAt, mode: 'local-mysql', loginBonus, workSessionId });
});
app.get('/api/auth/me', requireAuth, async (req, res) => {
    const u = req.user;
    const team = u.team_id
        ? await db.prepare('SELECT name FROM teams WHERE id = ?').get(u.team_id)
        : undefined;
    res.json({ user: { ...u, team_name: team?.name } });
});
app.post('/api/auth/change-password', requireAuth, async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters long' });
        return;
    }
    const row = await db.prepare('SELECT password_hash FROM profiles WHERE id = ?').get(req.user.id);
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
        res.status(400).json({ error: 'Current password is incorrect' });
        return;
    }
    const newHash = hashPassword(newPassword);
    await db.prepare("UPDATE profiles SET password_hash = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?").run(newHash, req.user.id);
    await writeAuditLog(req.user, 'PASSWORD_CHANGED', 'profile', req.user.id, {});
    res.json({ ok: true });
});
app.post('/api/auth/logout', requireAuth, async (req, res) => {
    const reason = String(req.body?.reason || 'manual').toLowerCase().includes('timeout') ? 'timeout' : 'manual';
    const session = await closeFreelancerWorkSession(req.user, reason);
    await writeAuditLog(req.user, 'USER_LOGOUT', 'profile', req.user.id, {
        reason,
        ...(session ? { work_session_id: session.id, duration_seconds: session.duration_seconds, login_at: session.login_at, logout_at: session.logout_at } : {}),
    });
    res.json({ ok: true, session });
});
// ======================== FREELANCER WORK SESSIONS (ATTENDANCE & HOURS) ========================
app.get('/api/work-sessions', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const period = String(req.query.period || 'today'); // 'today' | '7d' | 'all'
    const teamIdFilter = req.query.teamId ? String(req.query.teamId) : '';
    const recruiterIdFilter = req.query.recruiterId ? String(req.query.recruiterId) : '';
    const where = ["p.role = 'recruiter'"];
    const params = [];
    if (u.role === 'team_lead') {
        const ownedTeams = await getLeadTeamIdsForLead(u.id);
        if (ownedTeams.length === 0) {
            res.json({ sessions: [], summary: [], totals: { totalSessions: 0, activeNow: 0, totalSeconds: 0, uniqueFreelancers: 0 } });
            return;
        }
        if (teamIdFilter && teamIdFilter !== 'all') {
            if (!ownedTeams.includes(teamIdFilter)) {
                res.status(403).json({ error: 'Cannot view sessions for another team' });
                return;
            }
            where.push('COALESCE(ws.team_id, p.team_id) = ?');
            params.push(teamIdFilter);
        }
        else {
            where.push(`COALESCE(ws.team_id, p.team_id) IN (${ownedTeams.map(() => '?').join(',')})`);
            params.push(...ownedTeams);
        }
    }
    else if (teamIdFilter) {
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
    }
    else if (period === '7d') {
        const weekAgo = getIstDateKey(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString());
        where.push('ws.work_date >= ?');
        params.push(weekAgo);
    }
    const rows = await db
        .prepare(`
      SELECT ws.*, p.full_name as recruiter_name, p.email as recruiter_email, t.name as team_name
      FROM freelancer_work_sessions ws
      JOIN profiles p ON p.id = ws.recruiter_id
      LEFT JOIN teams t ON t.id = COALESCE(ws.team_id, p.team_id)
      WHERE ${where.join(' AND ')}
      ORDER BY ws.login_at DESC
      LIMIT 300
    `)
        .all(...params);
    const nowMs = Date.now();
    const sessions = rows.map((r) => {
        const status = String(r.status);
        const loginAt = String(r.login_at);
        const logoutAt = r.logout_at ? String(r.logout_at) : null;
        const durationSeconds = status === 'active'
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
            status: status,
        };
    });
    // Per-freelancer summary across the filtered sessions
    const summaryMap = new Map();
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
        }
        else {
            existing.sessions_count += 1;
            existing.total_seconds += s.duration_seconds;
            existing.is_online = existing.is_online || s.status === 'active';
            if (s.login_at < existing.first_login_at)
                existing.first_login_at = s.login_at;
            if (s.logout_at && (!existing.last_logout_at || s.logout_at > existing.last_logout_at)) {
                existing.last_logout_at = s.logout_at;
            }
            if (s.last_seen_at > existing.last_seen_at)
                existing.last_seen_at = s.last_seen_at;
        }
    }
    const summary = Array.from(summaryMap.values()).sort((a, b) => {
        if (a.is_online !== b.is_online)
            return a.is_online ? -1 : 1;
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
app.get('/api/teams', requireAuth, async (req, res) => {
    const u = req.user;
    let rows = [];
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
        rows = await db.prepare(`${baseSql} ORDER BY t.name`).all();
    }
    else if (u.role === 'team_lead') {
        rows = await db.prepare(`
          ${baseSql}
          WHERE t.lead_id = ?
             OR EXISTS (
               SELECT 1 FROM team_lead_assignments tla
               WHERE tla.team_id = t.id AND tla.lead_id = ?
             )
          ORDER BY t.name
        `).all(u.id, u.id);
    }
    else if (u.team_id) {
        rows = await db.prepare(`${baseSql} WHERE t.id = ?`).all(u.team_id);
    }
    const teamIds = rows.map((row) => String(row.id));
    const leadsByTeam = new Map();
    if (teamIds.length > 0) {
        const placeholders = teamIds.map(() => '?').join(',');
        const assignments = await db.prepare(`
          SELECT tla.team_id, p.id, p.full_name
          FROM team_lead_assignments tla
          JOIN profiles p ON p.id = tla.lead_id
          WHERE tla.team_id IN (${placeholders})
          ORDER BY p.full_name
        `).all(...teamIds);
        for (const assignment of assignments) {
            const assignedLeads = leadsByTeam.get(String(assignment.team_id)) || [];
            assignedLeads.push({ id: String(assignment.id), name: String(assignment.full_name) });
            leadsByTeam.set(String(assignment.team_id), assignedLeads);
        }
    }
    res.json(rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        region: String(r.region),
        description: String(r.description || ''),
        lead_id: r.lead_id ? String(r.lead_id) : null,
        lead_name: r.lead_name ? String(r.lead_name) : undefined,
        lead_phone: r.lead_phone ? String(r.lead_phone) : null,
        lead_email: r.lead_email ? String(r.lead_email) : null,
        lead_ids: (leadsByTeam.get(String(r.id)) || []).map((lead) => lead.id),
        lead_names: (leadsByTeam.get(String(r.id)) || []).map((lead) => lead.name),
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
    })));
});
// List all teams briefly so Team Leads know target client teams for Slot 2 cross-client circulation
app.get('/api/teams/circulation-targets', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const rows = await db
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
        .all();
    const ownTeamIds = req.user?.role === 'team_lead'
        ? new Set((await getLeadTeamIdsForLead(req.user.id)).map(String))
        : new Set();
    res.json(rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        region: String(r.region),
        lead_id: r.lead_id ? String(r.lead_id) : null,
        lead_name: r.lead_name ? String(r.lead_name) : 'Unassigned TL',
        client_id: r.client_id ? String(r.client_id) : null,
        client_name: r.client_name ? String(r.client_name) : 'General Client',
        job_opening_id: r.job_opening_id ? String(r.job_opening_id) : null,
        job_title: r.job_title ? String(r.job_title) : 'General Role',
        is_own: ownTeamIds.has(String(r.id)),
    })));
});
app.get('/api/teams/transfer-targets', requireAuth, requireRole('recruiter'), async (req, res) => {
    const rows = await db
        .prepare(`
      SELECT t.id, t.name, t.region, t.client_id, c.name as client_name, t.job_opening_id, j.title as job_title
      FROM teams t
      LEFT JOIN client_companies c ON c.id = t.client_id
      LEFT JOIN job_openings j ON j.id = t.job_opening_id
      WHERE t.is_active = 1 AND t.id != ?
      ORDER BY c.name, t.name
    `)
        .all(req.user.team_id || '');
    res.json(rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        region: String(r.region),
        client_id: r.client_id ? String(r.client_id) : null,
        client_name: r.client_name ? String(r.client_name) : 'General Client',
        job_opening_id: r.job_opening_id ? String(r.job_opening_id) : null,
        job_title: r.job_title ? String(r.job_title) : 'General Role',
    })));
});
app.post('/api/teams', requireAuth, requireRole('admin'), async (req, res) => {
    const { name, region, description, lead_id, client_id, job_opening_id, daily_recruiter_quota, carryover_days, daily_target, resume_required } = req.body || {};
    const requestedLeadIds = Array.isArray(req.body?.lead_ids)
        ? req.body.lead_ids
        : lead_id ? [lead_id] : [];
    if (req.body?.lead_ids !== undefined && !Array.isArray(req.body.lead_ids)) {
        res.status(400).json({ error: 'Team Leads must be provided as a list' });
        return;
    }
    const leadIds = [...new Set(requestedLeadIds.map((id) => String(id).trim()).filter(Boolean))];
    const teamName = String(name || '').trim();
    if (!teamName) {
        res.status(400).json({ error: 'Team name is required' });
        return;
    }
    if (leadIds.length > 0) {
        const placeholders = leadIds.map(() => '?').join(',');
        const validLeads = await db.prepare(`
          SELECT id FROM profiles
          WHERE role = 'team_lead' AND is_active = 1 AND id IN (${placeholders})
        `).all(...leadIds);
        if (validLeads.length !== leadIds.length) {
            res.status(400).json({ error: 'Select only active Team Lead accounts' });
            return;
        }
    }
    const id = crypto.randomUUID();
    await db.exec('BEGIN');
    try {
        await db.prepare(`
      INSERT INTO teams (id, name, region, description, lead_id, client_id, job_opening_id, daily_recruiter_quota, carryover_days, daily_target, resume_required, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
            id,
            teamName,
            String(region || 'Pan India'),
            String(description || ''),
            leadIds[0] || null,
            client_id || null,
            job_opening_id || null,
            Number(daily_recruiter_quota || 10),
            Number(carryover_days || 2),
            Number(daily_target || 100),
            resume_required ? 1 : 0
        );
        for (const leadId of leadIds) {
            await assignTeamLeadToTeam(leadId, id);
        }
        await writeAuditLog(req.user, 'TEAM_CREATED', 'team', id, {
            name: teamName,
            client_id,
            job_opening_id,
            lead_ids: leadIds,
        });
        await db.exec('COMMIT');
    }
    catch (error) {
        await db.exec('ROLLBACK');
        if (error.code === 'ER_DUP_ENTRY') {
            res.status(409).json({ error: 'A team with this name already exists. Choose a different name.' });
            return;
        }
        throw error;
    }
    res.status(201).json({ id });
});
app.patch('/api/teams/:id', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const teamId = String(req.params.id);
    const u = req.user;
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (!owned.includes(teamId)) {
            res.status(403).json({ error: 'Cannot modify another team' });
            return;
        }
    }
    const existing = await db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
    if (!existing) {
        res.status(404).json({ error: 'Team not found' });
        return;
    }
    const dailyTarget = req.body?.daily_target !== undefined ? Number(req.body.daily_target) : Number(existing.daily_target);
    const dailyRecruiterQuota = req.body?.daily_recruiter_quota !== undefined ? Number(req.body.daily_recruiter_quota) : Number(existing.daily_recruiter_quota || 10);
    const carryoverDays = req.body?.carryover_days !== undefined ? Number(req.body.carryover_days) : Number(existing.carryover_days || 2);
    const name = u.role === 'admin' && req.body?.name ? String(req.body.name) : String(existing.name);
    const region = u.role === 'admin' && req.body?.region ? String(req.body.region) : String(existing.region);
    const description = req.body?.description !== undefined ? String(req.body.description) : String(existing.description);
    const updatesTeamLeads = u.role === 'admin' &&
        (req.body?.lead_ids !== undefined || req.body?.lead_id !== undefined);
    if (u.role === 'admin' && req.body?.lead_ids !== undefined && !Array.isArray(req.body.lead_ids)) {
        res.status(400).json({ error: 'Team Leads must be provided as a list' });
        return;
    }
    const requestedLeadIds = updatesTeamLeads
        ? [...new Set((Array.isArray(req.body?.lead_ids)
            ? req.body.lead_ids
            : req.body?.lead_id ? [req.body.lead_id] : [])
            .map((id) => String(id).trim())
            .filter(Boolean))]
        : null;
    if (updatesTeamLeads && requestedLeadIds.length > 0) {
        const placeholders = requestedLeadIds.map(() => '?').join(',');
        const validLeads = await db.prepare(`
          SELECT id FROM profiles
          WHERE role = 'team_lead' AND is_active = 1 AND id IN (${placeholders})
        `).all(...requestedLeadIds);
        if (validLeads.length !== requestedLeadIds.length) {
            res.status(400).json({ error: 'Select only active Team Lead accounts' });
            return;
        }
    }
    const leadId = updatesTeamLeads ? requestedLeadIds[0] || null : existing.lead_id;
    const clientId = u.role === 'admin' && req.body?.client_id !== undefined ? req.body.client_id : existing.client_id;
    const jobOpeningId = u.role === 'admin' && req.body?.job_opening_id !== undefined ? req.body.job_opening_id : existing.job_opening_id;
    const isActive = u.role === 'admin' && req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active);
    const resumeRequired = u.role === 'admin' && req.body?.resume_required !== undefined ? (req.body.resume_required ? 1 : 0) : Number(existing.resume_required || 0);
    await db.prepare(`
    UPDATE teams
    SET name = ?, region = ?, description = ?, lead_id = ?, client_id = ?, job_opening_id = ?,
        daily_recruiter_quota = ?, carryover_days = ?, daily_target = ?, resume_required = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP(3)
    WHERE id = ?
  `).run(
        name,
        region,
        description,
        leadId,
        clientId,
        jobOpeningId,
        dailyRecruiterQuota,
        carryoverDays,
        dailyTarget,
        resumeRequired,
        isActive,
        teamId
    );
    if (updatesTeamLeads) {
        await replaceTeamAssignmentsForTeam(teamId, requestedLeadIds);
    }
    await writeAuditLog(
        u,
        'TEAM_UPDATED',
        'team',
        teamId,
        { team_id: teamId, daily_target: dailyTarget, daily_recruiter_quota: dailyRecruiterQuota }
    );
    res.json({ ok: true });
});
// ======================== USERS ========================
app.get('/api/users', requireAuth, async (req, res) => {
    const u = req.user;
    let rows = [];
    const baseSql = `
    SELECT p.*, t.name as team_name,
           COALESCE(p.job_opening_id, t.job_opening_id) as assigned_job_opening_id,
           j.title as assigned_job_title, j.city as assigned_job_city
    FROM profiles p
    LEFT JOIN teams t ON t.id = p.team_id
    LEFT JOIN job_openings j ON j.id = COALESCE(p.job_opening_id, t.job_opening_id)
  `;
    if (u.role === 'admin') {
        rows = await db.prepare(`${baseSql} ORDER BY p.role, p.full_name`).all();
    }
    else if (u.role === 'team_lead') {
        const ownedTeams = await getLeadTeamIdsForLead(u.id);
        if (ownedTeams.length === 0) {
            rows = await db.prepare(`${baseSql} WHERE p.id = ?`).all(u.id);
        }
        else {
            const placeholders = ownedTeams.map(() => '?').join(',');
            rows = await db
                .prepare(`${baseSql} WHERE p.id = ? OR p.team_id IN (${placeholders}) ORDER BY p.role, p.full_name`)
                .all(u.id, ...ownedTeams);
        }
    }
    else {
        rows = await db.prepare(`${baseSql} WHERE p.id = ?`).all(u.id);
    }
    res.json(rows.map((r) => ({
        ...mapProfileRow(r),
        team_name: r.team_name ? String(r.team_name) : undefined,
        job_opening_id: r.assigned_job_opening_id ? String(r.assigned_job_opening_id) : null,
        job_title: r.assigned_job_title ? String(r.assigned_job_title) : undefined,
        job_city: r.assigned_job_city ? String(r.assigned_job_city) : undefined,
    })));
});
app.post('/api/users', requireAuth, requireRole('admin'), async (req, res) => {
    const { full_name, email, password, phone, role, team_id, languages, city, region, daily_target, weekly_target, monthly_target, notice_start_date, } = req.body || {};
    if (!full_name || !email || !password || !role) {
        res.status(400).json({ error: 'Name, email, password, and role are required' });
        return;
    }
    if (!['admin', 'team_lead', 'recruiter'].includes(role)) {
        res.status(400).json({ error: 'Invalid role' });
        return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const exists = await db.prepare('SELECT id FROM profiles WHERE lower(email) = ?').get(cleanEmail);
    if (exists) {
        res.status(409).json({ error: 'A user with this email already exists' });
        return;
    }
    const id = crypto.randomUUID();
    const daily = Number(daily_target ?? 10);
    const noticeDays = 0;
    const noticeStart = (notice_start_date ? String(notice_start_date) : new Date().toISOString()).slice(0, 10);
    await db.prepare(`
    INSERT INTO profiles (id, full_name, email, password_hash, phone, role, team_id, languages, city, region, daily_target, weekly_target, monthly_target, notice_period_days, notice_start_date, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
        id,
        String(full_name).trim(),
        cleanEmail,
        hashPassword(String(password)),
        String(phone || ''),
        role,
        team_id || null,
        JSON.stringify(Array.isArray(languages) ? languages : []),
        String(city || '').trim(),
        String(region || '').trim(),
        daily,
        Number(weekly_target ?? daily * 5),
        Number(monthly_target ?? daily * 20),
        noticeDays,
        noticeStart
    );
    if (role === 'team_lead' && team_id) {
        await assignTeamLeadToTeam(id, String(team_id));
    }
    await writeAuditLog(
        req.user,
        'USER_CREATED',
        'profile',
        id,
        { email: cleanEmail, role, team_id, notice_period_days: noticeDays }
    );
    if (role === 'recruiter' && !team_id)
        await fulfillPendingRecruiterRequests();
    res.status(201).json({ id });
});
app.patch('/api/users/:id', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const targetId = String(req.params.id);
    const u = req.user;
    const existing = await db.prepare('SELECT * FROM profiles WHERE id = ?').get(targetId);
    if (!existing) {
        res.status(404).json({ error: 'User not found' });
        return;
    }
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (String(existing.role) !== 'recruiter' || !existing.team_id || !owned.includes(String(existing.team_id))) {
            res.status(403).json({ error: 'Team Leads can only manage recruiters in their own team' });
            return;
        }
    }
    const body = req.body || {};
    const fullName = body.full_name !== undefined ? String(body.full_name).trim() : String(existing.full_name);
    const phone = body.phone !== undefined ? String(body.phone) : String(existing.phone || '');
    const role = u.role === 'admin' && body.role ? String(body.role) : String(existing.role);
    if (u.role === 'admin' && body.team_ids !== undefined && !Array.isArray(body.team_ids)) {
        res.status(400).json({ error: 'Managed teams must be provided as a list' });
        return;
    }
    const requestedTeamIds = u.role === 'admin' && Array.isArray(body.team_ids)
        ? [...new Set(body.team_ids.map(String))]
        : undefined;
    if (requestedTeamIds && role !== 'team_lead' && requestedTeamIds.length > 0) {
        res.status(400).json({ error: 'Only Team Leads can be assigned multiple teams' });
        return;
    }
    if (requestedTeamIds && requestedTeamIds.length > 0) {
        const placeholders = requestedTeamIds.map(() => '?').join(',');
        const validTeams = await db.prepare(`SELECT id FROM teams WHERE id IN (${placeholders})`).all(...requestedTeamIds);
        if (validTeams.length !== requestedTeamIds.length) {
            res.status(400).json({ error: 'One or more selected teams do not exist' });
            return;
        }
    }
    const teamId = role === 'team_lead' && requestedTeamIds !== undefined
        ? requestedTeamIds[0] || null
        : u.role === 'admin' && body.team_id !== undefined
            ? (body.team_id ? String(body.team_id) : null)
            : (existing.team_id ? String(existing.team_id) : null);
    const languages = body.languages !== undefined ? JSON.stringify(body.languages) : String(existing.languages);
    const city = body.city !== undefined ? String(body.city).trim() : String(existing.city || '');
    const region = body.region !== undefined ? String(body.region).trim() : String(existing.region || '');
    const dailyTarget = body.daily_target !== undefined ? Number(body.daily_target) : Number(existing.daily_target);
    const weeklyTarget = body.weekly_target !== undefined ? Number(body.weekly_target) : dailyTarget * 5;
    const monthlyTarget = body.monthly_target !== undefined ? Number(body.monthly_target) : dailyTarget * 20;
    const noticeDays = 0;
    const noticeStartDate = (u.role === 'admin' && body.notice_start_date !== undefined
        ? String(body.notice_start_date)
        : String(existing.notice_start_date || existing.created_at)).slice(0, 10);
    const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
    const passwordHash = u.role === 'admin' && body.new_password ? hashPassword(String(body.new_password)) : String(existing.password_hash);
    await db.prepare(`
    UPDATE profiles
    SET full_name = ?, phone = ?, role = ?, team_id = ?, languages = ?, city = ?, region = ?,
        daily_target = ?, weekly_target = ?, monthly_target = ?,
        notice_period_days = ?, notice_start_date = ?, is_active = ?,
        password_hash = ?, updated_at = CURRENT_TIMESTAMP(3)
    WHERE id = ?
  `).run(
        fullName,
        phone,
        role,
        teamId,
        languages,
        city,
        region,
        dailyTarget,
        weeklyTarget,
        monthlyTarget,
        noticeDays,
        noticeStartDate,
        isActive,
        passwordHash,
        targetId
    );
    if (u.role === 'admin' && String(existing.role) === 'team_lead' && role !== 'team_lead') {
        await replaceTeamLeadAssignments(targetId, []);
    }
    else if (role === 'team_lead' && requestedTeamIds !== undefined) {
        await replaceTeamLeadAssignments(targetId, requestedTeamIds);
    }
    else if (role === 'team_lead' && teamId) {
        await assignTeamLeadToTeam(targetId, String(teamId));
    }
    await writeAuditLog(
        u,
        isActive === Number(existing.is_active) ? 'USER_UPDATED' : isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        'profile',
        targetId,
        {
            team_id: teamId,
            team_ids: requestedTeamIds,
            is_active: Boolean(isActive),
            daily_target: dailyTarget,
        }
    );
    if (role === 'recruiter' && isActive && !teamId)
        await fulfillPendingRecruiterRequests();
    res.json({ ok: true });
});
// ======================== CLIENTS & JOB OPENINGS ========================
app.get('/api/clients', requireAuth, async (_req, res) => {
    const rows = await db.prepare('SELECT * FROM client_companies ORDER BY name').all();
    res.json(rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        industry: String(r.industry),
        contact_person: String(r.contact_person),
        contact_email: String(r.contact_email),
        contact_phone: String(r.contact_phone),
        city: String(r.city),
        is_active: Boolean(r.is_active),
        created_at: String(r.created_at),
    })));
});
app.post('/api/clients', requireAuth, requireRole('admin'), async (req, res) => {
    const { name, industry, contact_person, contact_email, contact_phone, city } = req.body || {};
    if (!name || !industry) {
        res.status(400).json({ error: 'Client name and industry are required' });
        return;
    }
    const id = crypto.randomUUID();
    await db.prepare(`
    INSERT INTO client_companies (id, name, industry, contact_person, contact_email, contact_phone, city, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
        id,
        String(name),
        String(industry),
        String(contact_person || ''),
        String(contact_email || ''),
        String(contact_phone || ''),
        String(city || '')
    );
    await writeAuditLog(req.user, 'CLIENT_CREATED', 'client_company', id, { name });
    res.status(201).json({ id });
});
app.get('/api/jobs', requireAuth, async (req, res) => {
    const u = req.user;
    const rows = await db
        .prepare(`
      SELECT j.*, c.name as client_name
      FROM job_openings j
      LEFT JOIN client_companies c ON c.id = j.client_id
      ORDER BY COALESCE(j.is_priority, 0) DESC, j.created_at DESC
    `)
        .all();
    let scoped = rows;
    if (u.role === 'recruiter') {
        scoped = u.team_id
            ? await db.prepare(`
          SELECT DISTINCT j.*, c.name as client_name
          FROM job_openings j
          LEFT JOIN client_companies c ON c.id = j.client_id
          WHERE j.status = 'open' AND (
            j.client_id IN (
              SELECT client_id FROM teams
              WHERE id = ? AND is_active = 1 AND client_id IS NOT NULL
            )
            OR j.id IN (
              SELECT job_opening_id FROM teams
              WHERE id = ? AND is_active = 1 AND job_opening_id IS NOT NULL
            )
          )
          ORDER BY COALESCE(j.is_priority, 0) DESC, j.created_at DESC
        `).all(u.team_id, u.team_id)
            : [];
    }
    else if (u.role === 'team_lead') {
        const ownedTeams = await getActiveLeadTeamScopes(u.id);
        scoped = rows.filter((row) => isJobOpeningInLeadScope({
            id: String(row.id),
            client_id: row.client_id ? String(row.client_id) : null,
        }, ownedTeams));
    }
    else if (u.role !== 'admin') {
        const team = u.team_id
            ? await db.prepare('SELECT client_id, job_opening_id FROM teams WHERE id = ?').get(u.team_id)
            : undefined;
        const clientId = team?.client_id ? String(team.client_id) : null;
        const pinnedJobId = team?.job_opening_id ? String(team.job_opening_id) : null;
        scoped = rows.filter((r) => {
            const rowClient = r.client_id ? String(r.client_id) : null;
            const rowId = String(r.id);
            return (clientId && rowClient === clientId) || (pinnedJobId && rowId === pinnedJobId);
        });
    }
    res.json(scoped.map((r) => ({
        id: String(r.id),
        job_code: String(r.job_code || ''),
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
        is_priority: Boolean(Number(r.is_priority || 0)),
        status: String(r.status),
        created_at: String(r.created_at),
    })));
});
app.post('/api/jobs', requireAuth, requireRole('team_lead'), async (req, res) => {
    const u = req.user;
    const { title, job_code, department, city, required_languages, min_education, salary_range, positions_total, description, is_priority } = req.body || {};
    const ownedTeams = await getActiveLeadTeamScopes(u.id);
    const requestedTeamId = req.body?.team_id ? String(req.body.team_id) : null;
    if (requestedTeamId && !ownedTeams.some((team) => team.id === requestedTeamId)) {
        res.status(403).json({ error: 'You can only publish roles for a team you lead' });
        return;
    }
    const fallbackTeamId = ownedTeams.some((team) => team.id === u.team_id)
        ? u.team_id
        : ownedTeams[0]?.id;
    const team = ownedTeams.find((candidate) => candidate.id === (requestedTeamId || fallbackTeamId));
    if (!team) {
        res.status(400).json({ error: 'No active client team is assigned to you. Ask Admin to assign one.' });
        return;
    }
    if (!team.client_id) {
        res.status(400).json({ error: 'This team is not linked to a client company. Ask Admin to assign one.' });
        return;
    }
    if (!title) {
        res.status(400).json({ error: 'Job title is required' });
        return;
    }
    const jobCode = String(job_code || '').trim().toUpperCase();
    if (!jobCode) {
        res.status(400).json({ error: 'Job ID is required' });
        return;
    }
    if (jobCode.length > 100) {
        res.status(400).json({ error: 'Job ID must be 100 characters or fewer' });
        return;
    }
    const existingJobCode = await db.prepare('SELECT id FROM job_openings WHERE upper(job_code) = ?').get(jobCode);
    if (existingJobCode) {
        res.status(409).json({ error: 'That Job ID is already in use. Enter a unique Job ID.' });
        return;
    }
    const id = crypto.randomUUID();
    await db.prepare(`
    INSERT INTO job_openings (id, job_code, client_id, title, department, city, required_languages, min_education, salary_range, description, positions_total, positions_filled, is_priority, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'open')
  `).run(
        id,
        jobCode,
        team.client_id,
        String(title),
        String(department || 'Operations'),
        String(city || 'Remote'),
        JSON.stringify(Array.isArray(required_languages) ? required_languages : ['English']),
        String(min_education || 'Graduate'),
        String(salary_range || 'Competitive'),
        String(description || ''),
        Number(positions_total || 5),
        is_priority === true ? 1 : 0
    );
    if (!team.job_opening_id) {
        await db.prepare('UPDATE teams SET job_opening_id = ? WHERE id = ?').run(id, team.id);
    }
    await writeAuditLog(
        u,
        'JOB_OPENING_CREATED',
        'job_opening',
        id,
        { title, client_id: team.client_id, team_id: team.id }
    );
    res.status(201).json({ id, job_code: jobCode });
});
app.patch('/api/jobs/:id', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const id = String(req.params.id);
    const existing = await db.prepare('SELECT * FROM job_openings WHERE id = ?').get(id);
    if (!existing) {
        res.status(404).json({ error: 'Job opening not found' });
        return;
    }
    if (u.role === 'team_lead') {
        const ownedTeams = await getActiveLeadTeamScopes(u.id);
        if (!isJobOpeningInLeadScope({ id, client_id: existing.client_id ? String(existing.client_id) : null }, ownedTeams)) {
            res.status(403).json({ error: 'You can only manage roles for your own client' });
            return;
        }
    }
    const body = req.body || {};
    await db.prepare(`
    UPDATE job_openings SET status = ?, positions_total = ?, positions_filled = ?, description = COALESCE(?, description), is_priority = COALESCE(?, is_priority) WHERE id = ?
  `).run(
        body.status || existing.status,
        body.positions_total ?? existing.positions_total,
        body.positions_filled ?? existing.positions_filled,
        body.description !== undefined ? String(body.description) : null,
        body.is_priority !== undefined ? (body.is_priority === true ? 1 : 0) : null,
        id
    );
    await writeAuditLog(u, 'JOB_OPENING_UPDATED', 'job_opening', id, body);
    res.json({ ok: true });
});
app.delete('/api/jobs/:id', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const id = String(req.params.id);
    const existing = await db.prepare('SELECT * FROM job_openings WHERE id = ?').get(id);
    if (!existing) {
        res.status(404).json({ error: 'Job opening not found' });
        return;
    }
    if (u.role === 'team_lead') {
        const ownedTeams = await getActiveLeadTeamScopes(u.id);
        if (!isJobOpeningInLeadScope({ id, client_id: existing.client_id ? String(existing.client_id) : null }, ownedTeams)) {
            res.status(403).json({ error: 'You can only delete roles for your own client' });
            return;
        }
    }
    await db.prepare('UPDATE teams SET job_opening_id = NULL WHERE job_opening_id = ?').run(id);
    await db.prepare('DELETE FROM job_openings WHERE id = ?').run(id);
    await writeAuditLog(u, 'JOB_OPENING_DELETED', 'job_opening', id, { title: existing.title });
    res.json({ ok: true });
});
// ======================== CANDIDATE LEADS ========================
app.get('/api/leads', requireAuth, async (req, res) => {
    const u = req.user;
    const conditions = [];
    const params = [];
    if (u.role === 'recruiter') {
        conditions.push('cl.assigned_to = ?');
        params.push(u.id);
    }
    else if (u.role === 'team_lead') {
        const ownedTeams = await getLeadTeamIdsForLead(u.id);
        if (ownedTeams.length === 0) {
            res.json([]);
            return;
        }
        const placeholders = ownedTeams.map(() => '?').join(',');
        conditions.push(`(cl.team_id IN (${placeholders}) OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${placeholders})))`);
        params.push(...ownedTeams, ...ownedTeams);
    }
    const { teamId, status, slot, classification, language, assignedTo, search } = req.query;
    if (teamId && teamId !== 'all') {
        if (u.role === 'admin') {
            conditions.push('cl.team_id = ?');
            params.push(String(teamId));
        }
        else if (u.role === 'team_lead') {
            const selectedTeamId = String(teamId);
            if (!(await getLeadTeamIdsForLead(u.id)).includes(selectedTeamId)) {
                res.status(403).json({ error: 'Cannot view leads for another team' });
                return;
            }
            conditions.push('(cl.team_id = ? OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id = ?))');
            params.push(selectedTeamId, selectedTeamId);
        }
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
        }
        else if (assignedTo !== 'all') {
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
    const rows = await db.prepare(sql).all(...params);
    res.json(rows.map((r) => {
        const lead = enrichLeadRow(r);
        return u.role === 'recruiter' ? maskLeadContact(lead) : lead;
    }));
});
// Slot 2 Cross-Client Circulation Pool: TL sees Slot 2 leads across clients (with noted reasons)
app.get('/api/leads/slot2-pool', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const scope = String(req.query.scope || 'all');
    const u = req.user;
    const owned = u.role === 'team_lead' ? await getLeadTeamIdsForLead(u.id) : [];
    let sql = `${LEAD_SELECT_SQL} WHERE cl.slot = 'slot2_reason'`;
    const params = [];
    if (scope === 'other_clients' && u.role === 'team_lead' && owned.length > 0) {
        sql += ` AND (cl.team_id IS NULL OR cl.team_id NOT IN (${owned.map(() => '?').join(',')}))`;
        params.push(...owned);
    }
    else if (scope === 'own_team' && u.role === 'team_lead' && owned.length > 0) {
        sql += ` AND cl.team_id IN (${owned.map(() => '?').join(',')})`;
        params.push(...owned);
    }
    sql += ' ORDER BY cl.updated_at DESC';
    const rows = await db.prepare(sql).all(...params);
    res.json(rows.map(enrichLeadRow));
});
app.get('/api/leads/circulations', requireAuth, requireRole('admin', 'team_lead'), async (_req, res) => {
    const rows = await db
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
app.post('/api/leads/circulate', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const leadIds = Array.isArray(req.body?.leadIds) ? req.body.leadIds.map(String) : [];
    const toTeamId = String(req.body?.toTeamId || '');
    if (leadIds.length === 0 || !toTeamId) {
        res.status(400).json({ error: 'Select Slot 2 leads and a destination Team/Client' });
        return;
    }
    const targetTeam = await db.prepare('SELECT * FROM teams WHERE id = ? AND is_active = 1').get(toTeamId);
    if (!targetTeam) {
        res.status(404).json({ error: 'Destination team not found or inactive' });
        return;
    }
    const ph = leadIds.map(() => '?').join(',');
    const candidates = await db
        .prepare(`SELECT * FROM candidate_leads WHERE id IN (${ph}) AND slot = 'slot2_reason'`)
        .all(...leadIds);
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
        updated_at = CURRENT_TIMESTAMP(3)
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
    await db.exec('BEGIN');
    try {
        for (const lead of candidates) {
            const id = String(lead.id);
            const reason = String(lead.slot2_reason || lead.last_remark || 'Circulated from Slot 2');
            const targetClientId = targetTeam.client_id ? String(targetTeam.client_id) : null;
            const targetJobId = targetTeam.job_opening_id ? String(targetTeam.job_opening_id) : null;
            const fromTeamId = lead.team_id ? String(lead.team_id) : null;
            const fromClientId = lead.client_id ? String(lead.client_id) : null;
            await updateLead.run(toTeamId, targetClientId, targetJobId, id);
            await insertCirc.run(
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
            await insertHist.run(
                crypto.randomUUID(),
                id,
                String(lead.status),
                `Circulated from Slot 2 to ${String(targetTeam.name)} (Prior reason: ${reason})`,
                u.id,
                u.full_name
            );
        }
        const targetTeamLeads = await db.prepare(`
          SELECT p.id
          FROM team_lead_assignments tla
          JOIN profiles p ON p.id = tla.lead_id
          WHERE tla.team_id = ? AND p.role = 'team_lead' AND p.is_active = 1
        `).all(toTeamId);
        for (const targetTeamLead of targetTeamLeads) {
            await db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, message)
        VALUES (?, ?, 'lead_assigned', 'Slot 2 Leads Circulated to Your Team', ?)
      `).run(
                crypto.randomUUID(),
                String(targetTeamLead.id),
                `${candidates.length} Slot 2 candidate(s) were circulated to ${String(targetTeam.name)} by ${u.full_name}. Ready for language distribution.`
            );
        }
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    await writeAuditLog(u, 'SLOT2_LEADS_CIRCULATED', 'team', toTeamId, {
        team_id: toTeamId,
        count: candidates.length,
        target_team: targetTeam.name,
    });
    res.json({ circulatedCount: candidates.length });
});
// Recycle 2-day expired carryover leads back into team unassigned queue
app.post('/api/leads/recycle-expired', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const teamId = req.body?.teamId ? String(req.body.teamId) : (await getLeadTeamIdsForLead(u.id))[0];
    if (!teamId) {
        res.status(400).json({ error: 'Team ID required' });
        return;
    }
    if (u.role === 'team_lead' && !(await getLeadTeamIdsForLead(u.id)).includes(teamId)) {
        res.status(403).json({ error: 'Cannot recycle leads for another team' });
        return;
    }
    const info = await db
        .prepare(`
      UPDATE candidate_leads
      SET assigned_to = NULL,
          assigned_at = NULL,
          carryover_expires_at = NULL,
          updated_at = CURRENT_TIMESTAMP(3)
      WHERE team_id = ?
        AND assigned_to IS NOT NULL
        AND carryover_expires_at IS NOT NULL
        AND CAST(carryover_expires_at AS DATETIME) <= CURRENT_TIMESTAMP(3)
        AND status IN ('New Lead', 'Contacted', 'Not Reachable', 'Follow-up')
    `)
        .run(teamId);
    await writeAuditLog(
        u,
        'CARRYOVER_EXPIRED_RECYCLED',
        'team',
        teamId,
        { team_id: teamId, recycled_count: info.changes }
    );
    res.json({ recycledCount: Number(info.changes) });
});
// Slot 3 Referral Submission by HR Recruiter (₹1,000 conversion payout tier)
app.post('/api/leads/referral', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    const team = u.team_id
        ? await db.prepare(`
          SELECT t.*
          FROM teams t
          WHERE t.id = ? AND t.is_active = 1
            AND EXISTS (
              SELECT 1
              FROM team_lead_assignments tla
              JOIN profiles tl ON tl.id = tla.lead_id
              WHERE tla.team_id = t.id AND tl.role = 'team_lead' AND tl.is_active = 1
            )
        `).get(u.team_id)
        : undefined;
    if (!team) {
        res.status(403).json({ error: 'You must be assigned to an active team by a Team Lead before submitting referrals.' });
        return;
    }
    const { full_name, phone, email, education, city, preferred_language, occupation, job_preference, region, job_opening_id, remark, consent_given, resume_data, resume_name } = req.body || {};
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
    const resumeRequired = Number(team?.resume_required || 0) === 1;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'A valid candidate email is required for referrals.' });
        return;
    }
    // Resume upload: required for resume-enabled teams (Bajaj/Hinduja), optional otherwise. Max 10 MB.
    let resumeBuffer = null;
    let resumeExt = '';
    let originalName = '';
    const resumeDataUrl = String(resume_data || '');
    const resumeMatch = resumeDataUrl.match(/^data:([^;]+);base64,(.+)$/s);
    if (resumeMatch) {
        const resumeMime = resumeMatch[1];
        resumeBuffer = Buffer.from(resumeMatch[2], 'base64');
        const extByMime = {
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
    }
    else if (resumeRequired) {
        res.status(400).json({ error: 'Candidate resume upload is required (PDF/DOC/DOCX/JPG/PNG, max 10 MB).' });
        return;
    }
    const dup = await db.prepare('SELECT id, full_name FROM candidate_leads WHERE normalized_phone = ?').get(norm);
    if (dup) {
        res.status(409).json({ error: `Duplicate phone number: already registered under "${dup.full_name}"` });
        return;
    }
    const allowedJobSql = `
    SELECT j.id, j.client_id
    FROM job_openings j
    WHERE j.status = 'open'
      AND (
        j.client_id IN (
          SELECT client_id FROM teams
          WHERE id = ? AND is_active = 1 AND client_id IS NOT NULL
        )
        OR j.id IN (
          SELECT job_opening_id FROM teams
          WHERE id = ? AND is_active = 1 AND job_opening_id IS NOT NULL
        )
      )
  `;
    const requestedJobId = String(job_opening_id || '').trim();
    const assignedProfileJob = await db.prepare('SELECT job_opening_id FROM profiles WHERE id = ?').get(u.id);
    const defaultJobId = assignedProfileJob?.job_opening_id || team.job_opening_id || null;
    const allowedJob = requestedJobId
        ? await db.prepare(`${allowedJobSql} AND j.id = ? LIMIT 1`).get(team.id, team.id, requestedJobId)
        : (defaultJobId
            ? await db.prepare(`${allowedJobSql} AND j.id = ? LIMIT 1`).get(team.id, team.id, String(defaultJobId))
            : undefined) ||
            await db.prepare(`${allowedJobSql} ORDER BY COALESCE(j.is_priority, 0) DESC, j.created_at DESC LIMIT 1`).get(team.id, team.id);
    if (!allowedJob) {
        res.status(requestedJobId ? 403 : 400).json({
            error: requestedJobId
                ? 'Select an open job posted for your team.'
                : 'Your team has no open job descriptions available for referrals.',
        });
        return;
    }
    const targetClientId = String(allowedJob.client_id);
    const targetJobId = String(allowedJob.id);
    const carryoverDays = Number(team?.carryover_days || 2);
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + carryoverDays * 24 * 60 * 60 * 1000).toISOString();
    const storedName = resumeBuffer ? `resume_${id}.${resumeExt}` : '';
    if (resumeBuffer) {
        fs.writeFileSync(path.join(UPLOADS_DIR, storedName), resumeBuffer);
    }
    await db.prepare(`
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
    await recomputeFreelancerBatches(u.id);
    await db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, NULL, 'Interested', ?, ?, ?)
  `).run(
        crypto.randomUUID(),
        id,
        `Slot 3 Referral submitted by ${u.full_name}`,
        u.id,
        u.full_name
    );
    await writeAuditLog(u, 'SLOT3_REFERRAL_CREATED', 'candidate_lead', id, {
        candidate_name: cleanName,
        team_id: u.team_id,
        payout_tier: 1000,
    });
    res.status(201).json({ id });
});
// Referral approval decision by Admin / Team Lead (controls self-referral incentive eligibility)
app.patch('/api/leads/:id/referral-decision', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const leadId = String(req.params.id);
    const decision = String(req.body?.decision || '');
    if (decision !== 'approve' && decision !== 'reject') {
        res.status(400).json({ error: 'Decision must be approve or reject' });
        return;
    }
    const lead = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId);
    if (!lead) {
        res.status(404).json({ error: 'Lead not found' });
        return;
    }
    const isReferral = Boolean(lead.referred_by) ||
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
        const ownedTeams = await getLeadTeamIdsForLead(u.id);
        if (ownedTeams.length === 0) {
            res.status(403).json({ error: 'No teams assigned to you' });
            return;
        }
        const placeholders = ownedTeams.map(() => '?').join(',');
        const inScope = await db
            .prepare(`SELECT 1 FROM candidate_leads cl WHERE cl.id = ? AND (cl.team_id IN (${placeholders}) OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${placeholders})))`)
            .get(leadId, ...ownedTeams, ...ownedTeams);
        if (!inScope) {
            res.status(403).json({ error: 'You can only decide referrals for your own team' });
            return;
        }
    }
    const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
    const nowIso = new Date().toISOString();
    await db.prepare('UPDATE candidate_leads SET referral_status = ?, updated_at = ? WHERE id = ?').run(nextStatus, nowIso, leadId);
    await db.prepare(`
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
        await db.prepare(`
      UPDATE candidate_leads
      SET assigned_to = ?, assigned_at = ?, batch_number = 0, batch_unlocked = 0, updated_at = ?
      WHERE id = ? AND assigned_to IS NULL
    `).run(referrerId, nowIso, nowIso, leadId);
        await recomputeFreelancerBatches(referrerId);
    }
    if (referrerId) {
        await notifyUser(
            referrerId,
            nextStatus === 'approved' ? 'Referral Approved' : 'Referral Rejected',
            `Your referral ${String(lead.full_name)} was ${nextStatus} by ${u.full_name}.`,
            leadId
        );
    }
    await writeAuditLog(
        u,
        nextStatus === 'approved' ? 'REFERRAL_APPROVED' : 'REFERRAL_REJECTED',
        'candidate_lead',
        leadId,
        {
            candidate_name: lead.full_name,
            referral_status: nextStatus,
        }
    );
    // If the candidate already converted before approval, create the referral incentive now
    if (nextStatus === 'approved' && lead.joined_company_at && await incentivesEnabled()) {
        await createReferralConversionEarnings({ ...lead, referral_status: 'approved' });
    }
    res.json({ ok: true, referral_status: nextStatus });
});
// ======================== ANNOUNCEMENTS / ALERTS ========================
async function announcementVisibleTo(u, a) {
    if (u.role === 'admin')
        return true;
    if (!Number(a.is_active))
        return false;
    const audience = String(a.audience || 'all');
    const teamId = a.team_id ? String(a.team_id) : null;
    if (audience === 'all')
        return true;
    if (audience === 'team_lead')
        return u.role === 'team_lead';
    if (audience === 'recruiter')
        return u.role === 'recruiter';
    if (audience === 'team' && teamId) {
        if (u.role === 'recruiter')
            return u.team_id === teamId;
        if (u.role === 'team_lead') {
            return u.team_id === teamId || (await getLeadTeamIdsForLead(u.id)).includes(teamId);
        }
    }
    return false;
}
app.get('/api/announcements', requireAuth, async (req, res) => {
    const u = req.user;
    const rows = await db
        .prepare(`
      SELECT a.*,
        (SELECT COUNT(*) FROM profiles p WHERE p.role = 'recruiter' AND p.is_active = 1 AND (a.team_id IS NULL OR p.team_id = a.team_id)) as audience_size,
        (SELECT COUNT(*) FROM announcement_acks k WHERE k.announcement_id = a.id) as acked_count
      FROM announcements a
      ORDER BY a.created_at DESC LIMIT 50
    `)
        .all();
    const visibility = await Promise.all(rows.map((announcement) => announcementVisibleTo(u, announcement)));
    const visible = rows.filter((_announcement, index) => visibility[index]);
    res.json(await Promise.all(visible.map(async a => ({
        id: String(a.id),
        title: String(a.title),
        message: String(a.message),
        audience: String(a.audience || 'all'),
        team_id: a.team_id ? String(a.team_id) : null,

        team_name: a.team_id
            ? String((await db.prepare('SELECT name FROM teams WHERE id = ?').get(String(a.team_id)))?.name || '')
            : undefined,

        created_by: a.created_by ? String(a.created_by) : null,
        created_by_name: String(a.created_by_name || ''),
        created_by_role: String(a.created_by_role || ''),
        is_active: Boolean(a.is_active),
        created_at: String(a.created_at),
        can_manage: u.role === 'admin',
        audience_size: Number(a.audience_size || 0),
        acked_count: Number(a.acked_count || 0)
    }))));
});
app.post('/api/announcements', requireAuth, async (req, res) => {
    const u = req.user;
    const title = String(req.body?.title || '').trim();
    const message = String(req.body?.message || '').trim();
    if (!title || !message) {
        res.status(400).json({ error: 'Title and message are required' });
        return;
    }
    let audience = String(req.body?.audience || 'all');
    let teamId = req.body?.team_id ? String(req.body.team_id) : null;
    if (u.role === 'team_lead') {
        // Team Leads can only announce to their own team's freelancers
        const owned = await getLeadTeamIdsForLead(u.id);
        teamId = u.team_id || owned[0] || null;
        if (!teamId) {
            res.status(400).json({ error: 'You have no team to announce to' });
            return;
        }
        audience = 'team';
    }
    else if (u.role === 'recruiter') {
        res.status(403).json({ error: 'Only Admins and Team Leads can post announcements' });
        return;
    }
    else {
        if (!['all', 'team_lead', 'recruiter', 'team'].includes(audience)) {
            res.status(400).json({ error: 'Invalid audience' });
            return;
        }
        if (audience === 'team' && !teamId) {
            res.status(400).json({ error: 'Select a team for team announcements' });
            return;
        }
        if (audience !== 'team')
            teamId = null;
    }
    const id = crypto.randomUUID();
    await db.prepare(`
    INSERT INTO announcements (id, title, message, audience, team_id, created_by, created_by_name, created_by_role, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
        id,
        title.slice(0, 140),
        message.slice(0, 1000),
        audience,
        teamId,
        u.id,
        u.full_name,
        u.role
    );
    const targets = await db
        .prepare(`
      SELECT id FROM profiles
      WHERE role = 'recruiter' AND is_active = 1
        AND (? IN ('all', 'recruiter') OR (? = 'team' AND team_id IS NOT NULL AND team_id = ?))
    `)
        .all(audience, audience, teamId);
    const notif = db.prepare('INSERT INTO notifications (id, user_id, type, title, message) VALUES (?, ?, ?, ?, ?)');
    for (const t of targets) {
        await notif.run(
            crypto.randomUUID(),
            t.id,
            'system',
            `Update from ${u.full_name || 'Team'}: ${title}`,
            message
        );
    }
    await writeAuditLog(
        u,
        'ANNOUNCEMENT_POSTED',
        'announcement',
        id,
        { title, audience, team_id: teamId, recipients: targets.length }
    );
    res.status(201).json({ id, recipients: targets.length });
});
app.patch('/api/announcements/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const id = String(req.params.id);
    const existing = await db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
    if (!existing) {
        res.status(404).json({ error: 'Announcement not found' });
        return;
    }
    const isActive = req.body?.is_active === undefined ? Boolean(existing.is_active) : Boolean(req.body.is_active);
    await db.prepare('UPDATE announcements SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, id);
    res.json({ ok: true, is_active: isActive });
});
app.delete('/api/announcements/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const u = req.user;
    const id = String(req.params.id);
    const existing = await db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
    if (!existing) {
        res.status(404).json({ error: 'Announcement not found' });
        return;
    }
    await db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
    await writeAuditLog(u, 'ANNOUNCEMENT_DELETED', 'announcement', id, { title: existing.title });
    res.json({ ok: true });
});
// ======================== FREELANCER WORKSPACE, SHARED POOL & REQUESTS ========================
app.get('/api/freelancer/workspace', requireAuth, requireRole('recruiter'), async (req, res) => {
    await runAutomation();
    const u = req.user;
    await creditDailyLoginBonus(u);
    const isMyReferral = (r) => String(r.lead_kind || '') === 'self_referral' ||
        String(r.slot || '') === 'slot3_referral' ||
        (r.referred_by ? String(r.referred_by) === u.id : false);
    const isBatchLead = (r) => String(r.lead_kind || 'team') !== 'shared_pool' && !isMyReferral(r);
    const allAssigned = await db
        .prepare(`${LEAD_SELECT_SQL} WHERE cl.assigned_to = ? ORDER BY COALESCE(cl.assigned_at, cl.created_at) ASC`)
        .all(u.id);
    const leads = allAssigned.filter(isBatchLead);
    const referralLeads = allAssigned.filter(isMyReferral);
    const slotCapacity = await leadSlotCapacity(u.id);
    const visibleLeads = leads.slice(0, slotCapacity);
    const poolLeadSelectSql = LEAD_SELECT_SQL.replace(
        'SELECT cl.*',
        `SELECT cl.*,
         (SELECT h.old_status
          FROM lead_status_history h
          WHERE h.lead_id = cl.id AND h.new_status = 'Shared Pool'
          ORDER BY h.changed_at DESC
          LIMIT 1) AS original_recruiter_status`
    );
    const poolLeads = await db
        .prepare(`${poolLeadSelectSql} WHERE cl.assigned_to = ? AND cl.lead_kind = 'shared_pool' ORDER BY cl.pool_claimed_at DESC`)
        .all(u.id);
    const pendingReferralRows = await db
        .prepare(`${LEAD_SELECT_SQL} WHERE cl.referred_by = ? AND cl.assigned_to IS NULL AND COALESCE(cl.referral_status, 'pending') = 'pending' ORDER BY cl.created_at DESC`)
        .all(u.id);
    const pendingRequest = await db
        .prepare("SELECT * FROM lead_requests WHERE freelancer_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1")
        .get(u.id);
    const batchMap = new Map();
    for (const row of visibleLeads) {
        const b = Number(row.batch_number || 0);
        if (!batchMap.has(b))
            batchMap.set(b, { batch_number: b, total: 0, processed: 0, unlocked: Boolean(row.batch_unlocked) });
        const item = batchMap.get(b);
        item.total++;
        if (isLeadProcessed(row))
            item.processed++;
    }
    // Referrals are released only after all assigned batch leads are processed
    const referralsUnlocked = leads.length === 0 || leads.every(isLeadProcessed);
    const assignment = u.team_id
        ? await db.prepare(`
        SELECT t.name as team_name, t.region as team_region,
               j.id as job_id, j.title as job_title, j.department as job_department,
               j.city as job_city, j.salary_range as job_salary_range,
               j.min_education as job_min_education, j.required_languages as job_required_languages,
               j.positions_total as job_positions_total, j.positions_filled as job_positions_filled,
               j.description as job_description, j.status as job_status
        FROM teams t
        LEFT JOIN job_openings j ON j.id = COALESCE((SELECT job_opening_id FROM profiles WHERE id = ?), t.job_opening_id)
        WHERE t.id = ? AND t.is_active = 1
          AND EXISTS (
            SELECT 1 FROM team_lead_assignments tla
            JOIN profiles tl ON tl.id = tla.lead_id
            WHERE tla.team_id = t.id AND tl.role = 'team_lead' AND tl.is_active = 1
          )
      `).get(u.id, u.team_id)
        : undefined;
    res.json({
        assignment: assignment
            ? {
                team_name: String(assignment.team_name || ''),
                team_region: String(assignment.team_region || ''),
                job: assignment.job_id
                    ? {
                        id: String(assignment.job_id),
                        title: String(assignment.job_title || ''),
                        department: String(assignment.job_department || ''),
                        city: String(assignment.job_city || ''),
                        salary_range: String(assignment.job_salary_range || ''),
                        min_education: String(assignment.job_min_education || ''),
                        required_languages: parseJsonArray(assignment.job_required_languages),
                        positions_open: Math.max(0, Number(assignment.job_positions_total || 0) - Number(assignment.job_positions_filled || 0)),
                        description: String(assignment.job_description || ''),
                        status: String(assignment.job_status || ''),
                    }
                    : null,
            }
            : null,
        leads: visibleLeads.map((r) => maskLeadContact(enrichLeadRow(r))),
        referralLeads: (referralsUnlocked ? referralLeads : []).map((r) => maskLeadContact(enrichLeadRow(r))),
        referralsLocked: !referralsUnlocked,
        pendingReferralLeads: pendingReferralRows.map((r) => maskLeadContact(enrichLeadRow(r))),
        poolLeads: poolLeads.map((r) => maskLeadContact(enrichLeadRow(r))),
        slots: { used: visibleLeads.length, capacity: slotCapacity, hidden: leads.length - visibleLeads.length },
        dailyUsed: await dailyAssignedCount(u.id),
        dailyLimit: await dailyLeadLimit(),
        batchSize: await batchSize(),
        retentionDays: await retentionDays(),
        incentivesEnabled: await incentivesEnabled(),
        incentiveAmounts: {
            regular: Math.round(await numericSetting('regular_incentive', 700)),
            sharedPool: Math.round(await numericSetting('shared_pool_incentive', 500)),
            selfReferral: Math.round(await numericSetting('self_referral_incentive', 1000)),
            crossTeamTotal: Math.round(await numericSetting('cross_team_referral_total', 1000)),
            loginBonus: await loginBonusAmount(),
            loginBonusDays: await loginBonusDays(),
        },
        loginBonus: await loginBonusStatus(u.id),
        batches: Array.from(batchMap.values()).sort((a, b) => a.batch_number - b.batch_number),
        pendingRequest: pendingRequest || null,
    });
});
app.get('/api/leads/shared-pool', requireAuth, async (req, res) => {
    const { language, city, region, search } = req.query;
    const conditions = [
        'cl.is_shared_pool = 1',
        'cl.assigned_to IS NULL',
        'COALESCE(cl.do_not_contact, 0) = 0',
        'COALESCE(cl.consent_given, 0) = 1',
        '(cl.pool_hidden_for IS NULL OR cl.pool_hidden_for != ?)',
    ];
    const params = [String(req.user?.id || '')];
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
    const rows = await db
        .prepare(`${LEAD_SELECT_SQL} WHERE ${conditions.join(' AND ')} ORDER BY cl.pending_since ASC, cl.created_at ASC`)
        .all(...params);
    const remarkCounts = await db.prepare(`
    SELECT lead_id, COUNT(*) as cnt FROM lead_remarks GROUP BY lead_id
  `).all();
    const countMap = new Map(remarkCounts.map((r) => [r.lead_id, Number(r.cnt)]));
    res.json(rows.map((r) => {
        const lead = {
            ...enrichLeadRow(r),
            call_count: countMap.get(String(r.id)) || 0,
        };
        return req.user?.role === 'recruiter' ? maskLeadContact(lead) : lead;
    }));
});
app.post('/api/leads/:id/claim', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    const leadId = String(req.params.id);
    const lead = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId);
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
    const team = await db.prepare('SELECT client_id, job_opening_id FROM teams WHERE id = ?').get(u.team_id);
    const nowIso = new Date().toISOString();
    await db.exec('BEGIN');
    try {
        const info = await db
            .prepare(`
        UPDATE candidate_leads
        SET assigned_to = ?, team_id = ?, client_id = ?, job_opening_id = ?,
            is_shared_pool = 0, lead_kind = 'shared_pool', pool_claimed_at = ?,
            assigned_at = ?, batch_number = 0, batch_unlocked = 0,
            classification = 'unclassified', status = 'New Lead', pending_since = NULL,
            updated_at = ?
        WHERE id = ? AND is_shared_pool = 1 AND assigned_to IS NULL
      `)
            .run(
            u.id,
            u.team_id,
            team?.client_id || null,
            team?.job_opening_id || null,
            nowIso,
            nowIso,
            nowIso,
            leadId
        );
        if (info.changes === 0) {
            await db.exec('ROLLBACK');
            res.status(409).json({ error: 'Another freelancer claimed this lead first' });
            return;
        }
        await db.prepare(`
      INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
      VALUES (?, ?, ?, 'New Lead', ?, ?, ?)
    `).run(
            crypto.randomUUID(),
            leadId,
            String(lead.status),
            `Claimed from shared pool by ${u.full_name}`,
            u.id,
            u.full_name
        );
        await db.prepare(`
      INSERT INTO lead_remarks (id, lead_id, author_id, author_name, call_outcome, remark, created_at)
      VALUES (?, ?, ?, ?, 'Shared Pool Claim', 'Lead claimed from shared pool for exclusive calling', ?)
    `).run(crypto.randomUUID(), leadId, u.id, u.full_name, nowIso);
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    await writeAuditLog(
        u,
        'SHARED_POOL_LEAD_CLAIMED',
        'candidate_lead',
        leadId,
        { candidate_name: lead.full_name }
    );
    res.json({ ok: true });
});
app.post('/api/leads/request-more', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    await runAutomation();
    const existing = await db
        .prepare("SELECT id FROM lead_requests WHERE freelancer_id = ? AND status = 'pending' LIMIT 1")
        .get(u.id);
    if (existing) {
        res.status(409).json({ error: 'You already have a pending or approved lead request.' });
        return;
    }
    const count = Math.max(1, Math.min(await batchSize(), Number(req.body?.count || await batchSize())));
    const id = crypto.randomUUID();
    await db.prepare(`
    INSERT INTO lead_requests (id, freelancer_id, team_id, requested_count, status, note)
    VALUES (?, ?, ?, ?, 'pending', ?)
  `).run(
        id,
        u.id,
        u.team_id,
        count,
        String(req.body?.note || `Request for ${count} additional leads`)
    );
    const teamLeads = u.team_id
        ? await db.prepare(`
          SELECT DISTINCT p.id
          FROM profiles p
          WHERE p.role = 'team_lead' AND p.is_active = 1
            AND (
              p.id = (SELECT lead_id FROM teams WHERE id = ?)
              OR EXISTS (
                SELECT 1 FROM team_lead_assignments tla
                WHERE tla.team_id = ? AND tla.lead_id = p.id
              )
            )
        `).all(u.team_id, u.team_id)
        : [];
    for (const tl of teamLeads) {
        await notifyUser(
            tl.id,
            'Additional Lead Request',
            `${u.full_name} requested ${count} more leads.`,
            null
        );
    }
    await writeAuditLog(
        u,
        'LEAD_REQUEST_CREATED',
        'lead_request',
        id,
        { requested_count: count, team_id: u.team_id }
    );
    res.status(201).json({ id, requested_count: count });
});
app.get('/api/lead-requests', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const owned = u.role === 'team_lead' ? await getLeadTeamIdsForLead(u.id) : null;
    const rows = await db
        .prepare(`
      SELECT lr.*, p.full_name as freelancer_name, p.email as freelancer_email, t.name as team_name
      FROM lead_requests lr
      JOIN profiles p ON p.id = lr.freelancer_id
      LEFT JOIN teams t ON t.id = lr.team_id
      ORDER BY CASE lr.status WHEN 'pending' THEN 0 ELSE 1 END, lr.created_at DESC
    `)
        .all();
    const filtered = owned
        ? rows.filter((r) => {
            const freelancerTeam = String(r.team_id || '');
            return freelancerTeam && owned.includes(freelancerTeam);
        })
        : rows;
    res.json(filtered);
});
app.patch('/api/lead-requests/:id/decision', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const id = String(req.params.id);
    const request = await db.prepare('SELECT * FROM lead_requests WHERE id = ?').get(id);
    if (!request) {
        res.status(404).json({ error: 'Lead request not found' });
        return;
    }
    if (request.status !== 'pending') {
        res.status(409).json({ error: 'This request has already been decided' });
        return;
    }
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        const freelancerTeam = await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(request.freelancer_id));
        if (!request.team_id || !owned.includes(String(request.team_id)) || (freelancerTeam?.team_id && !owned.includes(String(freelancerTeam.team_id)))) {
            res.status(403).json({ error: 'You can only decide requests for your own team' });
            return;
        }
    }
    const decision = String(req.body?.decision || '');
    const nowIso = new Date().toISOString();
    if (decision === 'reject') {
        await db.prepare(`UPDATE lead_requests SET status = 'rejected', decided_by = ?, decided_by_name = ?, decided_at = ?, updated_at = ? WHERE id = ?`).run(u.id, u.full_name, nowIso, nowIso, id);
        await notifyUser(
            String(request.freelancer_id),
            'Lead Request Rejected',
            `Your request for ${Number(request.requested_count)} leads was rejected by ${u.full_name}.`,
            null
        );
        await writeAuditLog(
            u,
            'LEAD_REQUEST_REJECTED',
            'lead_request',
            id,
            { freelancer_id: request.freelancer_id }
        );
        res.json({ ok: true, status: 'rejected' });
        return;
    }
    if (decision !== 'approve') {
        res.status(400).json({ error: 'Decision must be approve or reject' });
        return;
    }
    const freelancerId = String(request.freelancer_id);
    const requestedCount = Number(request.requested_count);
    const hiddenCount = Math.max(0, await assignedLeadSlotCount(freelancerId) - await leadSlotCapacity(freelancerId));
    const releasedCount = Math.min(hiddenCount, requestedCount);
    const assigned = releasedCount + await assignLeadsToFreelancer(freelancerId, requestedCount - releasedCount, true);
    const finalStatus = assigned > 0 ? 'fulfilled' : 'approved';
    await db.prepare(`
    UPDATE lead_requests
    SET status = ?, decided_by = ?, decided_by_name = ?, decided_at = ?, fulfilled_count = ?, updated_at = ?
    WHERE id = ?
  `).run(finalStatus, u.id, u.full_name, nowIso, assigned, nowIso, id);
    await notifyUser(
        freelancerId,
        assigned > 0 ? 'Additional Leads Assigned' : 'Lead Request Approved',
        assigned > 0
            ? `${assigned} additional lead${assigned > 1 ? 's' : ''} assigned by ${u.full_name}.`
            : `Your request was approved by ${u.full_name}, but no unassigned leads are currently available.`,
        null
    );
    await writeAuditLog(
        u,
        'LEAD_REQUEST_APPROVED',
        'lead_request',
        id,
        { freelancer_id: request.freelancer_id, assigned_count: assigned }
    );
    res.json({ ok: true, status: finalStatus, assignedCount: assigned });
});
app.post('/api/leads/:id/transfer', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    const leadId = String(req.params.id);
    const toTeamId = String(req.body?.toTeamId || '');
    const note = String(req.body?.note || '').trim();
    const lead = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId);
    const targetTeam = await db.prepare('SELECT * FROM teams WHERE id = ? AND is_active = 1').get(toTeamId);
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
    const pending = await db.prepare("SELECT id FROM lead_transfers WHERE lead_id = ? AND status = 'pending' LIMIT 1").get(leadId);
    if (pending) {
        res.status(409).json({ error: 'A transfer request is already pending for this candidate' });
        return;
    }
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    await db.prepare(`
    INSERT INTO lead_transfers (id, lead_id, from_user_id, from_user_name, to_team_id, note, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, leadId, u.id, u.full_name, toTeamId, note, nowIso, nowIso);
    if (!lead.referred_by) {
        await db.prepare('UPDATE candidate_leads SET referred_by = ? WHERE id = ?').run(u.id, leadId);
    }
    const targetLeads = await db.prepare(`
      SELECT p.id
      FROM team_lead_assignments tla
      JOIN profiles p ON p.id = tla.lead_id
      WHERE tla.team_id = ? AND p.role = 'team_lead' AND p.is_active = 1
    `).all(toTeamId);
    for (const targetLead of targetLeads) {
        await notifyUser(
            String(targetLead.id),
            'Candidate Transfer Request',
            `${u.full_name} wants to transfer ${String(lead.full_name)} to ${String(targetTeam.name)}.`,
            leadId
        );
    }
    await writeAuditLog(
        u,
        'LEAD_TRANSFER_REQUESTED',
        'candidate_lead',
        leadId,
        { to_team_id: toTeamId }
    );
    res.status(201).json({ id });
});
app.get('/api/lead-transfers', requireAuth, async (req, res) => {
    const u = req.user;
    const owned = u.role === 'team_lead' ? await getLeadTeamIdsForLead(u.id) : [];
    const rows = await db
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
        .all();
    const filtered = rows.filter((r) => {
        if (u.role === 'admin')
            return true;
        if (u.role === 'recruiter')
            return String(r.from_user_id) === u.id;
        return owned.includes(String(r.to_team_id)) || owned.includes(String(r.from_team_id || ''));
    });
    res.json(filtered.map((r) => u.role === 'recruiter' ? { ...r, lead_phone: MASKED_CONTACT } : r));
});
app.patch('/api/lead-transfers/:id/decision', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const id = String(req.params.id);
    const transfer = await db.prepare('SELECT * FROM lead_transfers WHERE id = ?').get(id);
    if (!transfer) {
        res.status(404).json({ error: 'Transfer request not found' });
        return;
    }
    if (transfer.status !== 'pending') {
        res.status(409).json({ error: 'Transfer already decided' });
        return;
    }
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (!owned.includes(String(transfer.to_team_id))) {
            res.status(403).json({ error: 'Only the destination team lead can approve this transfer' });
            return;
        }
    }
    const decision = String(req.body?.decision || '');
    const nowIso = new Date().toISOString();
    if (decision === 'reject') {
        await db.prepare(`UPDATE lead_transfers SET status = 'rejected', decided_by = ?, decided_by_name = ?, decided_at = ?, updated_at = ? WHERE id = ?`).run(u.id, u.full_name, nowIso, nowIso, id);
        await notifyUser(
            String(transfer.from_user_id),
            'Transfer Rejected',
            `Your transfer request for lead ${String(transfer.lead_id)} was rejected by ${u.full_name}.`,
            String(transfer.lead_id)
        );
        res.json({ ok: true, status: 'rejected' });
        return;
    }
    if (decision !== 'approve') {
        res.status(400).json({ error: 'Decision must be approve or reject' });
        return;
    }
    const team = await db.prepare('SELECT client_id, job_opening_id, name FROM teams WHERE id = ?').get(String(transfer.to_team_id));
    const lead = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(String(transfer.lead_id));
    if (!team || !lead) {
        res.status(404).json({ error: 'Lead or team no longer exists' });
        return;
    }
    await db.exec('BEGIN');
    try {
        await db.prepare(`
      UPDATE candidate_leads
      SET team_id = ?, client_id = ?, job_opening_id = ?, assigned_to = NULL, assigned_at = NULL,
          is_shared_pool = 0, lead_kind = 'cross_team', classification = 'unclassified', status = 'New Lead',
          pending_since = NULL, processed_at = NULL, batch_number = 0, batch_unlocked = 0, updated_at = ?
      WHERE id = ?
    `).run(
            String(transfer.to_team_id),
            team.client_id,
            team.job_opening_id,
            nowIso,
            String(transfer.lead_id)
        );
        await db.prepare(`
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
        await db.prepare(`UPDATE lead_transfers SET status = 'approved', decided_by = ?, decided_by_name = ?, decided_at = ?, updated_at = ? WHERE id = ?`).run(u.id, u.full_name, nowIso, nowIso, id);
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    await notifyUser(
        String(transfer.from_user_id),
        'Transfer Approved',
        `Your transfer request was approved. The candidate is now in ${team.name}'s queue.`,
        String(transfer.lead_id)
    );
    if (team.client_id) {
        await db.prepare('UPDATE teams SET job_opening_id = COALESCE(job_opening_id, ?) WHERE id = ?').run(team.job_opening_id, String(transfer.to_team_id));
    }
    await writeAuditLog(
        u,
        'LEAD_TRANSFER_APPROVED',
        'candidate_lead',
        String(transfer.lead_id),
        { to_team_id: transfer.to_team_id }
    );
    res.json({ ok: true, status: 'approved' });
});
app.get('/api/settings', requireAuth, async (_req, res) => {
    res.json(await getSettings());
});
app.patch('/api/settings', requireAuth, requireRole('admin'), async (req, res) => {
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
        'withdrawal_lock_days',
        'tds_percent',
        'platform_fee_percent',
    ]);
    const body = req.body || {};
    const stmt = db.prepare(`
    INSERT INTO portal_settings (\`key\`, value, updated_by, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP(3))
    ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)
  `);
    const changes = {};
    for (const [key, value] of Object.entries(body)) {
        if (!allowed.has(key))
            continue;
        const clean = String(value);
        await stmt.run(key, clean, req.user.id);
        changes[key] = clean;
    }
    await writeAuditLog(req.user, 'SETTINGS_UPDATED', 'portal_settings', 'incentives', changes);
    res.json({ ok: true, settings: await getSettings() });
});
app.get('/api/leads/:id/details', requireAuth, async (req, res) => {
    const u = req.user;
    const leadId = String(req.params.id);
    const detailsSelectSql = LEAD_SELECT_SQL.replace(
        'SELECT cl.*',
        `SELECT cl.*,
         (SELECT h.old_status
          FROM lead_status_history h
          WHERE h.lead_id = cl.id AND h.new_status = 'Shared Pool'
          ORDER BY h.changed_at DESC
          LIMIT 1) AS original_recruiter_status`
    );
    const row = await db
        .prepare(`${detailsSelectSql} WHERE cl.id = ?`)
        .get(leadId);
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
        const owned = await getLeadTeamIdsForLead(u.id);
        const assigneeTeam = row.assigned_to
            ? (await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(row.assigned_to)))?.team_id
            : null;
        const visible = (row.team_id && owned.includes(String(row.team_id))) ||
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
        const fbJob = await db
            .prepare(`
        SELECT title, description, city, department, salary_range, min_education, required_languages,
               positions_total, positions_filled
        FROM job_openings
        WHERE status = 'open' AND (client_id = ? OR id = (SELECT job_opening_id FROM teams WHERE id = ?))
        ORDER BY COALESCE(is_priority, 0) DESC, created_at DESC LIMIT 1
      `)
            .get(clientId, teamId);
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
    const history = await db
        .prepare('SELECT * FROM lead_status_history WHERE lead_id = ? ORDER BY changed_at DESC')
        .all(leadId);
    const remarks = await db
        .prepare('SELECT * FROM lead_remarks WHERE lead_id = ? ORDER BY created_at DESC')
        .all(leadId);
    const followUps = await db
        .prepare('SELECT * FROM follow_ups WHERE lead_id = ? ORDER BY scheduled_at DESC')
        .all(leadId);
    res.json({
        lead: u.role === 'recruiter' ? maskLeadContact(enrichLeadRow(row)) : enrichLeadRow(row),
        history,
        remarks,
        followUps: followUps.map((f) => ({
            ...f,
            is_completed: Boolean(f.is_completed),
        })),
    });
});
app.post('/api/leads/check-duplicates', requireAuth, requireRole('admin', 'team_lead', 'recruiter'), async (req, res) => {
    const phones = Array.isArray(req.body?.phones) ? req.body.phones.map(String) : [];
    const normalizedList = Array.from(new Set(phones.map(normalizePhone).filter(Boolean)));
    if (normalizedList.length === 0) {
        res.json([]);
        return;
    }
    const placeholders = normalizedList.map(() => '?').join(',');
    const existing = await db
        .prepare(`SELECT id as existing_lead_id, full_name as existing_name, normalized_phone, assigned_to as existing_assigned_to FROM candidate_leads WHERE normalized_phone IN (${placeholders})`)
        .all(...normalizedList);
    res.json(existing);
});
app.post('/api/leads/bulk-import', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const sourceBatch = String(req.body?.sourceBatch || `Upload ${new Date().toISOString().slice(0, 10)}`);
    let teamId = req.body?.teamId ? String(req.body.teamId) : u.team_id;
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (!teamId || !owned.includes(teamId)) {
            teamId = owned[0] || null;
        }
    }
    if (!teamId) {
        res.status(400).json({ error: 'Target team is required for lead import' });
        return;
    }
    const teamRow = await db.prepare('SELECT client_id, job_opening_id FROM teams WHERE id = ?').get(teamId);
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
    const insertedIds = [];
    const duplicateDetails = [];
    const seenInBatch = new Set();
    await db.exec('BEGIN');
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
            const existing = await findDup.get(norm);
            if (existing) {
                duplicateCount++;
                duplicateDetails.push({ phone, full_name: fullName, existing_name: existing.full_name });
                continue;
            }
            seenInBatch.add(norm);
            const id = crypto.randomUUID();
            await insertLead.run(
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
            await insertHist.run(crypto.randomUUID(), id, `Imported via ${sourceBatch}`, u.id, u.full_name);
            insertedIds.push(id);
            insertedCount++;
        }
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    await writeAuditLog(u, 'LEADS_BULK_IMPORTED', 'team', teamId, {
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
// ======================== CENTRAL POOLS ========================
// ---- Recruiter Pool: active freelancers available for TL allocation ----
app.get('/api/pool/recruiters', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const rows = await db
        .prepare(`
      SELECT p.id, p.full_name, p.email, p.phone, p.languages, p.city, p.region, p.team_id, p.job_opening_id, p.is_active, p.created_at,
             t.name as team_name, j.title as job_title
      FROM profiles p
      LEFT JOIN teams t ON t.id = p.team_id
      LEFT JOIN job_openings j ON j.id = COALESCE(p.job_opening_id, t.job_opening_id)
      WHERE p.role = 'recruiter'
      ORDER BY p.is_active DESC, p.full_name
    `)
        .all();
    const ownTeamIds = u.role === 'team_lead' ? await getLeadTeamIdsForLead(u.id) : [];
    const visibleRows = u.role === 'team_lead'
        ? rows.filter((r) => !r.team_id || ownTeamIds.includes(String(r.team_id)))
        : rows;
    res.json(visibleRows.map((r) => ({
        id: String(r.id),
        full_name: String(r.full_name),
        email: String(r.email),
        phone: String(r.phone || ''),
        languages: parseJsonArray(r.languages),
        city: String(r.city || ''),
        region: String(r.region || ''),
        team_id: r.team_id ? String(r.team_id) : null,
        team_name: r.team_name ? String(r.team_name) : null,
        job_title: r.job_title ? String(r.job_title) : null,
        job_opening_id: r.job_opening_id ? String(r.job_opening_id) : null,
        is_active: Boolean(r.is_active),
        in_pool: !r.team_id,
        is_mine: Boolean(r.team_id && ownTeamIds.includes(String(r.team_id))),
    })));
});
app.get('/api/pool/recruiters/request-counts', requireAuth, requireRole('team_lead'), async (req, res) => {
    const ownedTeamIds = await getLeadTeamIdsForLead(req.user.id);
    if (ownedTeamIds.length === 0) {
        res.json([]);
        return;
    }
    const placeholders = ownedTeamIds.map(() => '?').join(',');
    const rows = await db.prepare(`
    SELECT r.team_id, r.job_opening_id,
           r.requested_count AS requested,
           (
             SELECT COUNT(*) FROM profiles p
             WHERE p.role = 'recruiter' AND p.is_active = 1
               AND p.team_id = r.team_id AND p.job_opening_id = r.job_opening_id
           ) AS assigned
    FROM recruiter_pool_requests r
    WHERE r.team_id IN (${placeholders})
  `).all(...ownedTeamIds);
    res.json(rows.map((row) => ({
        team_id: String(row.team_id),
        job_opening_id: String(row.job_opening_id),
        requested: Number(row.requested),
        assigned: Number(row.assigned),
        waiting: Math.max(0, Number(row.requested) - Number(row.assigned)),
    })));
});
// TL sets the target recruiter count for a JD; unfilled requests remain queued.
app.post('/api/pool/recruiters/request', requireAuth, requireRole('team_lead'), async (req, res) => {
    const u = req.user;
    const jobOpeningId = String(req.body?.job_opening_id || '');
    const requestedTeamId = String(req.body?.team_id || '');
    const count = Number(req.body?.count);
    if (!jobOpeningId || !requestedTeamId || !Number.isInteger(count) || count < 1 || count > 500) {
        res.status(400).json({ error: 'Choose an open JD and enter a target of 1 to 500 recruiters.' });
        return;
    }
    const team = (await getActiveLeadTeamScopes(u.id)).find((candidate) => candidate.id === requestedTeamId);
    const job = await db.prepare("SELECT id, client_id, job_code FROM job_openings WHERE id = ? AND status = 'open'")
        .get(jobOpeningId);
    if (!team || !job || !isJobAssignableToLeadTeam(job, team)) {
        res.status(404).json({ error: 'That open JD and client team are not available to you.' });
        return;
    }
    const jd = await db.prepare(`
    SELECT id as job_id, job_code, title as job_title, city, required_languages
    FROM job_openings WHERE id = ? AND status = 'open'
  `).get(jobOpeningId);
    if (!jd) {
        res.status(404).json({ error: 'That open JD is no longer available.' });
        return;
    }
    const jdForAssignment = { ...jd, team_id: team.id, team_name: team.name || team.id };
    const requiredLanguages = parseJsonArray(jd.required_languages);
    await db.prepare(`
    INSERT INTO recruiter_pool_requests (id, team_id, job_opening_id, requested_count, requested_by)
    VALUES (?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      requested_count = VALUES(requested_count),
      requested_by = VALUES(requested_by),
      updated_at = CURRENT_TIMESTAMP(3)
  `).run(crypto.randomUUID(), team.id, jd.job_id, count, u.id);
    const assignments = await fulfillPendingRecruiterRequests([], {
        teamId: team.id,
        jobOpeningId: jd.job_id,
        maxAssignmentsPerRequest: 1,
    });
    const currentCount = Number((await db.prepare(`
    SELECT COUNT(*) AS count FROM profiles
    WHERE role = 'recruiter' AND is_active = 1 AND team_id = ? AND job_opening_id = ?
  `).get(team.id, jd.job_id)).count);
    const waiting = Math.max(0, count - currentCount);
    await writeAuditLog(u, 'RECRUITER_POOL_REQUEST', 'team', jdForAssignment.team_id, {
        job_opening_id: jdForAssignment.job_id,
        job_code: jdForAssignment.job_code,
        job_title: jdForAssignment.job_title,
        requested: count,
        assigned: currentCount,
        waiting,
        team_name: jdForAssignment.team_name,
        required_languages: requiredLanguages,
    });
    await notifyAdmins(
        'Recruiter Request Update',
        `${u.full_name} set a target of ${count} recruiter${count === 1 ? '' : 's'} for ${jdForAssignment.job_title} (Job ID: ${jdForAssignment.job_code || '—'}) on ${jdForAssignment.team_name}; ${currentCount} assigned, ${waiting} waiting. Matching recruiters will be assigned automatically as they become available. Required languages: ${requiredLanguages.length ? requiredLanguages.join(', ') : 'Any'}.`
    );
    res.json({
        requested: count,
        assigned: currentCount,
        assigned_this_request: assignments.filter((assignment) =>
            String(assignment.teamId) === String(team.id) &&
            String(assignment.jobOpeningId) === String(jd.job_id)
        ).length,
        shortfall: waiting,
        job_opening_id: jdForAssignment.job_id,
        job_title: jdForAssignment.job_title,
        assignments: assignments.map((assignment) => ({
            recruiter_id: assignment.recruiterId,
            team_id: assignment.teamId,
            job_opening_id: assignment.jobOpeningId,
            team_name: assignment.teamName,
            recruiter_name: assignment.recruiterName,
            job_title: assignment.jobTitle,
        })),
        message: waiting > 0 ? `${waiting} recruiter${waiting === 1 ? ' is' : 's are'} queued and will be assigned automatically when available.` : undefined,
    });
});
app.post('/api/pool/recruiters/reassign', requireAuth, requireRole('team_lead'), async (req, res) => {
    const u = req.user;
    const recruiterId = String(req.body?.recruiterId || '');
    const jobOpeningId = String(req.body?.job_opening_id || '');
    const requestedTeamId = String(req.body?.team_id || '');
    if (!recruiterId || !jobOpeningId || !requestedTeamId) {
        res.status(400).json({ error: 'Choose a recruiter, an open JD, and a client team.' });
        return;
    }
    const ownedTeams = await getActiveLeadTeamScopes(u.id);
    const recruiter = await db.prepare("SELECT id, full_name, team_id, job_opening_id, languages, is_active FROM profiles WHERE id = ? AND role = 'recruiter'")
        .get(recruiterId);
    if (!recruiter) {
        res.status(404).json({ error: 'Recruiter not found.' });
        return;
    }
    if (!recruiter.team_id || !ownedTeams.some((team) => team.id === recruiter.team_id)) {
        res.status(403).json({ error: 'You can only move recruiters assigned to your teams.' });
        return;
    }
    const team = ownedTeams.find((candidate) => candidate.id === requestedTeamId);
    const job = await db.prepare("SELECT id, client_id, job_code, title, required_languages FROM job_openings WHERE id = ? AND status = 'open'")
        .get(jobOpeningId);
    if (!team || !job || !isJobAssignableToLeadTeam(job, team)) {
        res.status(404).json({ error: 'That open JD and client team are not available to you.' });
        return;
    }
    const requiredLanguages = parseJsonArray(job.required_languages);
    if (!recruiterMatchesJob({ languages: parseJsonArray(recruiter.languages) }, { required_languages: requiredLanguages })) {
        res.status(409).json({
            error: `This recruiter does not match the selected JD's required languages (${requiredLanguages.join(', ')}).`,
        });
        return;
    }
    if (recruiter.job_opening_id === job.id && recruiter.team_id === team.id) {
        res.status(409).json({ error: 'This recruiter is already assigned to that JD and team.' });
        return;
    }
    const previousTeamId = recruiter.team_id ? String(recruiter.team_id) : null;
    const previousJobOpeningId = recruiter.job_opening_id ? String(recruiter.job_opening_id) : null;
    const nowIso = new Date().toISOString();
    let sourceRequestTarget = 0;
    await db.exec('BEGIN');
    try {
        await db.prepare('UPDATE profiles SET team_id = ?, job_opening_id = ?, updated_at = ? WHERE id = ?')
            .run(team.id, job.id, nowIso, recruiter.id);
        if (previousTeamId && previousJobOpeningId) {
            sourceRequestTarget = recruiter.is_active
                ? await decreaseRecruiterPoolTarget(previousTeamId, previousJobOpeningId)
                : await getRecruiterPoolTarget(previousTeamId, previousJobOpeningId);
        }
        await db.exec('COMMIT');
    }
    catch (error) {
        await db.exec('ROLLBACK');
        throw error;
    }
    const fromJob = recruiter.job_opening_id
        ? await db.prepare('SELECT job_code, title FROM job_openings WHERE id = ?').get(recruiter.job_opening_id)
        : undefined;
    await writeAuditLog(u, 'RECRUITER_REASSIGNED_TO_JD', 'profile', recruiter.id, {
        recruiter_name: recruiter.full_name,
        from_team_id: recruiter.team_id,
        from_job_opening_id: recruiter.job_opening_id,
        from_job_code: fromJob?.job_code || null,
        to_team_id: team.id,
        to_job_opening_id: job.id,
        to_job_code: job.job_code,
    });
    await notifyUser(
        recruiter.id,
        'Reassigned to a New JD',
        `${u.full_name} assigned you to ${job.title} (Job ID: ${job.job_code || '—'}) on ${team.name}. Your previously assigned leads remain in your worklist.`,
        null
    );
    await notifyAdmins(
        'Recruiter Reassigned to JD',
        `${u.full_name} moved ${recruiter.full_name} to ${job.title} (Job ID: ${job.job_code || '—'}) on ${team.name}.`
    );
    res.json({
        ok: true,
        recruiter_id: recruiter.id,
        job_opening_id: job.id,
        job_title: job.title,
        job_code: job.job_code,
        source_request_target: sourceRequestTarget,
    });
});
// Release a recruiter back to the pool (admin: anyone; TL: only own team's recruiters)
app.post('/api/pool/recruiters/release', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const recruiterId = String(req.body?.recruiterId || '');
    const rec = await db.prepare("SELECT * FROM profiles WHERE id = ? AND role = 'recruiter'").get(recruiterId);
    if (!rec) {
        res.status(404).json({ error: 'Recruiter not found' });
        return;
    }
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (!rec.team_id || !owned.includes(String(rec.team_id))) {
            res.status(403).json({ error: 'You can only release recruiters from your own teams' });
            return;
        }
    }
    const previousTeamId = rec.team_id ? String(rec.team_id) : null;
    const previousJobOpeningId = rec.job_opening_id ? String(rec.job_opening_id) : null;
    let sourceRequestTarget = 0;
    await db.exec('BEGIN');
    try {
        await db.prepare('UPDATE profiles SET team_id = NULL, job_opening_id = NULL, updated_at = ? WHERE id = ?')
            .run(new Date().toISOString(), recruiterId);
        if (previousTeamId && previousJobOpeningId) {
            sourceRequestTarget = rec.is_active
                ? await decreaseRecruiterPoolTarget(previousTeamId, previousJobOpeningId)
                : await getRecruiterPoolTarget(previousTeamId, previousJobOpeningId);
        }
        await db.exec('COMMIT');
    }
    catch (error) {
        await db.exec('ROLLBACK');
        throw error;
    }
    await notifyUser(
        recruiterId,
        'Released to Pool',
        `${u.full_name} released you back to the recruiter pool.`,
        null
    );
    await writeAuditLog(u, 'RECRUITER_POOL_RELEASE', 'profile', recruiterId, {
        name: rec.full_name,
        from_team_id: rec.team_id ? String(rec.team_id) : null,
        from_job_opening_id: rec.job_opening_id ? String(rec.job_opening_id) : null,
    });
    await notifyAdmins(
        'Recruiter Released to Pool',
        `${u.full_name} released ${String(rec.full_name)} back to the recruiter pool.`
    );
    if (rec.is_active) {
        await fulfillPendingRecruiterRequests([recruiterId]);
    }
    res.json({ ok: true, source_request_target: sourceRequestTarget });
});
// ---- Candidate Pool: centrally uploaded, unassigned leads ----
app.get('/api/pool/candidates', requireAuth, requireRole('admin'), async (req, res) => {
    const { language, city, region, search } = req.query;
    const conditions = ['cl.is_central_pool = 1', 'cl.assigned_to IS NULL', 'COALESCE(cl.do_not_contact, 0) = 0'];
    const params = [];
    if (language) {
        conditions.push('cl.preferred_language = ?');
        params.push(String(language));
    }
    if (city) {
        conditions.push('cl.city = ?');
        params.push(String(city));
    }
    if (region) {
        conditions.push('cl.region = ?');
        params.push(String(region));
    }
    if (search) {
        conditions.push('(cl.full_name LIKE ? OR cl.phone LIKE ? OR cl.city LIKE ?)');
        const s = `%${String(search)}%`;
        params.push(s, s, s);
    }
    const rows = await db
        .prepare(`${LEAD_SELECT_SQL} WHERE ${conditions.join(' AND ')} ORDER BY cl.created_at ASC`)
        .all(...params);
    res.json(rows.map((r) => enrichLeadRow(r)));
});
app.post('/api/pool/candidates/upload', requireAuth, requireRole('admin'), async (req, res) => {
    const u = req.user;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const sourceBatch = String(req.body?.sourceBatch || `Central Pool ${new Date().toISOString().slice(0, 10)}`);
    const consentGiven = req.body?.consentGiven === true || req.body?.consent_given === true ? 1 : 0;
    if (consentGiven !== 1) {
        res.status(400).json({ error: 'Confirm candidate consent before adding leads to the recruiter pool' });
        return;
    }
    if (rows.length === 0) {
        res.status(400).json({ error: 'No candidate rows provided' });
        return;
    }
    if (rows.length > 5000) {
        res.status(413).json({ error: 'Candidate pool uploads are limited to 5,000 rows per request' });
        return;
    }
    const insertLead = db.prepare(`
    INSERT INTO candidate_leads (
      id, external_candidate_id, ai_call_details, full_name, phone, normalized_phone, email, education, experience,
      city, preferred_language, occupation, job_preference, region, consent_given, status, slot, classification,
      team_id, client_id, job_opening_id, assigned_to, source_batch, lead_kind, is_central_pool, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'New Lead', 'unclassified', 'unclassified', NULL, ?, ?, NULL, ?, 'team', 1, ?)
  `);
    const insertHist = db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, NULL, 'New Lead', ?, ?, ?)
  `);
    const findDup = db.prepare('SELECT id, full_name FROM candidate_leads WHERE normalized_phone = ?');
    const findJob = db.prepare('SELECT id, client_id, status FROM job_openings WHERE upper(job_code) = ?');
    let insertedCount = 0, duplicateCount = 0, invalidCount = 0;
    const duplicateDetails = [];
    const invalidDetails = [];
    const seenInBatch = new Set();
    await db.exec('BEGIN');
    try {
        for (const raw of rows) {
            const candidateId = String(raw.external_candidate_id || '').trim();
            const jobCode = String(raw.job_code || '').trim().toUpperCase();
            const fullName = String(raw.full_name || '').trim();
            const phone = String(raw.phone || '').trim();
            const norm = normalizePhone(phone);
            const education = String(raw.education || '').trim();
            const invalidReason = !jobCode
                ? 'Job ID is required'
                : !fullName || norm.length < 7
                    ? 'Candidate name and a valid phone number are required'
                    : '';
            if (invalidReason) {
                invalidCount++;
                invalidDetails.push({ candidate_id: candidateId, job_id: jobCode, reason: invalidReason });
                continue;
            }
            const mappedJob = await findJob.get(jobCode);
            if (!mappedJob || mappedJob.status !== 'open') {
                invalidCount++;
                invalidDetails.push({
                    candidate_id: candidateId,
                    job_id: jobCode,
                    reason: mappedJob ? 'Mapped job is not open' : 'Job ID does not match an open job',
                });
                continue;
            }
            if (seenInBatch.has(norm)) {
                duplicateCount++;
                duplicateDetails.push({ phone, full_name: fullName, existing_name: 'Duplicate within file' });
                continue;
            }
            const existing = await findDup.get(norm);
            if (existing) {
                duplicateCount++;
                duplicateDetails.push({ phone, full_name: fullName, existing_name: existing.full_name });
                continue;
            }
            seenInBatch.add(norm);
            const id = crypto.randomUUID();
            const callDetails = raw.ai_call_details && typeof raw.ai_call_details === 'object' && !Array.isArray(raw.ai_call_details)
                ? JSON.stringify(raw.ai_call_details)
                : '{}';
            await insertLead.run(
                id,
                candidateId,
                callDetails,
                fullName,
                phone,
                norm,
                String(raw.email || '').trim().slice(0, 120),
                education,
                String(raw.experience || '').trim().slice(0, 120),
                String(raw.city || '').trim(),
                String(raw.preferred_language || '').trim(),
                String(raw.occupation || '').trim().slice(0, 120),
                '',
                String(raw.area || raw.region || '').trim(),
                consentGiven,
                mappedJob.client_id,
                mappedJob.id,
                sourceBatch,
                u.id
            );
            await insertHist.run(
                crypto.randomUUID(),
                id,
                `Uploaded to central candidate pool via ${sourceBatch}`,
                u.id,
                u.full_name
            );
            insertedCount++;
        }
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    await writeAuditLog(
        u,
        'CENTRAL_POOL_UPLOAD',
        'candidate_leads',
        'bulk',
        { inserted: insertedCount, duplicates: duplicateCount, invalid: invalidCount }
    );
    res.status(201).json({ insertedCount, duplicateCount, invalidCount, duplicateDetails, invalidDetails });
});
app.delete('/api/pool/candidates/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const id = String(req.params.id);
    const lead = await db.prepare('SELECT id, is_central_pool, assigned_to FROM candidate_leads WHERE id = ?').get(id);
    if (!lead || !lead.is_central_pool) {
        res.status(404).json({ error: 'Central pool candidate not found' });
        return;
    }
    if (lead.assigned_to) {
        res.status(409).json({ error: 'Candidate is already assigned — cannot delete from pool' });
        return;
    }
    await db.prepare('DELETE FROM candidate_leads WHERE id = ?').run(id);
    res.json({ ok: true });
});
// ---- Recruiter self-service: request next batch of 5 from the central candidate pool ----
app.post('/api/leads/request-batch', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    // Recruiters can only pull leads after a Team Lead assigns them to a team/JD
    if (!u.team_id) {
        res.status(403).json({ error: 'You are in the recruiter pool — wait for a Team Lead to assign you to a JD first.' });
        return;
    }
    // Must finish the current batch — give an outcome/remark on every lead —
    // before pulling the next one.
    const unfinished = await db
        .prepare(`SELECT COUNT(*) as cnt FROM candidate_leads
      WHERE assigned_to = ?
        AND COALESCE(lead_kind, 'team') != 'shared_pool'
        AND COALESCE(lead_kind, '') != 'self_referral'
        AND COALESCE(slot, '') != 'slot3_referral'
        AND (referred_by IS NULL OR referred_by != ?)
        AND classification = 'unclassified'
        AND status IN ('New Lead', 'Contacted')`)
        .get(u.id, u.id);
    if (Number(unfinished.cnt) > 0) {
        res.status(409).json({ error: `Finish your current batch first — give an outcome for all ${unfinished.cnt} remaining lead(s), then request the next batch.` });
        return;
    }
    const userLanguages = parseJsonArray(u.languages).map((l) => l.toLowerCase());
    const team = u.team_id
        ? await db.prepare('SELECT client_id, job_opening_id, carryover_days FROM teams WHERE id = ?').get(u.team_id)
        : undefined;
    const pinnedJobId = (await db.prepare('SELECT job_opening_id FROM profiles WHERE id = ?').get(u.id))?.job_opening_id || null;
    const effectiveJobId = pinnedJobId || team?.job_opening_id || null;
    if (!effectiveJobId) {
        res.status(409).json({ error: 'You do not have an open job assigned. Ask your Team Lead to assign you to an open JD before requesting leads.' });
        return;
    }
    const assignedJob = await db
        .prepare("SELECT id, min_education, status FROM job_openings WHERE id = ?")
        .get(effectiveJobId);
    if (!assignedJob || assignedJob.status !== 'open') {
        res.status(409).json({ error: 'Your assigned job is not open. Ask your Team Lead to assign you to an open JD before requesting leads.' });
        return;
    }
    // Fresh batch limits are tracked separately for each recruiter/JD assignment.
    const priorBatches = await db
        .prepare(`SELECT COUNT(DISTINCT pool_batch_seq) as cnt FROM candidate_leads
      WHERE assigned_to = ? AND pool_batch_seq > 0
        AND COALESCE(team_id, '') = COALESCE(?, '')
        AND job_opening_id = ?`)
        .get(u.id, u.team_id, effectiveJobId);
    const selfBatchSeq = Number(priorBatches.cnt) + 1;
    if (selfBatchSeq > 2) {
        res.status(409).json({ error: 'You have already used your 2 lead batches for this JD — ask your Team Lead for more leads.' });
        return;
    }
    if (educationRank(assignedJob.min_education) === null) {
        res.status(409).json({ error: `The JD minimum education "${assignedJob.min_education}" is not recognized. Ask your Team Lead to correct the job requirement.` });
        return;
    }
    const availableCandidates = await db
        .prepare(`SELECT * FROM candidate_leads
      WHERE is_central_pool = 1 AND assigned_to IS NULL AND COALESCE(do_not_contact, 0) = 0
        AND COALESCE(consent_given, 0) = 1
        AND status NOT IN ('Joined', 'Selected', 'Offer Released', 'Rejected', 'Not Interested')
      ORDER BY created_at ASC`)
        .all();
    const candidates = filterCandidatesForJob(availableCandidates, effectiveJobId).filter((candidate) => {
        const candidateEducation = String(candidate.education || '').trim();
        return candidateMeetsMinimumForPool(candidateEducation, assignedJob.min_education, Boolean(candidate.job_opening_id));
    });
    if (candidates.length === 0) {
        res.status(404).json({
            error: 'No unassigned, consented candidates mapped to your Job ID are available.',
        });
        return;
    }
    const langCompatible = userLanguages.length === 0
        ? candidates
        : candidates.filter((c) => userLanguages.includes(String(c.preferred_language || 'english').toLowerCase()));
    const picked = (langCompatible.length > 0 ? langCompatible : candidates).slice(0, await batchSize());
    if (picked.length === 0) {
        res.status(404).json({ error: 'No candidates available in the central pool right now.' });
        return;
    }
    const nowIso = new Date().toISOString();
    const carryDays = Number(team?.carryover_days || 2);
    const expiresIso = new Date(Date.now() + carryDays * 24 * 60 * 60 * 1000).toISOString();
    const assign = db.prepare(`
    UPDATE candidate_leads
    SET assigned_to = ?, team_id = ?, client_id = ?, job_opening_id = ?,
        assigned_at = ?, carryover_expires_at = ?, pool_batch_seq = ?, updated_at = ?
    WHERE id = ? AND assigned_to IS NULL
  `);
    const hist = db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name)
    VALUES (?, ?, NULL, 'New Lead', ?, ?, ?)
  `);
    const assignedIds = [];
    await db.exec('BEGIN');
    try {
        for (const c of picked) {
            const id = String(c.id);
            const info = await assign.run(
                u.id,
                u.team_id || null,
                team?.client_id || null,
                effectiveJobId,
                nowIso,
                expiresIso,
                selfBatchSeq,
                nowIso,
                id
            );
            if (Number(info.changes) === 0)
                continue; // lost race — already taken
            await hist.run(
                crypto.randomUUID(),
                id,
                'Assigned from central candidate pool (self-requested batch)',
                u.id,
                u.full_name
            );
            assignedIds.push(id);
        }
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    if (assignedIds.length === 0) {
        res.status(409).json({ error: 'Candidates were just taken by another recruiter — try again.' });
        return;
    }
    await recomputeFreelancerBatches(u.id);
    await writeAuditLog(
        u,
        'POOL_BATCH_REQUEST',
        'candidate_lead',
        'bulk',
        { assigned: assignedIds.length }
    );
    const batchLeads = await db.prepare(`${LEAD_SELECT_SQL} WHERE cl.id IN (${assignedIds.map(() => '?').join(',')})`).all(...assignedIds);
    res.json({
        assigned: assignedIds.length,
        requested: await batchSize(),
        shortfall: await batchSize() - assignedIds.length,
        leads: batchLeads.map((r) => maskLeadContact(enrichLeadRow(r))),
    });
});
// Language-Compatible Equal Auto-Distribution (respecting 10/day quota & setting 2-day carryover)
// Manual Assign / Reassign
app.post('/api/leads/assign', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const leadIds = Array.isArray(req.body?.leadIds) ? req.body.leadIds.map(String) : [];
    const recruiterId = String(req.body?.recruiterId || '');
    if (leadIds.length === 0 || !recruiterId) {
        res.status(400).json({ error: 'Lead IDs and target recruiter are required' });
        return;
    }
    const targetRec = await db.prepare("SELECT * FROM profiles WHERE id = ? AND role = 'recruiter' AND is_active = 1").get(recruiterId);
    if (!targetRec) {
        res.status(400).json({ error: 'Target recruiter not found or inactive' });
        return;
    }
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (!targetRec.team_id || !owned.includes(String(targetRec.team_id))) {
            res.status(403).json({ error: 'Cannot assign leads to a recruiter outside your team' });
            return;
        }
    }
    const ph = leadIds.map(() => '?').join(',');
    const existingLeads = await db.prepare(`SELECT id, team_id, assigned_to, full_name FROM candidate_leads WHERE id IN (${ph})`).all(...leadIds);
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        for (const l of existingLeads) {
            if (!l.team_id || !owned.includes(l.team_id)) {
                res.status(403).json({ error: 'Cannot reassign leads belonging to another team' });
                return;
            }
        }
    }
    const teamInfo = targetRec.team_id
        ? await db.prepare('SELECT client_id, job_opening_id, carryover_days FROM teams WHERE id = ?').get(String(targetRec.team_id))
        : undefined;
    const carryoverDays = Number(teamInfo?.carryover_days || 2);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + carryoverDays * 24 * 60 * 60 * 1000).toISOString();
    let updated = 0;
    const assignedIds = [];
    const stmt = db.prepare(`
    UPDATE candidate_leads
    SET assigned_to = ?,
        team_id = ?,
        client_id = ?,
        job_opening_id = ?,
        assigned_at = ?,
        carryover_expires_at = ?,
        batch_number = 0,
        batch_unlocked = 0,
        updated_at = ?
    WHERE id = ?
  `);
    const historyStmt = db.prepare(`
    INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
    await db.exec('BEGIN');
    try {
        for (const l of existingLeads) {
            if (l.assigned_to === recruiterId)
                continue;
            const info = await stmt.run(
                recruiterId,
                targetRec.team_id ? String(targetRec.team_id) : null,
                teamInfo?.client_id || null,
                (targetRec.job_opening_id ? String(targetRec.job_opening_id) : null) || teamInfo?.job_opening_id || null,
                nowIso,
                expiresIso,
                nowIso,
                l.id
            );
            if (Number(info.changes) === 0)
                continue;
            await historyStmt.run(
                crypto.randomUUID(),
                l.id,
                null,
                'New Lead',
                `Assigned to ${String(targetRec.full_name)} by ${u.full_name}`,
                u.id,
                u.full_name,
                nowIso
            );
            assignedIds.push(l.id);
            updated++;
        }
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    if (updated > 0) {
        await recomputeFreelancerBatches(recruiterId);
        await db.prepare('INSERT INTO notifications (id, user_id, type, title, message) VALUES (?, ?, ?, ?, ?)').run(
            crypto.randomUUID(),
            recruiterId,
            'lead_assigned',
            `${updated} Lead${updated > 1 ? 's' : ''} Assigned`,
            `${u.full_name} manually assigned ${updated} candidate lead${updated > 1 ? 's' : ''} to you (${carryoverDays}-day window).`
        );
        await writeAuditLog(u, 'LEADS_MANUALLY_ASSIGNED', 'profile', recruiterId, {
            team_id: targetRec.team_id,
            count: updated,
            recruiter_name: targetRec.full_name,
        });
    }
    res.json({ updatedCount: updated });
});
// Update Lead Status + Slot Classification + Mandatory Slot 2 Reason + 30-45 Day Earnings Record
// Maps free-text client feedback statuses (from the client's Excel sheet) to pipeline statuses.
function mapClientFeedbackStatus(raw) {
    const s = raw.trim();
    const lower = s.toLowerCase();
    if (!lower)
        return null;
    if (VALID_STATUSES.has(s))
        return s;
    if (/not\s*selected|not\s*shortlist|reject/.test(lower))
        return 'Rejected';
    if (/not\s*interested|declin|not\s*int/.test(lower))
        return 'Not Interested';
    if (/not\s*reachable|unreachable|no\s*answer/.test(lower))
        return 'Not Reachable';
    if (/interview/.test(lower))
        return 'Interview Scheduled';
    if (/join/.test(lower))
        return 'Joined';
    if (/offer/.test(lower))
        return 'Offer Released';
    if (/submit/.test(lower))
        return 'Submitted to Client';
    if (/shortlist|select/.test(lower))
        return 'Selected';
    if (/follow/.test(lower))
        return 'Follow-up';
    if (/contact/.test(lower))
        return 'Contacted';
    if (/interest/.test(lower))
        return 'Interested';
    if (/new|fresh/.test(lower))
        return 'New Lead';
    return null;
}
// Bulk import of client feedback Excel: updates candidate statuses for leads in the caller's scope.
app.post('/api/leads/import-feedback', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) {
        res.status(400).json({ error: 'No feedback rows provided' });
        return;
    }
    const owned = u.role === 'team_lead' ? await getLeadTeamIdsForLead(u.id) : null;
    const nowIso = new Date().toISOString();
    const lookupLead = async (matchSql, matchParams, jobId) => {
        const conditions = [matchSql];
        const params = [...matchParams];
        if (jobId) {
            conditions.push('(COALESCE(cl.job_opening_id, t.job_opening_id) = ? OR j.job_code = ?)');
            params.push(jobId, jobId);
        }
        if (owned) {
            if (owned.length === 0) {
                conditions.push('1 = 0');
            }
            else {
                const placeholders = owned.map(() => '?').join(',');
                conditions.push(`(cl.team_id IN (${placeholders}) OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${placeholders})))`);
                params.push(...owned, ...owned);
            }
        }
        return db.prepare(`
            SELECT cl.*
            FROM candidate_leads cl
            LEFT JOIN teams t ON t.id = cl.team_id
            LEFT JOIN job_openings j ON j.id = COALESCE(cl.job_opening_id, t.job_opening_id)
            WHERE ${conditions.join(' AND ')}
        `).all(...params);
    };
    const results = { updated: 0, skipped: 0, incentivesCreated: 0, incentivesRemoved: 0, unmatched: [], ambiguous: [], unassignedRecruiters: [] };
    await db.exec('BEGIN');
    try {
        for (const row of rows) {
            const name = String(row.name || '').trim();
            const phone = String(row.phone || '').trim();
            const candidateId = String(row.candidate_id || row.external_candidate_id || '').trim();
            const jobId = String(row.job_id || row.job_code || '').trim();
            const rawStatus = String(row.status || '').trim();
            const remark = String(row.remark || '').trim();
            const label = candidateId && name ? `${candidateId} / ${name}` : candidateId || name || phone || '(blank row)';
            const status = mapClientFeedbackStatus(rawStatus);
            if (!status) {
                results.skipped++;
                continue;
            }
            const norm = normalizePhone(phone);
            let matches = candidateId
                ? await lookupLead('(cl.id = ? OR cl.external_candidate_id = ?)', [candidateId, candidateId], jobId)
                : [];
            if (candidateId && name) {
                const normalizedName = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
                matches = matches.filter((lead) =>
                    String(lead.full_name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase() === normalizedName
                );
            }
            if (!candidateId && norm)
                matches = await lookupLead('cl.normalized_phone = ?', [norm], jobId);
            if (!candidateId && matches.length === 0 && name)
                matches = await lookupLead('lower(cl.full_name) = lower(?)', [name], jobId);
            if (matches.length > 1) {
                results.ambiguous.push(label);
                results.skipped++;
                continue;
            }
            const lead = matches[0];
            if (!lead) {
                results.unmatched.push(label);
                continue;
            }
            const leadId = String(lead.id);
            const oldStatus = String(lead.status || '');
            const note = `Client feedback import: ${rawStatus}${remark ? ` — ${remark}` : ''}`;
            const rejectionReason = status === 'Rejected' ? (remark || 'Rejected via client feedback') : String(lead.rejection_reason || '');
            await db.prepare(`
        UPDATE candidate_leads
        SET status = ?,
            rejection_reason = ?,
            last_remark = ?,
            last_contacted_at = ?,
            joined_company_at = CASE WHEN ? = 'Joined' AND joined_company_at IS NULL THEN ? ELSE joined_company_at END,
            updated_at = ?
        WHERE id = ?
      `).run(status, rejectionReason, note, nowIso, status, nowIso, nowIso, leadId);
            await db.prepare(`
        INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
                crypto.randomUUID(),
                leadId,
                oldStatus,
                status,
                note,
                u.id,
                u.full_name,
                nowIso
            );
            await db.prepare(`
        INSERT INTO lead_remarks (id, lead_id, author_id, author_name, call_outcome, remark, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
                crypto.randomUUID(),
                leadId,
                u.id,
                u.full_name,
                `Client Feedback: ${rawStatus}`,
                remark || note,
                nowIso
            );
            const refreshed = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId);
            if (status === 'Rejected') {
                results.incentivesRemoved += await removeUnpaidConversionIncentives(db, leadId, u.id);
            }
            else if (status === 'Selected' || status === 'Joined') {
                if (!refreshed.assigned_to) {
                    results.unassignedRecruiters.push(label);
                }
                else {
                    results.incentivesCreated += await createConversionEarnings(refreshed, u.id);
                }
            }
            results.updated++;
        }
        await writeAuditLog(u, 'CLIENT_FEEDBACK_IMPORT', 'candidate_leads', 'bulk', {
            updated: results.updated,
            skipped: results.skipped,
            incentive_entries_created: results.incentivesCreated,
            unpaid_incentive_entries_removed: results.incentivesRemoved,
            unmatched: results.unmatched.length,
            ambiguous: results.ambiguous.length,
            unassigned_recruiters: results.unassignedRecruiters.length,
        });
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    res.json(results);
});
// Marks leads as exported/shared with the client so they can be filtered out of My Work.
app.post('/api/leads/mark-exported', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const leadIds = Array.isArray(req.body?.leadIds) ? req.body.leadIds.map(String).slice(0, 500) : [];
    if (leadIds.length === 0) {
        res.status(400).json({ error: 'leadIds is required' });
        return;
    }
    const owned = u.role === 'team_lead' ? await getLeadTeamIdsForLead(u.id) : null;
    const nowIso = new Date().toISOString();
    const placeholders = leadIds.map(() => '?').join(',');
    const scopeSql = owned
        ? `AND (team_id IN (${owned.map(() => '?').join(',')}) OR assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${owned.map(() => '?').join(',')})))`
        : '';
    const scopeParams = owned ? [...owned, ...owned] : [];
    const info = await db
        .prepare(`UPDATE candidate_leads SET client_exported_at = ?, updated_at = ? WHERE id IN (${placeholders}) ${scopeSql}`)
        .run(nowIso, nowIso, ...leadIds, ...scopeParams);
    res.json({ updated: Number(info.changes || 0) });
});
app.patch('/api/leads/:id/status', requireAuth, async (req, res) => {
    const u = req.user;
    const leadId = String(req.params.id);
    const { status, slot, slot2Reason, remark, callOutcome, followUpAt, followUpNote, jobOpeningId, vestingDays, classification, rejectionReason, doNotContact, consentGiven, occupation, jobPreference, region, interviewAt, interviewNote, interviewStatus, } = req.body || {};
    if (!VALID_STATUSES.has(String(status))) {
        res.status(400).json({ error: 'Invalid candidate status' });
        return;
    }
    const VALID_CLASSIFICATIONS = new Set(['unclassified', 'interested', 'pending', 'rejected']);
    if (classification !== undefined && !VALID_CLASSIFICATIONS.has(String(classification))) {
        res.status(400).json({ error: 'Invalid candidate classification' });
        return;
    }
    const lead = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId);
    if (!lead) {
        res.status(404).json({ error: 'Candidate lead not found' });
        return;
    }
    if (!isValidLeadTransition(String(lead.status), String(status), u.role)) {
        res.status(409).json({
            error: `Invalid status transition: ${String(lead.status)} → ${String(status)}`,
        });
        return;
    }
    if (u.role === 'recruiter' && String(lead.assigned_to || '') !== u.id) {
        res.status(403).json({ error: 'Access denied: you can only update leads assigned to you' });
        return;
    }
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        const assigneeTeam = lead.assigned_to
            ? (await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(lead.assigned_to)))?.team_id
            : null;
        const visible = (lead.team_id && owned.includes(String(lead.team_id))) ||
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
    const reqVesting = vestingDays !== undefined ? await retentionDays() : Number(lead.vesting_days_required || await retentionDays());
    const becameProcessed = isLeadProcessed({ ...lead, classification: nextClassification, status });
    const processedAt = becameProcessed ? (lead.processed_at ? String(lead.processed_at) : nowIso) : null;
    const pendingSince = nextClassification === 'pending'
        ? lead.classification === 'pending' && lead.pending_since
            ? String(lead.pending_since)
            : nowIso
        : null;
    let nextClientId = lead.client_id ? String(lead.client_id) : null;
    if (nextJobId) {
        const jRow = await db.prepare('SELECT client_id FROM job_openings WHERE id = ?').get(nextJobId);
        if (jRow)
            nextClientId = jRow.client_id;
    }
    const isSelectedOrJoined = String(status) === 'Joined' || String(status) === 'Selected';
    const joinedCompanyAt = String(status) === 'Joined'
        ? lead.joined_company_at
            ? String(lead.joined_company_at)
            : nowIso
        : lead.joined_company_at
            ? String(lead.joined_company_at)
            : null;
    await db.exec('BEGIN');
    try {
        await db.prepare(`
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
        const statusChanged = String(lead.status) !== String(status) ||
            String(lead.slot || 'unclassified') !== nextSlot ||
            String(lead.classification || 'unclassified') !== nextClassification;
        const hasNote = Boolean(cleanRemark || cleanReason || callOutcome);
        if (statusChanged || hasNote) {
            await db.prepare(`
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
            await db.prepare(`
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
        const isNotInterestedRecycle = String(status) === 'Not Interested' &&
            (u.role !== 'recruiter' || String(lead.assigned_to || '') === u.id);
        if (isNotInterestedRecycle) {
            const poolNote = `Moved to shared pool: marked Not Interested by ${u.full_name}${cleanRemark ? ` — ${cleanRemark}` : ''}`;
            await db.prepare(`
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
            updated_at = CURRENT_TIMESTAMP(3)
        WHERE id = ?
      `).run(cleanRemark || 'Marked Not Interested', u.id, poolNote, leadId);
            await db.prepare(`
        INSERT INTO lead_status_history (id, lead_id, old_status, new_status, remark, changed_by, changed_by_name, changed_at)
        VALUES (?, ?, ?, 'Shared Pool', ?, ?, ?, ?)
      `).run(
                crypto.randomUUID(),
                leadId,
                String(status),
                poolNote,
                u.id,
                u.full_name,
                nowIso
            );
        }
        if (followUpAt) {
            const targetRecruiter = lead.assigned_to ? String(lead.assigned_to) : u.id;
            await db.prepare(`
        INSERT INTO follow_ups (id, lead_id, recruiter_id, scheduled_at, note, is_completed)
        VALUES (?, ?, ?, ?, ?, 0)
      `).run(
                crypto.randomUUID(),
                leadId,
                targetRecruiter,
                String(followUpAt),
                String(followUpNote || cleanRemark || 'Scheduled follow-up call')
            );
            await db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, message, lead_id)
        VALUES (?, ?, 'follow_up', 'Follow-up Scheduled', ?, ?)
      `).run(
                crypto.randomUUID(),
                targetRecruiter,
                `Reminder for ${String(lead.full_name)} at ${new Date(String(followUpAt)).toLocaleString()}`,
                leadId
            );
        }
        // Create or re-anchor incentive installments after the status update.
        if (isSelectedOrJoined && await incentivesEnabled()) {
            const refreshedLead = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId);
            await createConversionEarnings(refreshedLead, u.id);
        }
        if (lead.assigned_to) {
            await recomputeFreelancerBatches(String(lead.assigned_to));
        }
        await writeAuditLog(u, 'LEAD_STATUS_CHANGED', 'candidate_lead', leadId, {
            candidate_name: lead.full_name,
            old_status: lead.status,
            new_status: status,
            classification: nextClassification,
            slot: nextSlot,
            team_id: lead.team_id,
        });
        await db.exec('COMMIT');
    }
    catch (err) {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: err.message });
        return;
    }
    res.json({ ok: true });
});
app.get('/api/leads/:id/resume', requireAuth, async (req, res) => {
    const u = req.user;
    const leadId = String(req.params.id);
    const lead = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId);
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
        const owned = await getLeadTeamIdsForLead(u.id);
        const assigneeTeam = lead.assigned_to
            ? (await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(String(lead.assigned_to)))?.team_id
            : null;
        const visible = (lead.team_id && owned.includes(String(lead.team_id))) ||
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
    const mime = ext === 'pdf' ? 'application/pdf'
        : ext === 'doc' ? 'application/msword'
            : ext === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : ext === 'png' ? 'image/png'
                    : 'image/jpeg';
    const downloadName = String(lead.resume_name || `resume_${leadId}.${ext}`);
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName.replace(/"/g, '')}"`);
    fs.createReadStream(filePath).pipe(res);
});
app.post('/api/leads/:id/click-to-call', requireAuth, async (req, res) => {
    const u = req.user;
    const leadId = String(req.params.id);
    const lead = await db.prepare('SELECT * FROM candidate_leads WHERE id = ?').get(leadId);
    if (!lead) {
        res.status(404).json({ error: 'Lead not found' });
        return;
    }
    if (u.role === 'recruiter' && String(lead.assigned_to || '') !== u.id) {
        await logSecurityEvent({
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
        const recentReveals = await countSecurityEvents(u.id, ['contact_reveal'], 60);
        if (recentReveals >= CONTACT_REVEAL_LIMIT_PER_HOUR) {
            await logSecurityEvent({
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
        await logSecurityEvent({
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
    await db.prepare('UPDATE candidate_leads SET last_contacted_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, leadId);
    await db.prepare(`
    INSERT INTO lead_remarks (id, lead_id, author_id, author_name, call_outcome, remark, created_at)
    VALUES (?, ?, ?, ?, 'Click-to-Call Initiated', 'Outbound dial initiated via portal', ?)
  `).run(crypto.randomUUID(), leadId, u.id, u.full_name, nowIso);
    await writeAuditLog(
        u,
        'CLICK_TO_CALL',
        'candidate_lead',
        leadId,
        { candidate_name: lead.full_name, team_id: lead.team_id }
    );
    res.json({ ok: true, phone: lead.phone });
});
app.delete('/api/leads/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const leadId = String(req.params.id);
    await db.prepare('DELETE FROM candidate_leads WHERE id = ?').run(leadId);
    await writeAuditLog(req.user, 'LEAD_DELETED', 'candidate_lead', leadId, {});
    res.json({ ok: true });
});
// ======================== EARNINGS & 30-45 DAY VESTING ========================
async function getPayoutAllocations() {
    const rows = await db.prepare(`
        SELECT i.source_type, i.source_id,
               SUM(i.amount) AS allocated_amount,
               SUM(CASE WHEN r.status IN ('pending', 'approved') THEN i.amount ELSE 0 END) AS reserved_amount,
               SUM(CASE WHEN r.status = 'paid' THEN i.amount ELSE 0 END) AS withdrawn_amount
        FROM payout_request_items i
        JOIN payout_requests r ON r.id = i.payout_request_id
        WHERE r.status IN ('pending', 'approved', 'paid')
        GROUP BY i.source_type, i.source_id
    `).all();
    return new Map(rows.map((row) => [
        `${row.source_type}:${row.source_id}`,
        {
            allocated: Number(row.allocated_amount || 0),
            reserved: Number(row.reserved_amount || 0),
            withdrawn: Number(row.withdrawn_amount || 0),
        },
    ]));
}
async function getEligibleWithdrawalSources(recruiterId, lock = false) {
    const allocations = await getPayoutAllocations();
    const sources = [];
    const conversionRows = await db.prepare(`
        SELECT e.*, cl.status AS lead_status, cl.joined_company_at
        FROM recruiter_earnings e
        JOIN candidate_leads cl ON cl.id = e.lead_id
        WHERE e.recruiter_id = ? AND e.status != 'paid'
        ${lock ? 'FOR UPDATE' : ''}
    `).all(recruiterId);
    const defaultVestingDays = await retentionDays();
    for (const row of conversionRows) {
        if (String(row.lead_status) !== 'Joined' || !row.joined_company_at)
            continue;
        const joinedAt = String(row.joined_company_at);
        const vestingDays = Number(row.vesting_days_required || defaultVestingDays);
        if (calendarDaysBetween(joinedAt) < vestingDays)
            continue;
        const amount = Number(row.amount || 0);
        const allocation = allocations.get(`conversion:${row.id}`) || { allocated: 0 };
        const available = Math.max(0, amount - allocation.allocated);
        if (available > 0)
            sources.push({ sourceType: 'conversion', sourceId: String(row.id), amount: available, eligibleAt: joinedAt });
    }
    const legacyBonusRows = await db.prepare(`
        SELECT * FROM login_bonus_credits
        WHERE recruiter_id = ? AND amount > 0 AND status != 'paid'
        ${lock ? 'FOR UPDATE' : ''}
    `).all(recruiterId);
    const legacyRetention = await retentionDays();
    for (const row of legacyBonusRows) {
        const earnedAt = String(row.created_at);
        if (daysBetween(earnedAt) < legacyRetention)
            continue;
        const amount = Number(row.amount || 0);
        const allocation = allocations.get(`legacy_login:${row.id}`) || { allocated: 0 };
        const available = Math.max(0, amount - allocation.allocated);
        if (available > 0)
            sources.push({ sourceType: 'legacy_login', sourceId: String(row.id), amount: available, eligibleAt: earnedAt });
    }
    const rewardRows = await db.prepare(`
        SELECT * FROM login_bonus_rewards
        WHERE recruiter_id = ? AND status != 'paid'
        ${lock ? 'FOR UPDATE' : ''}
    `).all(recruiterId);
    for (const row of rewardRows) {
        const earnedAt = String(row.qualified_at);
        if (calendarDaysBetween(earnedAt) < Number(row.vesting_days_required))
            continue;
        const amount = Number(row.amount || 0);
        const allocation = allocations.get(`login_bonus:${row.id}`) || { allocated: 0 };
        const available = Math.max(0, amount - allocation.allocated);
        if (available > 0)
            sources.push({ sourceType: 'login_bonus', sourceId: String(row.id), amount: available, eligibleAt: earnedAt });
    }
    return sources.sort((a, b) => String(a.eligibleAt).localeCompare(String(b.eligibleAt)));
}
app.get('/api/earnings', requireAuth, async (req, res) => {
    const u = req.user;
    let where = '';
    const params = [];
    if (u.role === 'recruiter') {
        where = 'WHERE e.recruiter_id = ?';
        params.push(u.id);
    }
    else if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (owned.length === 0) {
            res.json({ items: [], summary: { pendingVestingTotal: 0, pendingTotal: 0, eligibleTotal: 0, approvedTotal: 0, paidTotal: 0 } });
            return;
        }
        where = `WHERE p.team_id IN (${owned.map(() => '?').join(',')})`;
        params.push(...owned);
    }
    const allocations = await getPayoutAllocations();
    const rows = await db
        .prepare(`
      SELECT e.*,
             p.full_name as recruiter_name,
             p.notice_period_days as recruiter_notice_days,
             p.notice_start_date as recruiter_notice_start_date,
             p.created_at as recruiter_created_at,
             cl.full_name as lead_name,
             cl.status as lead_status,
             cl.joined_company_at as lead_joined_at,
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
        .all(...params);
    const items = await Promise.all(rows.map(async r => {
        const noticeDays = Number(r.recruiter_notice_days || 30);
        const noticeElapsed = daysBetween(String(r.recruiter_notice_start_date || r.recruiter_created_at));
        const isJoined = String(r.lead_status) === 'Joined' && Boolean(r.lead_joined_at);
        const candidateJoinedAt = isJoined ? String(r.lead_joined_at) : String(r.candidate_joined_at);
        const candidateDaysWorked = isJoined ? calendarDaysBetween(candidateJoinedAt) : 0;
        const vestingReq = Number(r.vesting_days_required || await retentionDays());
        const tenureCompleted = isJoined && candidateDaysWorked >= vestingReq;
        const storedStatus = String(r.status || 'pending');
        const status = storedStatus === 'paid'
            ? 'paid'
            : tenureCompleted
                ? storedStatus === 'approved' ? 'approved' : 'eligible'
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
            available_amount: 0,
            reserved_amount: 0,
            withdrawn_amount: 0,
            candidate_joined_at: isJoined ? candidateJoinedAt : null,
            vesting_days_required: vestingReq,
            candidate_days_worked: candidateDaysWorked,
            lock_eligible_at: candidateJoinedAt ? new Date(new Date(candidateJoinedAt).getTime() + vestingReq * 24 * 60 * 60 * 1000).toISOString() : null,
            lock_days_remaining: candidateJoinedAt ? Math.max(0, vestingReq - candidateDaysWorked) : vestingReq,
            recruiter_notice_completed: true,
            candidate_tenure_completed: tenureCompleted,
            status: status,
            approved_at: r.approved_at ? String(r.approved_at) : null,
            paid_at: r.paid_at ? String(r.paid_at) : null,
            notes: String(r.notes || ''),
            created_at: String(r.created_at),
        };
    }));
    const bonusConds = [];
    const bonusParams = [];
    if (u.role === 'recruiter') {
        bonusConds.push('lbc.recruiter_id = ?');
        bonusParams.push(u.id);
    }
    else if (u.role === 'team_lead') {
        const ownedTeams = await getLeadTeamIdsForLead(u.id);
        if (ownedTeams.length === 0) {
            bonusConds.push('1 = 0');
        }
        else {
            bonusConds.push(`p2.team_id IN (${ownedTeams.map(() => '?').join(',')})`);
            bonusParams.push(...ownedTeams);
        }
    }
    const bonusRows = await db
        .prepare(`
      SELECT lbc.*, p2.full_name as recruiter_name
      FROM login_bonus_credits lbc
      JOIN profiles p2 ON p2.id = lbc.recruiter_id
      ${bonusConds.length ? `WHERE ${bonusConds.join(' AND ')}` : ''}
      ORDER BY lbc.created_at DESC
    `)
        .all(...bonusParams);
    for (const r of bonusRows) {
        const createdAt = String(r.created_at);
        const daysWorked = daysBetween(createdAt);
        const vestingReq = await retentionDays();
        const tenureCompleted = daysWorked >= vestingReq;
        const storedStatus = String(r.status || 'pending');
        const status = storedStatus === 'paid'
            ? 'paid'
            : tenureCompleted
                ? storedStatus === 'approved' ? 'approved' : 'eligible'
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
            available_amount: 0,
            reserved_amount: 0,
            withdrawn_amount: 0,
            candidate_joined_at: createdAt,
            vesting_days_required: vestingReq,
            candidate_days_worked: daysWorked,
            recruiter_notice_completed: true,
            candidate_tenure_completed: tenureCompleted,
            status: status,
            approved_at: r.approved_at ? String(r.approved_at) : null,
            paid_at: r.paid_at ? String(r.paid_at) : null,
            notes: String(r.notes || ''),
            created_at: createdAt,
        });
    }
    const rewardRows = await db
        .prepare(`
            SELECT lbr.*, p2.full_name AS recruiter_name
            FROM login_bonus_rewards lbr
            JOIN profiles p2 ON p2.id = lbr.recruiter_id
            ${u.role === 'recruiter' ? 'WHERE lbr.recruiter_id = ?' : u.role === 'team_lead' ? `WHERE p2.team_id IN (${(await getLeadTeamIdsForLead(u.id)).map(() => '?').join(',') || 'NULL'})` : ''}
            ORDER BY lbr.created_at DESC
        `)
        .all(...(u.role === 'recruiter' ? [u.id] : u.role === 'team_lead' ? await getLeadTeamIdsForLead(u.id) : []));
    for (const row of rewardRows) {
        const createdAt = String(row.qualified_at);
        const vestingReq = Number(row.vesting_days_required);
        const daysWorked = calendarDaysBetween(createdAt);
        const tenureCompleted = daysWorked >= vestingReq;
        const storedStatus = String(row.status || 'pending');
        const status = storedStatus === 'paid'
            ? 'paid'
            : tenureCompleted
                ? storedStatus === 'approved' ? 'approved' : 'eligible'
                : 'pending';
        items.push({
            id: `lbr_${String(row.id)}`,
            recruiter_id: String(row.recruiter_id),
            recruiter_name: String(row.recruiter_name),
            recruiter_notice_days: 0,
            recruiter_notice_elapsed_days: 0,
            lead_id: '',
            lead_name: `8-Day Login/Conversion Reward — Installment ${Number(row.installment_number)}/2`,
            referred_by_name: null,
            client_id: null,
            client_name: 'Internal',
            job_opening_id: null,
            job_title: 'Login Reward',
            incentive_type: 'login_bonus',
            conversion_type: 'normal',
            amount: Number(row.amount),
            available_amount: 0,
            reserved_amount: 0,
            withdrawn_amount: 0,
            candidate_joined_at: createdAt,
            vesting_days_required: vestingReq,
            candidate_days_worked: daysWorked,
            recruiter_notice_completed: true,
            candidate_tenure_completed: tenureCompleted,
            status,
            approved_at: row.approved_at ? String(row.approved_at) : null,
            paid_at: row.paid_at ? String(row.paid_at) : null,
            notes: String(row.notes || ''),
            created_at: String(row.created_at),
        });
    }
    let reservedWithdrawalTotal = 0;
    for (const item of items) {
        const sourceType = item.id.startsWith('lb_') ? 'legacy_login' : item.id.startsWith('lbr_') ? 'login_bonus' : 'conversion';
        const sourceId = item.id.startsWith('lb_') ? item.id.slice(3) : item.id.startsWith('lbr_') ? item.id.slice(4) : item.id;
        const allocation = allocations.get(`${sourceType}:${sourceId}`) || { allocated: 0, reserved: 0, withdrawn: 0 };
        item.reserved_amount = allocation.reserved;
        item.withdrawn_amount = item.status === 'paid' ? item.amount : allocation.withdrawn;
        item.available_amount = ['eligible', 'approved'].includes(item.status)
            ? Math.max(0, item.amount - allocation.allocated)
            : 0;
        reservedWithdrawalTotal += allocation.reserved;
    }
    const pendingVestingTotal = items.filter((i) => i.status === 'pending').reduce((s, i) => s + i.amount, 0);
    const eligibleTotal = items.filter((i) => i.status === 'eligible').reduce((s, i) => s + i.available_amount, 0);
    const approvedTotal = items.filter((i) => i.status === 'approved').reduce((s, i) => s + i.available_amount, 0);
    const paidTotal = items.reduce((s, i) => s + i.withdrawn_amount, 0);
    res.json({ items, summary: { pendingVestingTotal, pendingTotal: pendingVestingTotal, eligibleTotal, approvedTotal, paidTotal, availableForWithdrawal: eligibleTotal + approvedTotal, reservedWithdrawalTotal } });
});
app.get('/api/payout-details', requireAuth, async (req, res) => {
    if (req.user.role !== 'recruiter') {
        res.status(403).json({ error: 'Recruiter payout details only' });
        return;
    }
    const profile = await db.prepare(`
        SELECT id, full_name, phone, email, payout_method, pan_name, pan_number,
               bank_name, bank_account_name, bank_account_number, bank_ifsc, bank_branch, upi_id,
               razorpay_fund_account_id, payout_verified
        FROM profiles WHERE id = ?
    `).get(req.user.id);
    res.json({
        ...profile,
        payout_verified: Boolean(profile?.payout_verified),
    });
});

app.put('/api/payout-details', requireAuth, requireRole('recruiter'), async (req, res) => {
    const method = String(req.body?.payout_method || '');
    if (!['bank', 'upi'].includes(method)) {
        res.status(400).json({ error: 'Choose bank or UPI payout method' });
        return;
    }
    const panName = String(req.body?.pan_name || '').trim();
    const panNumber = String(req.body?.pan_number || '').trim().toUpperCase();
    if (!panName || !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panNumber)) {
        res.status(400).json({ error: 'Provide PAN holder name and a valid PAN number' });
        return;
    }
    if (method === 'bank') {
        const bankName = String(req.body?.bank_name || '').trim();
        const bankBranch = String(req.body?.bank_branch || '').trim();
        const accountName = String(req.body?.bank_account_name || '').trim();
        const accountNumber = String(req.body?.bank_account_number || '').trim();
        const ifsc = String(req.body?.bank_ifsc || '').trim().toUpperCase();
        if (!bankName || !bankBranch || !accountName || !accountNumber || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
            res.status(400).json({ error: 'Provide bank name, branch, account holder name, account number and valid IFSC' });
            return;
        }
        await db.prepare(`
            UPDATE profiles
            SET payout_method = 'bank', pan_name = ?, pan_number = ?, bank_name = ?,
                bank_account_name = ?, bank_account_number = ?, bank_ifsc = ?, bank_branch = ?,
                upi_id = '', payout_verified = 0,
                razorpay_fund_account_id = NULL, updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = ?
        `).run(panName, panNumber, bankName, accountName, accountNumber, ifsc, bankBranch, req.user.id);
    } else {
        const upiId = String(req.body?.upi_id || '').trim();
        if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(upiId)) {
            res.status(400).json({ error: 'Enter a valid UPI ID' });
            return;
        }
        await db.prepare(`
            UPDATE profiles
            SET payout_method = 'upi', pan_name = ?, pan_number = ?, upi_id = ?, payout_verified = 0,
                razorpay_fund_account_id = NULL, updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = ?
        `).run(panName, panNumber, upiId, req.user.id);
    }
    await writeAuditLog(req.user, 'PAYOUT_DETAILS_UPDATED', 'profile', req.user.id, { payout_method: method });
    res.json({ ok: true, payout_verified: false });
});

app.patch('/api/payout-details/:recruiterId/verify', requireAuth, requireRole('admin'), async (req, res) => {
    const fundAccountId = String(req.body?.razorpay_fund_account_id || '').trim();
    if (!fundAccountId) {
        res.status(400).json({ error: 'Razorpay fund account ID is required for verification' });
        return;
    }
    const result = await db.prepare(`
        UPDATE profiles
        SET payout_verified = 1, razorpay_fund_account_id = ?, updated_at = CURRENT_TIMESTAMP(3)
        WHERE id = ? AND role = 'recruiter'
    `).run(fundAccountId, String(req.params.recruiterId));
    if (!result.changes) {
        res.status(404).json({ error: 'Recruiter not found' });
        return;
    }
    await writeAuditLog(req.user, 'PAYOUT_DETAILS_VERIFIED', 'profile', req.params.recruiterId, { fundAccountId });
    res.json({ ok: true });
});

app.get('/api/payout-requests/preview/:amount', requireAuth, requireRole('recruiter'), async (req, res) => {
    const amount = Number(req.params.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
        res.status(400).json({ error: 'Enter a positive whole-rupee withdrawal amount' });
        return;
    }
    const tdsPercent = Math.max(0, Number(await getSetting('tds_percent', '2')));
    const platformFeePercent = Math.max(0, Number(await getSetting('platform_fee_percent', '0.02')));
    res.json({
        ...calculateWithdrawalDeductions(amount, tdsPercent, platformFeePercent),
        tdsPercent,
        platformFeePercent,
    });
});

app.get('/api/payout-requests', requireAuth, async (req, res) => {
    const user = req.user;
    let scopeSql = '';
    let params = [];
    if (user.role === 'recruiter') {
        scopeSql = 'WHERE pr.recruiter_id = ?';
        params = [user.id];
    }
    else if (user.role === 'team_lead') {
        const teamIds = await getLeadTeamIdsForLead(user.id);
        if (teamIds.length === 0) {
            res.json([]);
            return;
        }
        scopeSql = `WHERE p.team_id IN (${teamIds.map(() => '?').join(',')})`;
        params = teamIds;
    }
    else if (user.role !== 'admin') {
        res.status(403).json({ error: 'You are not allowed to view payout requests' });
        return;
    }
    const requests = await db.prepare(`
        SELECT pr.*, p.full_name AS recruiter_name, p.team_id
        FROM payout_requests pr
        JOIN profiles p ON p.id = pr.recruiter_id
        ${scopeSql}
        ORDER BY pr.requested_at DESC
    `).all(...params);
    if (requests.length === 0) {
        res.json([]);
        return;
    }
    const requestIds = requests.map((request) => String(request.id));
    const placeholders = requestIds.map(() => '?').join(',');
    const items = await db.prepare(`
        SELECT i.*, r.status AS request_status, cl.id AS candidate_id, cl.full_name AS candidate_name
        FROM payout_request_items i
        JOIN payout_requests r ON r.id = i.payout_request_id
        LEFT JOIN recruiter_earnings e ON i.source_type = 'conversion' AND e.id = i.source_id
        LEFT JOIN candidate_leads cl ON cl.id = e.lead_id
        WHERE i.payout_request_id IN (${placeholders})
        ORDER BY i.created_at
    `).all(...requestIds);
    const itemsByRequest = new Map();
    for (const item of items) {
        const key = String(item.payout_request_id);
        if (!itemsByRequest.has(key))
            itemsByRequest.set(key, []);
        itemsByRequest.get(key).push({
            source_type: String(item.source_type),
            source_id: String(item.source_id),
            candidate_id: item.candidate_id ? String(item.candidate_id) : '',
            candidate_name: item.candidate_name ? String(item.candidate_name) : '',
            amount: Number(item.amount),
        });
    }
    res.json(requests.map((request) => ({
        ...request,
        amount: Number(request.amount),
        items: itemsByRequest.get(String(request.id)) || [],
    })));
});
app.get('/api/payout-requests/:id/document/:type', requireAuth, async (req, res) => {
    const requestId = String(req.params.id);
    const payout = await db.prepare(`
        SELECT pr.*, p.full_name, p.email
        FROM payout_requests pr JOIN profiles p ON p.id = pr.recruiter_id
        WHERE pr.id = ?
    `).get(requestId);
    if (!payout) {
        res.status(404).json({ error: 'Payout request not found' });
        return;
    }
    if (req.user.role === 'recruiter' && String(payout.recruiter_id) !== req.user.id) {
        res.status(403).json({ error: 'You cannot download another recruiter’s document' });
        return;
    }
    if (req.user.role === 'team_lead') {
        const teamIds = await getLeadTeamIdsForLead(req.user.id);
        const ownerTeam = await db.prepare('SELECT team_id FROM profiles WHERE id = ?').get(payout.recruiter_id);
        if (!ownerTeam || !teamIds.includes(String(ownerTeam.team_id))) {
            res.status(403).json({ error: 'You cannot download this document' });
            return;
        }
    }
    const receipt = String(req.params.type) === 'receipt';
    const invoice = String(req.params.type) === 'invoice';
    const breakdown = {
        grossAmountPaise: Number(payout.gross_amount_paise || 0),
        tdsAmountPaise: Number(payout.tds_amount_paise || 0),
        platformFeePaise: Number(payout.platform_fee_paise || 0),
        netAmountPaise: Number(payout.net_amount_paise || 0),
    };
    const candidateRows = await db.prepare(`
        SELECT DISTINCT cl.id, cl.full_name
        FROM payout_request_items i
        JOIN recruiter_earnings e ON i.source_type = 'conversion' AND e.id = i.source_id
        JOIN candidate_leads cl ON cl.id = e.lead_id
        WHERE i.payout_request_id = ?
    `).all(requestId);
    const filePath = await createWithdrawalPdf({
        request: payout,
        recruiter: { id: payout.recruiter_id, full_name: payout.full_name },
        breakdown,
        status: payout.status,
        receipt,
        invoice,
        candidates: candidateRows.map((row) => ({ id: String(row.id), full_name: String(row.full_name) })),
    });
    res.download(filePath);
});
app.post('/api/payout-requests', requireAuth, requireRole('recruiter'), async (req, res) => {
    const amount = Number(req.body?.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
        res.status(400).json({ error: 'Enter a positive whole-rupee withdrawal amount' });
        return;
    }
    await db.exec('BEGIN');
    let transactionOpen = true;
    try {
        const recruiter = await db.prepare(`
            SELECT id, full_name, email, phone, payout_method, pan_name, pan_number,
                   bank_name, bank_account_name, bank_account_number, bank_ifsc, bank_branch,
                   upi_id, razorpay_fund_account_id, payout_verified
            FROM profiles
            WHERE id = ? AND role = 'recruiter' AND is_active = 1
            FOR UPDATE
        `).get(req.user.id);
        if (!recruiter) {
            await db.exec('ROLLBACK');
            transactionOpen = false;
            res.status(403).json({ error: 'Active recruiter account required to request a withdrawal' });
            return;
        }
        const sources = await getEligibleWithdrawalSources(req.user.id, true);
        const available = sources.reduce((sum, source) => sum + source.amount, 0);
        if (amount > available) {
            await db.exec('ROLLBACK');
            transactionOpen = false;
            res.status(400).json({
                error: `Requested amount exceeds your available balance of ₹${available.toLocaleString('en-IN')}`,
                availableAmount: available,
            });
            return;
        }
        if (!recruiter.payout_verified || !recruiter.payout_method ||
            !recruiter.razorpay_fund_account_id) {
            await db.exec('ROLLBACK');
            transactionOpen = false;
            res.status(400).json({ error: 'Verified payout bank account or UPI details are required before withdrawal' });
            return;
        }
        const tdsPercent = Math.max(0, Number(await getSetting('tds_percent', '2')));
        const platformFeePercent = Math.max(0, Number(await getSetting('platform_fee_percent', '0.02')));
        const breakdown = calculateWithdrawalDeductions(amount, tdsPercent, platformFeePercent);
        const requestId = crypto.randomUUID();
        const idempotencyKey = `ntwd-${requestId}`;
        await db.prepare(`
            INSERT INTO payout_requests
            (id, recruiter_id, amount, gross_amount_paise, tds_amount_paise, platform_fee_paise,
             net_amount_paise, platform_fee_percent, status, idempotency_key, requester_name,
             requester_pan_name, requester_pan_number, requester_bank_name,
             requester_bank_account_name, requester_bank_account_number, requester_bank_ifsc,
             requester_bank_branch, requester_upi_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            requestId,
            req.user.id,
            amount,
            breakdown.grossAmountPaise,
            breakdown.tdsAmountPaise,
            breakdown.platformFeePaise,
            breakdown.netAmountPaise,
            platformFeePercent,
            idempotencyKey,
            recruiter.full_name,
            recruiter.pan_name,
            recruiter.pan_number,
            recruiter.bank_name,
            recruiter.bank_account_name,
            recruiter.bank_account_number,
            recruiter.bank_ifsc,
            recruiter.bank_branch,
            recruiter.upi_id
        );
        let remaining = amount;
        for (const source of sources) {
            if (remaining <= 0)
                break;
            const allocationAmount = Math.min(source.amount, remaining);
            await db.prepare(`
                INSERT INTO payout_request_items (id, payout_request_id, source_type, source_id, amount)
                VALUES (?, ?, ?, ?, ?)
            `).run(crypto.randomUUID(), requestId, source.sourceType, source.sourceId, allocationAmount);
            remaining -= allocationAmount;
        }
        const lastLedger = await db.prepare(`
            SELECT immutable_hash FROM financial_ledger
            WHERE recruiter_id = ? ORDER BY created_at DESC, id DESC LIMIT 1
        `).get(req.user.id);
        const ledgerEntry = {
            entry_type: 'withdrawal_reserved',
            amount_paise: breakdown.grossAmountPaise,
            payout_request_id: requestId,
            actor_id: req.user.id,
        };
        await db.prepare(`
            INSERT INTO financial_ledger
            (id, recruiter_id, payout_request_id, entry_type, amount_paise, balance_paise_after, immutable_hash, details, actor_id)
            VALUES (?, ?, ?, 'withdrawal_reserved', ?, ?, ?, ?, ?)
        `).run(
            crypto.randomUUID(),
            req.user.id,
            requestId,
            breakdown.grossAmountPaise,
            Math.max(0, (available - amount) * 100),
            ledgerHash(lastLedger?.immutable_hash, ledgerEntry),
            JSON.stringify(ledgerEntry),
            req.user.id
        );
        const statementNumber = `NT-ST-${requestId}`;
        await db.prepare(`
            INSERT INTO payout_documents
            (id, payout_request_id, document_type, document_number)
            VALUES (?, ?, 'statement', ?)
        `).run(crypto.randomUUID(), requestId, statementNumber);
        await writeAuditLog(req.user, 'PAYOUT_REQUESTED', 'payout_request', requestId, {
            amount,
            ...breakdown,
            tds_percent: tdsPercent,
        });
        await db.exec('COMMIT');
        transactionOpen = false;
        try {
            await createWithdrawalPdf({
                request: { id: requestId, tds_percent: tdsPercent },
                recruiter,
                breakdown,
            });
        } catch (error) {
            console.error('Failed to generate withdrawal statement:', error);
        }
        const subject = `New Withdrawal Request – ${recruiter.full_name || 'Recruiter'} – ₹${amount.toLocaleString('en-IN')}`;
        const text = [
            `Recruiter: ${recruiter.full_name} (${recruiter.id})`,
            `Email: ${recruiter.email}`,
            `Phone: ${recruiter.phone || '-'}`,
            `PAN: ${recruiter.pan_name} (${recruiter.pan_number})`,
            recruiter.payout_method === 'upi'
                ? `UPI ID: ${recruiter.upi_id}`
                : `Bank: ${recruiter.bank_name}, ${recruiter.bank_branch}`,
            recruiter.payout_method === 'bank'
                ? `Account Holder: ${recruiter.bank_account_name}`
                : '',
            recruiter.payout_method === 'bank'
                ? `Account Number / IFSC: ${recruiter.bank_account_number} / ${recruiter.bank_ifsc}`
                : '',
            `Withdrawal Request ID: ${requestId}`,
            `Requested Amount: ₹${amount.toLocaleString('en-IN')}`,
            `TDS Deduction: ₹${paiseToRupees(breakdown.tdsAmountPaise).toFixed(2)}`,
            `Platform Fee: ₹${paiseToRupees(breakdown.platformFeePaise).toFixed(2)}`,
            `Net Payable Amount: ₹${paiseToRupees(breakdown.netAmountPaise).toFixed(2)}`,
            `Request Date and Time: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
        ].join('\n');
        await notifyAdmins('Payout Request', `${recruiter.full_name || 'A recruiter'} requested ₹${amount.toLocaleString('en-IN')} for withdrawal.`);
        const adminRecipients = (await db.prepare("SELECT email FROM profiles WHERE role = 'admin' AND is_active = 1").all())
            .map((row) => String(row.email)).filter(Boolean);
        const financeRecipients = String(process.env.FINANCE_EMAILS || '')
            .split(',').map((email) => email.trim()).filter(Boolean);
        const reviewRecipients = [...new Set([
            ...adminRecipients,
            process.env.ADMIN_EMAIL || '',
            ...financeRecipients,
        ].filter(Boolean))];
        if (reviewRecipients.length) await sendWithdrawalEmail({ to: reviewRecipients.join(','), subject, text });
        await sendWithdrawalEmail({
            to: recruiter.email,
            subject: `Withdrawal Request Submitted – ${requestId}`,
            text: `${text}\n\nYour withdrawal request has been submitted and is pending approval.`,
        });
        res.status(201).json({
            id: requestId,
            amount,
            status: 'pending',
            grossAmountPaise: breakdown.grossAmountPaise,
            tdsAmountPaise: breakdown.tdsAmountPaise,
            platformFeePaise: breakdown.platformFeePaise,
            netAmountPaise: breakdown.netAmountPaise,
            documentNumber: statementNumber,
        });
    }
    catch (error) {
        if (transactionOpen)
            await db.exec('ROLLBACK');
        throw error;
    }
});
app.patch('/api/payout-requests/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const nextStatus = String(req.body?.status || '');
    if (!['approved', 'rejected', 'paid'].includes(nextStatus)) {
        res.status(400).json({ error: 'Choose approved, rejected, or paid' });
        return;
    }
    const requestId = String(req.params.id);
    await db.exec('BEGIN');
    let transactionOpen = true;
    try {
        const payout = await db.prepare(`
            SELECT pr.*, p.team_id, p.full_name AS recruiter_name, p.email AS recruiter_email,
                   p.payout_method, p.razorpay_fund_account_id, p.payout_verified
            FROM payout_requests pr
            JOIN profiles p ON p.id = pr.recruiter_id
            WHERE pr.id = ?
            FOR UPDATE
        `).get(requestId);
        if (!payout) {
            await db.exec('ROLLBACK');
            transactionOpen = false;
            res.status(404).json({ error: 'Payout request not found' });
            return;
        }
        if (req.user.role === 'team_lead') {
            const teamIds = await getLeadTeamIdsForLead(req.user.id);
            if (!teamIds.includes(String(payout.team_id))) {
                await db.exec('ROLLBACK');
                transactionOpen = false;
                res.status(403).json({ error: 'You can only review requests from your teams' });
                return;
            }
        }
        const currentStatus = String(payout.status);
        const allowedTransition = nextStatus === 'approved'
            ? currentStatus === 'pending'
            : nextStatus === 'paid'
                ? currentStatus === 'approved'
                : ['pending', 'approved'].includes(currentStatus);
        if (!allowedTransition) {
            await db.exec('ROLLBACK');
            transactionOpen = false;
            res.status(409).json({ error: `Cannot change a ${currentStatus} payout request to ${nextStatus}` });
            return;
        }
        const now = new Date().toISOString();
        const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : '';
        let payoutApprovedInvoice = null;
        let payoutPaidReceipt = null;
        let payoutInitiationMessage = '';
        let payoutInitiatedId = payout.payout_id ? String(payout.payout_id) : '';
        await db.prepare(`
            UPDATE payout_requests
            SET status = ?,
                reviewed_by = CASE WHEN ? IN ('approved', 'rejected') THEN ? ELSE reviewed_by END,
                reviewed_at = CASE WHEN ? IN ('approved', 'rejected') THEN ? ELSE reviewed_at END,
                paid_at = CASE WHEN ? = 'paid' THEN ? ELSE paid_at END,
                notes = CASE WHEN ? <> '' THEN ? ELSE notes END,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = ?
        `).run(nextStatus, nextStatus, req.user.id, nextStatus, now, nextStatus, now, notes, notes, requestId);
        if (nextStatus === 'approved') {
            if (!payout.payout_verified || !payout.razorpay_fund_account_id) {
                await db.exec('ROLLBACK');
                transactionOpen = false;
                res.status(400).json({ error: 'Cannot approve: recruiter payout details are not verified' });
                return;
            }
            const tdsPercent = Math.max(0, Number(await getSetting('tds_percent', '2')));
            const invoiceNumber = `NT-IN-${requestId}`;
            const invoiceBreakdown = {
                grossAmountPaise: Number(payout.gross_amount_paise || payout.amount * 100),
                tdsAmountPaise: Number(payout.tds_amount_paise || 0),
                platformFeePaise: Number(payout.platform_fee_paise || 0),
                netAmountPaise: Number(payout.net_amount_paise || 0),
            };
            const candidateRows = await db.prepare(`
                SELECT DISTINCT cl.id, cl.full_name
                FROM payout_request_items i
                JOIN recruiter_earnings e ON i.source_type = 'conversion' AND e.id = i.source_id
                JOIN candidate_leads cl ON cl.id = e.lead_id
                WHERE i.payout_request_id = ?
            `).all(requestId);
            await db.prepare(`
                INSERT IGNORE INTO payout_documents
                (id, payout_request_id, document_type, document_number)
                VALUES (?, ?, 'invoice', ?)
            `).run(crypto.randomUUID(), requestId, invoiceNumber);
            try {
                const payoutResult = await initiateRazorpayPayout({
                    request: { id: requestId, idempotency_key: payout.idempotency_key },
                    recruiter: payout,
                    netAmountPaise: Number(payout.net_amount_paise || 0),
                });
                if (!payoutResult.skipped) {
                    payoutInitiatedId = String(payoutResult.payout.id);
                    await db.prepare(`
                        UPDATE payout_requests
                        SET status = 'processing', payout_id = ?, transaction_reference = ?, updated_at = CURRENT_TIMESTAMP(3)
                        WHERE id = ?
                    `).run(
                        payoutInitiatedId,
                        payoutResult.payout.reference_id ? String(payoutResult.payout.reference_id) : requestId,
                        requestId
                    );
                } else {
                    payoutInitiationMessage = payoutResult.reason || 'Payout was not initiated; check RazorpayX configuration.';
                }
            } catch (error) {
                payoutInitiationMessage = String(error.message || 'RazorpayX payout initiation failed').slice(0, 2000);
                await db.prepare(`
                    UPDATE payout_requests
                    SET status = 'failed', failure_reason = ?, updated_at = CURRENT_TIMESTAMP(3)
                    WHERE id = ?
                `).run(String(error.message || 'RazorpayX payout initiation failed').slice(0, 2000), requestId);
            }
            payoutApprovedInvoice = await createWithdrawalPdf({
                request: {
                    id: requestId,
                    invoice_number: invoiceNumber,
                    tds_percent: tdsPercent,
                    platform_fee_percent: payout.platform_fee_percent || 0.02,
                    payout_id: payoutInitiatedId,
                    transaction_reference: payout.transaction_reference,
                    utr: payout.utr,
                    paid_at: payout.paid_at,
                    requester_name: payout.requester_name,
                    requester_pan_name: payout.requester_pan_name,
                    requester_pan_number: payout.requester_pan_number,
                    requester_bank_name: payout.requester_bank_name,
                    requester_bank_account_name: payout.requester_bank_account_name,
                    requester_bank_account_number: payout.requester_bank_account_number,
                    requester_bank_ifsc: payout.requester_bank_ifsc,
                    requester_bank_branch: payout.requester_bank_branch,
                    requester_upi_id: payout.requester_upi_id,
                },
                recruiter: {
                    id: payout.recruiter_id,
                    full_name: payout.recruiter_name,
                    email: payout.recruiter_email,
                },
                breakdown: invoiceBreakdown,
                status: payoutInitiatedId ? 'Approved - Processing' : 'Approved - Awaiting Payment Setup',
                invoice: true,
                candidates: candidateRows.map((row) => ({ id: String(row.id), full_name: String(row.full_name) })),
            });
        }
        if (nextStatus === 'paid') {
            const requestItems = await db.prepare('SELECT source_type, source_id FROM payout_request_items WHERE payout_request_id = ?').all(requestId);
            for (const item of requestItems) {
                const paid = await db.prepare(`
                    SELECT COALESCE(SUM(i.amount), 0) AS amount
                    FROM payout_request_items i
                    JOIN payout_requests r ON r.id = i.payout_request_id
                    WHERE i.source_type = ? AND i.source_id = ? AND r.status = 'paid'
                `).get(item.source_type, item.source_id);
                const source = await db.prepare(`
                    SELECT amount FROM ${
                        item.source_type === 'conversion' ? 'recruiter_earnings'
                            : item.source_type === 'legacy_login' ? 'login_bonus_credits'
                                : 'login_bonus_rewards'
                    } WHERE id = ?
                `).get(item.source_id);
                if (!source) {
                    await db.exec('ROLLBACK');
                    transactionOpen = false;
                    res.status(409).json({ error: 'A payout earning no longer exists; the request was not marked paid' });
                    return;
                }
                if (Number(paid.amount) < Number(source.amount))
                    continue;
                const table = item.source_type === 'conversion' ? 'recruiter_earnings'
                    : item.source_type === 'legacy_login' ? 'login_bonus_credits'
                        : 'login_bonus_rewards';
                await db.prepare(`
                    UPDATE ${table}
                    SET status = 'paid', paid_at = ?, updated_at = CURRENT_TIMESTAMP(3)
                    WHERE id = ?
                `).run(now, item.source_id);
            }
            const receiptNumber = `NT-RC-${requestId}`;
            await db.prepare(`
                INSERT IGNORE INTO payout_documents
                (id, payout_request_id, document_type, document_number)
                VALUES (?, ?, 'receipt', ?)
            `).run(crypto.randomUUID(), requestId, receiptNumber);
            const paidBreakdown = {
                grossAmountPaise: Number(payout.gross_amount_paise || payout.amount * 100),
                tdsAmountPaise: Number(payout.tds_amount_paise || 0),
                platformFeePaise: Number(payout.platform_fee_paise || 0),
                netAmountPaise: Number(payout.net_amount_paise || 0),
            };
            const paidCandidateRows = await db.prepare(`
                SELECT DISTINCT cl.id, cl.full_name
                FROM payout_request_items i
                JOIN recruiter_earnings e ON i.source_type = 'conversion' AND e.id = i.source_id
                JOIN candidate_leads cl ON cl.id = e.lead_id
                WHERE i.payout_request_id = ?
            `).all(requestId);
            payoutPaidReceipt = await createWithdrawalPdf({
                request: {
                    id: requestId,
                    invoice_number: `NT-RC-${requestId}`,
                    platform_fee_percent: payout.platform_fee_percent || 0.02,
                    paid_at: now,
                    payout_id: payout.payout_id,
                    transaction_reference: payout.transaction_reference,
                    utr: payout.utr,
                    requester_name: payout.requester_name,
                    requester_pan_name: payout.requester_pan_name,
                    requester_pan_number: payout.requester_pan_number,
                    requester_bank_name: payout.requester_bank_name,
                    requester_bank_account_name: payout.requester_bank_account_name,
                    requester_bank_account_number: payout.requester_bank_account_number,
                    requester_bank_ifsc: payout.requester_bank_ifsc,
                    requester_bank_branch: payout.requester_bank_branch,
                    requester_upi_id: payout.requester_upi_id,
                },
                recruiter: { id: payout.recruiter_id, full_name: payout.recruiter_name, email: payout.recruiter_email },
                breakdown: paidBreakdown,
                status: 'Paid',
                receipt: true,
                candidates: paidCandidateRows.map((row) => ({ id: String(row.id), full_name: String(row.full_name) })),
            });
        }
        await writeAuditLog(req.user, 'PAYOUT_REQUEST_STATUS_UPDATED', 'payout_request', requestId, {
            previous_status: currentStatus,
            status: nextStatus,
            amount: Number(payout.amount),
        });
        await db.exec('COMMIT');
        transactionOpen = false;
        await notifyUser(
            String(payout.recruiter_id),
            'Withdrawal Request Update',
            `Your ₹${Number(payout.amount).toLocaleString('en-IN')} withdrawal request is now ${nextStatus}.`,
            null
        );
        if (nextStatus === 'approved' && payoutApprovedInvoice) {
            const financeRecipients = String(process.env.FINANCE_EMAILS || '')
                .split(',').map((email) => email.trim()).filter(Boolean);
            const approvalRecipients = [...new Set([payout.recruiter_email || '', ...financeRecipients].filter(Boolean))];
            if (approvalRecipients.length) await sendWithdrawalEmail({
                to: approvalRecipients.join(','),
                subject: `Withdrawal Invoice Approved – ${payout.recruiter_name} – ₹${Number(payout.amount).toLocaleString('en-IN')}`,
                text: [
                    `Withdrawal request ${requestId} was approved by ${req.user.full_name}.`,
                    `Requested Amount: ₹${Number(payout.amount).toLocaleString('en-IN')}`,
                    `Net Payable Amount: ₹${paiseToRupees(Number(payout.net_amount_paise || 0)).toFixed(2)}`,
                    payoutInitiationMessage
                        ? `RazorpayX payout was not initiated: ${payoutInitiationMessage}`
                        : `RazorpayX payout initiated. Payment ID: ${payoutInitiatedId || 'see attached invoice'}`,
                    'The approved withdrawal invoice is attached to this email.',
                    technicalSupportContact(),
                ].join('\n'),
                attachments: [{
                    filename: `NT-Withdrawal-Invoice-${requestId}.pdf`,
                    path: payoutApprovedInvoice,
                }],
            });
        }
        if (nextStatus === 'paid' && payoutPaidReceipt) {
            const financeRecipients = String(process.env.FINANCE_EMAILS || '')
                .split(',').map((email) => email.trim()).filter(Boolean);
            const paidRecipients = [...new Set([payout.recruiter_email || '', ...financeRecipients].filter(Boolean))];
            if (paidRecipients.length) await sendWithdrawalEmail({
                to: paidRecipients.join(','),
                subject: `Payment Receipt – ${payout.recruiter_name} – ₹${paiseToRupees(Number(payout.net_amount_paise || 0)).toFixed(2)}`,
                text: [
                    `Payment completed: Your withdrawal ${requestId} has been paid.`,
                    `Payment ID: ${payout.payout_id || payout.transaction_reference || 'Not available'}`,
                    `Net paid: ₹${paiseToRupees(Number(payout.net_amount_paise || 0)).toFixed(2)}`,
                    `UTR: ${payout.utr || 'Not provided by Razorpay yet'}`,
                    'The final payment receipt is attached.',
                    technicalSupportContact(),
                ].join('\n'),
                attachments: [{
                    filename: `NT-Payment-Receipt-${requestId}.pdf`,
                    path: payoutPaidReceipt,
                }],
            });
        }
        res.json({ ok: true, status: nextStatus });
    }
    catch (error) {
        if (transactionOpen)
            await db.exec('ROLLBACK');
        throw error;
    }
});
async function hasActivePayoutAllocation(sourceType, sourceId) {
    const row = await db.prepare(`
        SELECT COUNT(*) AS count
        FROM payout_request_items i
        JOIN payout_requests r ON r.id = i.payout_request_id
        WHERE i.source_type = ? AND i.source_id = ?
          AND r.status IN ('pending', 'approved', 'paid')
    `).get(sourceType, sourceId);
    return Number(row.count) > 0;
}
app.patch('/api/earnings/:id/verify', requireAuth, requireRole('admin'), async (req, res) => {
    await db.exec('BEGIN');
    const id = String(req.params.id);
    if (id.startsWith('lbr_')) {
        const rewardId = id.slice(4);
        const reward = await db.prepare('SELECT * FROM login_bonus_rewards WHERE id = ? FOR UPDATE').get(rewardId);
        if (!reward) {
            res.status(404).json({ error: 'Earning record not found' });
            return;
        }
        if (await hasActivePayoutAllocation('login_bonus', rewardId)) {
            res.status(409).json({ error: 'This earning is allocated to a withdrawal request; review that request instead' });
            return;
        }
        const body = req.body || {};
        const validStatuses = new Set(['pending', 'eligible', 'approved', 'paid']);
        const requestedStatus = body.status ? String(body.status) : null;
        if (requestedStatus && !validStatuses.has(requestedStatus)) {
            res.status(400).json({ error: 'Invalid incentive status' });
            return;
        }
        const vestingDays = Number(reward.vesting_days_required);
        const tenureDone = calendarDaysBetween(String(reward.qualified_at)) >= vestingDays;
        let nextStatus = requestedStatus || (tenureDone ? 'eligible' : 'pending');
        if (['eligible', 'approved', 'paid'].includes(nextStatus) && !tenureDone) {
            res.status(400).json({ error: `This installment vests ${vestingDays} days after the reward qualified` });
            return;
        }
        if (nextStatus === 'paid') {
            res.status(409).json({ error: 'Record payment through the approved withdrawal request' });
            return;
        }
        const now = new Date().toISOString();
        await db.prepare(`
            UPDATE login_bonus_rewards
            SET status = ?,
                approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END,
                approved_at = CASE WHEN ? = 'approved' THEN ? ELSE approved_at END,
                paid_at = CASE WHEN ? = 'paid' THEN ? ELSE paid_at END,
                notes = CASE WHEN ? IS NULL THEN notes ELSE ? END,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = ?
        `).run(nextStatus, nextStatus, req.user.id, nextStatus, now, nextStatus, now, body.notes ?? null, body.notes ?? null, rewardId);
        await writeAuditLog(req.user, 'INCENTIVE_STATUS_UPDATED', 'login_bonus_reward', rewardId, { status: nextStatus });
        await notifyUser(
            String(reward.recruiter_id),
            'Payment Update',
            `Login/conversion reward installment ₹${Number(reward.amount)} is now ${nextStatus.replace('_', ' ')}.`,
            null
        );
        await db.exec('COMMIT');
        res.json({ ok: true });
        return;
    }
    if (id.startsWith('lb_')) {
        const bonusId = id.slice(3);
        const bonus = await db.prepare('SELECT * FROM login_bonus_credits WHERE id = ? FOR UPDATE').get(bonusId);
        if (!bonus) {
            res.status(404).json({ error: 'Earning record not found' });
            return;
        }
        if (await hasActivePayoutAllocation('legacy_login', bonusId)) {
            res.status(409).json({ error: 'This earning is allocated to a withdrawal request; review that request instead' });
            return;
        }
        const body = req.body || {};
        const validStatuses = new Set(['pending', 'eligible', 'approved', 'paid']);
        const requestedStatus = body.status ? String(body.status) : null;
        if (requestedStatus && !validStatuses.has(requestedStatus)) {
            res.status(400).json({ error: 'Invalid incentive status' });
            return;
        }
        const tenureDone = daysBetween(String(bonus.created_at)) >= await retentionDays();
        let nextStatus = requestedStatus || (tenureDone ? 'eligible' : 'pending');
        if ((nextStatus === 'approved' || nextStatus === 'paid') && !tenureDone) {
            res.status(400).json({ error: 'Retention period of ' + await retentionDays() + ' days has not elapsed yet' });
            return;
        }
        if (nextStatus === 'paid') {
            res.status(409).json({ error: 'Record payment through the approved withdrawal request' });
            return;
        }
        if (nextStatus === 'pending' && tenureDone)
            nextStatus = 'eligible';
        const approvedAt = nextStatus === 'approved' ? new Date().toISOString() : bonus.approved_at ? String(bonus.approved_at) : null;
        const paidAt = nextStatus === 'paid' ? new Date().toISOString() : bonus.paid_at ? String(bonus.paid_at) : null;
        await db.prepare(`
      UPDATE login_bonus_credits
      SET status = ?,
          approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END,
          approved_at = COALESCE(?, approved_at),
          paid_at = ?,
          notes = COALESCE(?, notes),
          updated_at = CURRENT_TIMESTAMP(3)
      WHERE id = ?
    `).run(
            nextStatus,
            nextStatus,
            req.user.id,
            approvedAt,
            paidAt,
            body.notes ?? null,
            bonusId
        );
        await writeAuditLog(
            req.user,
            'INCENTIVE_STATUS_UPDATED',
            'login_bonus',
            bonusId,
            { status: nextStatus }
        );
        await notifyUser(
            String(bonus.recruiter_id),
            'Payment Update',
            `Daily login bonus ₹${Number(bonus.amount)} is now ${nextStatus.replace('_', ' ')}.`,
            null
        );
        await db.exec('COMMIT');
        res.json({ ok: true });
        return;
    }
    const existing = await db.prepare(`
        SELECT e.*, cl.status AS lead_status, cl.joined_company_at
        FROM recruiter_earnings e
        JOIN candidate_leads cl ON cl.id = e.lead_id
        WHERE e.id = ?
        FOR UPDATE
    `).get(id);
    if (!existing) {
        res.status(404).json({ error: 'Earning record not found' });
        return;
    }
    const body = req.body || {};
    const vestingDays = body.vesting_days_required !== undefined ? Math.max(1, Math.round(Number(body.vesting_days_required))) : Number(existing.vesting_days_required || await retentionDays());
    const joinedAt = String(existing.joined_company_at || '');
    const tenureDone = String(existing.lead_status) === 'Joined' && joinedAt
        ? calendarDaysBetween(joinedAt) >= vestingDays ? 1 : 0
        : 0;
    const requestedStatus = body.status ? String(body.status) : null;
    const validStatuses = new Set(['pending', 'eligible', 'approved', 'paid']);
    if (requestedStatus && !validStatuses.has(requestedStatus)) {
        res.status(400).json({ error: 'Invalid incentive status' });
        return;
    }
    if (await hasActivePayoutAllocation('conversion', id)) {
        res.status(409).json({ error: 'This earning is allocated to a withdrawal request; review that request instead' });
        return;
    }
    let nextStatus = requestedStatus || (tenureDone ? 'eligible' : 'pending');
    if (['eligible', 'approved', 'paid'].includes(nextStatus)) {
        if (!tenureDone) {
            res.status(400).json({ error: 'Candidate has not completed the configured retention period' });
            return;
        }
    }
    if (nextStatus === 'paid') {
        res.status(409).json({ error: 'Record payment through the approved withdrawal request' });
        return;
    }
    if (nextStatus === 'pending' && tenureDone)
        nextStatus = 'eligible';
    const approvedAt = nextStatus === 'approved' ? new Date().toISOString() : existing.approved_at ? String(existing.approved_at) : null;
    const paidAt = nextStatus === 'paid' ? new Date().toISOString() : existing.paid_at ? String(existing.paid_at) : null;
    await db.prepare(`
    UPDATE recruiter_earnings
    SET vesting_days_required = ?,
        candidate_tenure_completed = ?,
        status = ?,
        approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END,
        approved_at = COALESCE(?, approved_at),
        paid_at = ?,
        notes = COALESCE(?, notes),
        updated_at = CURRENT_TIMESTAMP(3)
    WHERE id = ?
  `).run(
        vestingDays,
        tenureDone,
        nextStatus,
        nextStatus,
        req.user.id,
        approvedAt,
        paidAt,
        body.notes ?? null,
        id
    );
    await writeAuditLog(
        req.user,
        'INCENTIVE_STATUS_UPDATED',
        'recruiter_earning',
        id,
        { status: nextStatus, vesting_days_required: vestingDays }
    );
    await notifyUser(
        String(existing.recruiter_id),
        'Payment Update',
        `Incentive ₹${Number(existing.amount)} is now ${nextStatus.replace('_', ' ')}.`,
        String(existing.lead_id)
    );
    await db.exec('COMMIT');
    res.json({ ok: true });
});
app.get('/api/earnings/insights', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    const teamId = u.team_id ? String(u.team_id) : null;
    const amountRows = teamId
        ? await db.prepare(`
        SELECT e.recruiter_id, e.incentive_type, e.status, SUM(e.amount) as amt, COUNT(*) as cnt
        FROM recruiter_earnings e
        JOIN profiles p ON p.id = e.recruiter_id
        WHERE p.team_id = ? AND p.role = 'recruiter'
        GROUP BY e.recruiter_id, e.incentive_type, e.status
      `).all(teamId)
        : [];
    const bonusAmountRows = teamId
        ? await db.prepare(`
        SELECT lbc.recruiter_id, 'login_bonus' as incentive_type, lbc.status, SUM(lbc.amount) as amt, COUNT(*) as cnt
        FROM login_bonus_credits lbc
        JOIN profiles p ON p.id = lbc.recruiter_id
        WHERE p.team_id = ? AND p.role = 'recruiter'
        GROUP BY lbc.recruiter_id, lbc.status
      `).all(teamId)
        : await db.prepare(`
        SELECT lbc.recruiter_id, 'login_bonus' as incentive_type, lbc.status, SUM(lbc.amount) as amt, COUNT(*) as cnt
        FROM login_bonus_credits lbc
        WHERE lbc.recruiter_id = ?
        GROUP BY lbc.recruiter_id, lbc.status
      `).all(u.id);
    amountRows.push(...bonusAmountRows);
    const conversionRows = teamId
        ? await db.prepare(`
        SELECT e.recruiter_id, COUNT(DISTINCT e.lead_id) as conv
        FROM recruiter_earnings e
        JOIN profiles p ON p.id = e.recruiter_id
        WHERE p.team_id = ? AND p.role = 'recruiter'
        GROUP BY e.recruiter_id
      `).all(teamId)
        : [];
    const names = teamId
        ? await db.prepare("SELECT id, full_name FROM profiles WHERE team_id = ? AND role = 'recruiter' AND is_active = 1 ORDER BY full_name").all(teamId)
        : [{ id: u.id, full_name: u.full_name }];
    const convMap = new Map(conversionRows.map((r) => [String(r.recruiter_id), Number(r.conv)]));
    const board = names.map((n) => {
        const acc = { pending: 0, eligible: 0, approved: 0, paid: 0 };
        for (const r of amountRows) {
            if (String(r.recruiter_id) !== String(n.id))
                continue;
            const amt = Number(r.amt || 0);
            const st = String(r.status || 'pending');
            if (st === 'paid')
                acc.paid += amt;
            else if (st === 'approved')
                acc.approved += amt;
            else if (st === 'eligible')
                acc.eligible += amt;
            else
                acc.pending += amt;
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
    const total = Math.max(1, Math.round(await numericSetting('cross_team_referral_total', 1000)));
    const originPct = Math.min(90, Math.max(0, Math.round(await numericSetting('cross_team_origin_percent', 30))));
    res.json({
        amounts: {
            regular: Math.round(await numericSetting('regular_incentive', 700)),
            sharedPool: Math.round(await numericSetting('shared_pool_incentive', 500)),
            selfReferral: Math.round(await numericSetting('self_referral_incentive', 1000)),
            crossTeamConverting: total - Math.round((total * originPct) / 100),
            loginBonus: await loginBonusAmount(),
            loginBonusDays: await loginBonusDays(),
            retentionDays: await retentionDays(),
            incentivesEnabled: await incentivesEnabled(),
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
app.post('/api/leads/:id/reveal-contact', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    const leadId = String(req.params.id);
    const lead = await db
        .prepare('SELECT id, full_name, phone, email, assigned_to FROM candidate_leads WHERE id = ?')
        .get(leadId);
    if (!lead) {
        res.status(404).json({ error: 'Candidate lead not found' });
        return;
    }
    // Freelancers may only reveal contact details for candidates assigned to them
    if (String(lead.assigned_to || '') !== u.id) {
        await logSecurityEvent({
            actorId: u.id,
            actorName: u.full_name,
            actorRole: u.role,
            eventType: 'unauthorized_reveal_attempt',
            leadId,
            req,
            detail: { candidate_name: String(lead.full_name || ''), assigned_to: lead.assigned_to ? String(lead.assigned_to) : null },
        });
        await writeAuditLog(
            u,
            'UNAUTHORIZED_CONTACT_REVEAL',
            'candidate_lead',
            leadId,
            { candidate_name: lead.full_name }
        );
        res.status(403).json({ error: 'Access denied: candidate is not assigned to you' });
        return;
    }
    const recentReveals = await countSecurityEvents(u.id, ['contact_reveal'], 60);
    if (recentReveals >= CONTACT_REVEAL_LIMIT_PER_HOUR) {
        await logSecurityEvent({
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
    await logSecurityEvent({
        actorId: u.id,
        actorName: u.full_name,
        actorRole: u.role,
        eventType: 'contact_reveal',
        leadId,
        req,
        detail: { channel: 'manual_reveal', candidate_name: String(lead.full_name || '') },
    });
    await writeAuditLog(
        u,
        'CONTACT_REVEALED',
        'candidate_lead',
        leadId,
        { candidate_name: lead.full_name }
    );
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
app.post('/api/security/client-event', requireAuth, async (req, res) => {
    const u = req.user;
    const eventType = String(req.body?.event_type || '');
    if (!CLIENT_EVENT_TYPES.has(eventType)) {
        res.status(400).json({ error: 'Unsupported client event type' });
        return;
    }
    const recent = await countSecurityEvents(u.id, Array.from(CLIENT_EVENT_TYPES), 60);
    if (recent >= CLIENT_EVENT_LIMIT_PER_HOUR) {
        res.status(429).json({ error: 'Too many client events' });
        return;
    }
    await logSecurityEvent({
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
app.get('/api/admin/security/overview', requireAuth, requireRole('admin'), async (_req, res) => {
    const revealHistory = (await db.prepare(`
    SELECT se.*, cl.full_name as lead_name
    FROM security_events se
    LEFT JOIN candidate_leads cl ON cl.id = se.lead_id
    WHERE se.event_type = 'contact_reveal'
    ORDER BY se.created_at DESC
    LIMIT 200
  `).all()).map((r) => ({ ...r, detail: safeJson(r.detail) }));
    const events = (await db.prepare(`
    SELECT se.*, cl.full_name as lead_name
    FROM security_events se
    LEFT JOIN candidate_leads cl ON cl.id = se.lead_id
    ORDER BY se.created_at DESC
    LIMIT 300
  `).all()).map((r) => ({ ...r, detail: safeJson(r.detail) }));
    const loginHistory = (await db.prepare(`
    SELECT * FROM security_events
    WHERE event_type IN ('login_success', 'login_failed')
    ORDER BY created_at DESC
    LIMIT 200
  `).all()).map((r) => ({ ...r, detail: safeJson(r.detail) }));
    // Stateless 2-hour tokens: a profile seen active within the token TTL counts as an active session
    const sessionCutoff = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const sessions = await db.prepare(`
    SELECT p.id, p.full_name, p.email, p.role, p.last_active_at, t.name as team_name
    FROM profiles p
    LEFT JOIN teams t ON t.id = p.team_id
    WHERE p.is_active = 1 AND p.last_active_at IS NOT NULL AND p.last_active_at >= ?
    ORDER BY p.last_active_at DESC
  `).all(sessionCutoff);
    const freelancers = await db.prepare(`
    SELECT p.id, p.full_name, p.email, p.phone, p.is_active, p.can_export_data, p.last_active_at,
           t.name as team_name
    FROM profiles p
    LEFT JOIN teams t ON t.id = p.team_id
    WHERE p.role = 'recruiter'
    ORDER BY p.full_name
  `).all();
    res.json({ revealHistory, events, loginHistory, sessions, freelancers });
});
app.patch('/api/admin/users/:id/export-permission', requireAuth, requireRole('admin'), async (req, res) => {
    const targetId = String(req.params.id);
    const allowed = req.body?.can_export === true || req.body?.can_export === 1 || req.body?.can_export === 'true';
    const target = await db.prepare('SELECT id, full_name, role FROM profiles WHERE id = ?').get(targetId);
    if (!target) {
        res.status(404).json({ error: 'User not found' });
        return;
    }
    await db.prepare('UPDATE profiles SET can_export_data = ? WHERE id = ?').run(allowed ? 1 : 0, targetId);
    await writeAuditLog(req.user, 'EXPORT_PERMISSION_CHANGED', 'profile', targetId, {
        target_name: target.full_name,
        target_role: target.role,
        can_export: allowed,
    });
    res.json({ ok: true, can_export_data: allowed });
});
function safeJson(val) {
    try {
        return JSON.parse(String(val || '{}'));
    }
    catch {
        return {};
    }
}
// ======================== FOLLOW-UPS ========================
app.get('/api/follow-ups', requireAuth, async (req, res) => {
    const u = req.user;
    let where = '';
    const params = [];
    if (u.role === 'recruiter') {
        where = 'WHERE f.recruiter_id = ?';
        params.push(u.id);
    }
    else if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (owned.length === 0) {
            res.json([]);
            return;
        }
        const ph = owned.map(() => '?').join(',');
        where = `WHERE cl.team_id IN (${ph})`;
        params.push(...owned);
    }
    const rows = await db
        .prepare(`
      SELECT f.*, cl.full_name as lead_name, cl.phone as lead_phone, cl.preferred_language as lead_language, p.full_name as recruiter_name
      FROM follow_ups f
      JOIN candidate_leads cl ON cl.id = f.lead_id
      JOIN profiles p ON p.id = f.recruiter_id
      ${where}
      ORDER BY f.is_completed ASC, f.scheduled_at ASC
    `)
        .all(...params);
    res.json(rows.map((r) => ({
        ...r,
        lead_phone: u.role === 'recruiter' ? MASKED_CONTACT : r.lead_phone,
        is_completed: Boolean(r.is_completed),
    })));
});
app.patch('/api/follow-ups/:id/complete', requireAuth, async (req, res) => {
    const u = req.user;
    const id = String(req.params.id);
    const f = await db.prepare('SELECT * FROM follow_ups WHERE id = ?').get(id);
    if (!f) {
        res.status(404).json({ error: 'Follow-up not found' });
        return;
    }
    if (u.role === 'recruiter' && String(f.recruiter_id) !== u.id) {
        res.status(403).json({ error: 'Access denied' });
        return;
    }
    await db.prepare('UPDATE follow_ups SET is_completed = 1, completed_at = ? WHERE id = ?').run(new Date().toISOString(), id);
    res.json({ ok: true });
});
// ======================== TARGETS ========================
app.get('/api/targets', requireAuth, async (req, res) => {
    const u = req.user;
    let where = '';
    const params = [];
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        const ph = owned.map(() => '?').join(',');
        where = owned.length > 0 ? `WHERE rt.team_id IN (${ph}) OR rt.scope = 'global'` : `WHERE rt.scope = 'global'`;
        params.push(...owned);
    }
    else if (u.role === 'recruiter') {
        where = 'WHERE rt.recruiter_id = ? OR rt.team_id = ? OR rt.scope = "global"';
        params.push(u.id, u.team_id || '');
    }
    const rows = await db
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
app.post('/api/targets', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    const { scope, team_id, recruiter_id, period, calls_target, conversions_target, joined_target } = req.body || {};
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (!team_id || !owned.includes(String(team_id)) || scope === 'global') {
            res.status(403).json({ error: 'Team Leads can only set targets for their own team or team recruiters' });
            return;
        }
    }
    const id = crypto.randomUUID();
    await db.prepare(`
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
        await db.prepare('UPDATE teams SET daily_target = ? WHERE id = ?').run(Number(calls_target || 10), team_id);
    }
    if (scope === 'recruiter' && recruiter_id && period === 'daily') {
        await db.prepare('UPDATE profiles SET daily_target = ? WHERE id = ?').run(Number(calls_target || 10), recruiter_id);
    }
    await writeAuditLog(
        u,
        'TARGET_UPDATED',
        'recruitment_target',
        id,
        { scope, team_id, recruiter_id, period, calls_target }
    );
    res.status(201).json({ id });
});
// ======================== NOTIFICATIONS ========================
app.get('/api/notifications', requireAuth, async (req, res) => {
    const rows = await db
        .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY is_read ASC, created_at DESC LIMIT 40')
        .all(req.user.id);
    res.json(rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })));
});
app.patch('/api/notifications/:id/read', requireAuth, async (req, res) => {
    await db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(String(req.params.id), req.user.id);
    res.json({ ok: true });
});
app.post('/api/notifications/read-all', requireAuth, async (req, res) => {
    await db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
    res.json({ ok: true });
});
// ======================== TEAM UPDATES / ANNOUNCEMENTS ========================
app.get('/api/announcements/pending', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    const rows = await db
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
        .all(u.team_id ?? null, u.id);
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
app.get('/api/announcements/active', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    const rows = await db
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
        .all(u.team_id ?? null);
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
app.post('/api/announcements/:id/ack', requireAuth, requireRole('recruiter'), async (req, res) => {
    const u = req.user;
    const a = await db.prepare('SELECT * FROM announcements WHERE id = ?').get(String(req.params.id));
    if (!a || (a.team_id && String(a.team_id) !== String(u.team_id || ''))) {
        res.status(404).json({ error: 'Announcement not found' });
        return;
    }
    await db.prepare('INSERT IGNORE INTO announcement_acks (announcement_id, user_id) VALUES (?, ?)').run(String(a.id), u.id);
    res.json({ ok: true });
});
// ======================== ANALYTICS & REPORTS ========================
app.get('/api/analytics/summary', requireAuth, async (req, res) => {
    const u = req.user;
    const period = String(req.query.period || 'monthly');
    const teamIdFilter = req.query.teamId ? String(req.query.teamId) : null;
    let leadScopeSql = '1=1';
    const scopeParams = [];
    if (u.role === 'recruiter') {
        leadScopeSql = 'cl.assigned_to = ?';
        scopeParams.push(u.id);
    }
    else if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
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
        if (teamIdFilter && teamIdFilter !== 'all') {
            if (!owned.includes(teamIdFilter)) {
                res.status(403).json({ error: 'Cannot view analytics for another team' });
                return;
            }
            leadScopeSql = '(cl.team_id = ? OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id = ?))';
            scopeParams.push(teamIdFilter, teamIdFilter);
        }
        else {
            const ph = owned.map(() => '?').join(',');
            leadScopeSql = `cl.team_id IN (${ph})`;
            scopeParams.push(...owned);
        }
    }
    else if (teamIdFilter && teamIdFilter !== 'all') {
        leadScopeSql = 'cl.team_id = ?';
        scopeParams.push(teamIdFilter);
    }
    let dateClause = '';
    if (period === 'daily') {
        dateClause = "AND DATE(cl.updated_at) >= DATE_SUB(CURRENT_DATE, INTERVAL 1 DAY)";
    }
    else if (period === 'weekly') {
        dateClause = "AND DATE(cl.updated_at) >= DATE_SUB(CURRENT_DATE, INTERVAL 7 DAY)";
    }
    else if (period === 'monthly') {
        dateClause = "AND DATE(cl.updated_at) >= DATE_SUB(CURRENT_DATE, INTERVAL 30 DAY)";
    }
    const leads = await db
        .prepare(`SELECT cl.* FROM candidate_leads cl WHERE ${leadScopeSql} ${dateClause}`)
        .all(...scopeParams);
    const totalLeads = leads.length;
    const assignedLeads = leads.filter((l) => Boolean(l.assigned_to)).length;
    const unassignedLeads = totalLeads - assignedLeads;
    const pendingCalls = leads.filter((l) => ['New Lead', 'Not Reachable', 'Follow-up'].includes(String(l.status))).length;
    const interviews = leads.filter((l) => String(l.status) === 'Interview Scheduled').length;
    const conversions = leads.filter((l) => ['Selected', 'Offer Released', 'Joined'].includes(String(l.status))).length;
    const joined = leads.filter((l) => String(l.status) === 'Joined').length;
    const rejected = leads.filter((l) => String(l.status) === 'Rejected').length;
    const conversionRate = totalLeads > 0 ? Number(((conversions / totalLeads) * 100).toFixed(1)) : 0;
    const statusCounts = new Map();
    for (const s of VALID_STATUSES)
        statusCounts.set(s, 0);
    for (const l of leads) {
        const st = String(l.status);
        statusCounts.set(st, (statusCounts.get(st) || 0) + 1);
    }
    const statusBreakdown = Array.from(statusCounts.entries()).map(([status, count]) => ({ status, count }));
    const daysBack = period === 'daily' ? 3 : period === 'weekly' ? 7 : 14;
    const trendMap = new Map();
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
    const histRows = await db
        .prepare(`
      SELECT DATE(h.changed_at) as d, h.new_status
      FROM lead_status_history h
      JOIN candidate_leads cl ON cl.id = h.lead_id
      WHERE ${leadScopeSql} AND DATE(h.changed_at) >= DATE_SUB(CURRENT_DATE, INTERVAL ABS(CAST(? AS SIGNED)) DAY)
    `)
        .all(...scopeParams, `-${daysBack} days`);
    for (const h of histRows) {
        const dObj = new Date(h.d);
        const label = dObj.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
        const entry = Array.from(trendMap.values()).find((v) => v.date === label);
        if (entry) {
            entry.calls++;
            if (h.new_status === 'Interview Scheduled')
                entry.interviews++;
            if (['Selected', 'Offer Released', 'Joined'].includes(h.new_status))
                entry.conversions++;
            if (h.new_status === 'Joined')
                entry.joined++;
        }
    }
    let teamPerformance = [];
    if (u.role !== 'recruiter') {
        const teamQuery = u.role === 'admin'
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
           WHERE t.lead_id = ?
              OR EXISTS (
                SELECT 1 FROM team_lead_assignments tla
                WHERE tla.team_id = t.id AND tla.lead_id = ?
              )`;
        const teams = (u.role === 'admin' ? await db.prepare(teamQuery).all() : await db.prepare(teamQuery).all(u.id, u.id));
        teamPerformance = await Promise.all(teams.map(async t => {
            const tId = String(t.id);
            const tLeads = await db.prepare('SELECT * FROM candidate_leads WHERE team_id = ?').all(tId);
            const recCount = (await db.prepare("SELECT COUNT(*) as cnt FROM profiles WHERE team_id = ? AND role = 'recruiter' AND is_active = 1").get(tId)).cnt;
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
        }));
    }
    let recSql = `
    SELECT p.*, t.name as team_name
    FROM profiles p
    LEFT JOIN teams t ON t.id = p.team_id
    WHERE p.role = 'recruiter'
  `;
    const recParams = [];
    if (u.role === 'recruiter') {
        recSql += ' AND p.id = ?';
        recParams.push(u.id);
    }
    else if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (owned.length > 0) {
            recSql += ` AND p.team_id IN (${owned.map(() => '?').join(',')})`;
            recParams.push(...owned);
        }
    }
    else if (teamIdFilter && teamIdFilter !== 'all') {
        recSql += ' AND p.team_id = ?';
        recParams.push(teamIdFilter);
    }
    const recRows = await db.prepare(recSql).all(...recParams);
    const recruiterPerformance = (await Promise.all(recRows
        .map(async r => {
        const rId = String(r.id);
        const rLeads = await db.prepare('SELECT * FROM candidate_leads WHERE assigned_to = ?').all(rId);
        const followUpsDue = (await db.prepare('SELECT COUNT(*) as cnt FROM follow_ups WHERE recruiter_id = ? AND is_completed = 0').get(rId)).cnt;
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
    })))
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
app.get('/api/reports/export-data', requireAuth, async (req, res) => {
    const u = req.user;
    // Data export is admin-only by default; Team Leads need an explicit admin-granted permission.
    // Freelancers are always denied and the attempt is logged as a security event.
    if (u.role === 'recruiter' || (u.role === 'team_lead' && !u.can_export_data)) {
        await logSecurityEvent({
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
    const leads = await db
        .prepare(`${LEAD_SELECT_SQL} ORDER BY cl.created_at DESC`)
        .all();
    await writeAuditLog(req.user, 'REPORT_EXPORTED_EXCEL', 'report', 'recruitment-export', {
        record_count: leads.length,
    });
    res.json({ leads: leads.map(enrichLeadRow) });
});
// ======================== TEAM ACTIVITY FEED ========================
app.get('/api/team-activity', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    let scope = '';
    const params = [];
    if (u.role === 'team_lead') {
        const owned = await getLeadTeamIdsForLead(u.id);
        if (owned.length === 0) {
            res.json([]);
            return;
        }
        const ph = owned.map(() => '?').join(',');
        scope = `AND (cl.team_id IN (${ph}) OR cl.assigned_to IN (SELECT id FROM profiles WHERE team_id IN (${ph})))`;
        params.push(...owned, ...owned);
    }
    const history = await db
        .prepare(`
      SELECT h.id, h.lead_id, h.old_status, h.new_status, h.remark, h.changed_by_name, h.changed_at,
             cl.full_name AS lead_name, cl.status AS lead_status,
             cl.lead_kind, cl.slot, cl.referred_by
      FROM lead_status_history h
      JOIN candidate_leads cl ON cl.id = h.lead_id
      WHERE 1=1 ${scope}
      ORDER BY h.changed_at DESC LIMIT 150
    `)
        .all(...params);
    const remarks = await db
        .prepare(`
      SELECT r.id, r.lead_id, r.author_name, r.call_outcome, r.remark, r.created_at,
             cl.full_name AS lead_name, cl.status AS lead_status,
             cl.lead_kind, cl.slot, cl.referred_by
      FROM lead_remarks r
      JOIN candidate_leads cl ON cl.id = r.lead_id
      WHERE 1=1 ${scope}
      ORDER BY r.created_at DESC LIMIT 150
    `)
        .all(...params);
    const sourceOf = (r) => ['self_referral', 'cross_team'].includes(String(r.lead_kind || '')) ||
        String(r.slot || '') === 'slot3_referral' ||
        Boolean(r.referred_by)
        ? 'Referral'
        : 'Assigned Lead';
    const items = [
        ...history.map((r) => ({
            id: `h-${String(r.id)}`,
            kind: 'status',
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
            kind: 'remark',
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
app.get('/api/audit-logs', requireAuth, requireRole('admin', 'team_lead'), async (req, res) => {
    const u = req.user;
    let rows = [];
    if (u.role === 'admin') {
        rows = await db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all();
    }
    else {
        const owned = await getLeadTeamIdsForLead(u.id);
        const allLogs = await db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 300').all();
        rows = allLogs.filter((l) => {
            if (String(l.actor_id || '') === u.id)
                return true;
            try {
                const d = JSON.parse(String(l.details || '{}'));
                return d.team_id && owned.includes(String(d.team_id));
            }
            catch {
                return false;
            }
        });
    }
    res.json(rows.map((r) => {
        let details = {};
        try {
            details = JSON.parse(String(r.details || '{}'));
        }
        catch {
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
    }));
});
// Serve the built SPA (dist/) alongside the API so one origin powers the whole app
const DIST_DIR = fileURLToPath(new URL('../dist/', import.meta.url));
if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.use((req, res, next) => {
        if (req.method !== 'GET' || req.path.startsWith('/api/'))
            return next();
        res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
}
app.use((err, req, res, next) => {
    if (res.headersSent) {
        next(err);
        return;
    }
    const statusCode = Number(err.statusCode || err.status) || 500;
    const referenceId = crypto.randomUUID();
    const loggedError = err.type === 'entity.parse.failed'
        ? { name: err.name, message: err.message, type: err.type }
        : err;
    console.error(`[API ${referenceId}] ${req.method} ${req.path} failed:`, loggedError);
    const error = statusCode >= 500 && process.env.NODE_ENV === 'production'
        ? `An unexpected server error occurred. Reference: ${referenceId}`
        : String(err.message || 'Unexpected server error');
    res.status(statusCode).json({ error });
});
const PORT = Number(process.env.PORT || 4000);
await initializeDatabase();
if (process.env.SEED_DEMO === 'true') {
    await withDatabaseContext(seedDemoData);
}
await withDatabaseContext(runAutomation);
setInterval(() => {
    withDatabaseContext(runAutomation).catch((error) => {
        console.error('Scheduled MySQL automation failed:', error);
    });
}, 60 * 60 * 1000).unref();
app.listen(PORT, () => {
    console.log(`[Autorecruiter API] Running on http://localhost:${PORT} (MySQL persistence active)`);
});
