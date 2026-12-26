import crypto from 'node:crypto';
import 'dotenv/config';
import { db } from './db.js';
const configuredSecret = process.env.PORTAL_JWT_SECRET?.trim();
if (process.env.NODE_ENV === 'production' && (!configuredSecret || configuredSecret.length < 32)) {
    throw new Error('PORTAL_JWT_SECRET must be set to at least 32 characters in production');
}
const TOKEN_SECRET = configuredSecret || 'local-development-only-signing-key-reqra';
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours server-side hard TTL
export function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
}
export function verifyPassword(password, stored) {
    const parts = stored.split(':');
    if (parts.length !== 2)
        return false;
    const [salt, originalHash] = parts;
    const derived = crypto.scryptSync(password, salt, 64);
    const originalBuf = Buffer.from(originalHash, 'hex');
    if (derived.length !== originalBuf.length)
        return false;
    return crypto.timingSafeEqual(derived, originalBuf);
}
export function signToken(userId, role) {
    const now = Date.now();
    const expiresAt = now + TOKEN_TTL_MS;
    const payload = Buffer.from(JSON.stringify({ sub: userId, role, iat: now, exp: expiresAt })).toString('base64url');
    const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
    return { token: `${payload}.${sig}`, expiresAt };
}
export function verifyToken(token) {
    const parts = token.split('.');
    if (parts.length !== 2)
        return null;
    const [payload, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        return null;
    }
    try {
        const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) {
            return null;
        }
        return parsed;
    }
    catch {
        return null;
    }
}
export function mapProfileRow(row) {
    let langs = [];
    try {
        langs = JSON.parse(String(row.languages || '[]'));
    }
    catch {
        langs = [];
    }
    return {
        id: String(row.id),
        full_name: String(row.full_name),
        email: String(row.email),
        phone: String(row.phone || ''),
        role: row.role,
        team_id: row.team_id ? String(row.team_id) : null,
        languages: langs,
        city: String(row.city || ''),
        region: String(row.region || ''),
        daily_target: row.role === 'recruiter' ? Number(row.daily_target || 10) : 0,
        weekly_target: row.role === 'recruiter' ? Number(row.weekly_target || 50) : 0,
        monthly_target: row.role === 'recruiter' ? Number(row.monthly_target || 200) : 0,
        notice_period_days: 0,
        notice_start_date: String(row.notice_start_date || row.created_at || new Date().toISOString()),
        is_active: Boolean(row.is_active),
        can_export_data: Boolean(row.can_export_data),
        last_active_at: row.last_active_at ? String(row.last_active_at) : null,
        created_at: String(row.created_at),
    };
}
export async function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
        res.status(401).json({ error: 'Authentication required' });
        return;
    }
    const decoded = verifyToken(token);
    if (!decoded) {
        res.status(401).json({ error: 'Session expired or invalid token' });
        return;
    }
    const row = await db.prepare('SELECT * FROM profiles WHERE id = ?').get(decoded.sub);
    if (!row || !row.is_active) {
        res.status(403).json({ error: 'Account is deactivated or unavailable' });
        return;
    }
    const activeNow = new Date().toISOString();
    await db.prepare('UPDATE profiles SET last_active_at = ? WHERE id = ?').run(activeNow, decoded.sub);
    if (row.role === 'recruiter') {
        await db.prepare("UPDATE freelancer_work_sessions SET last_seen_at = ? WHERE recruiter_id = ? AND status = 'active'").run(activeNow, decoded.sub);
    }
    req.user = mapProfileRow(row);
    next();
}
export function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user || !roles.includes(req.user.role)) {
            res.status(403).json({ error: 'Access denied for your role' });
            return;
        }
        next();
    };
}
