import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import 'dotenv/config';
import test from 'node:test';
import { removeUnpaidConversionIncentives } from './earningsLedger.js';

const hasTestDatabase = process.env.MYSQL_TEST_DATABASE === 'autorecruiter_test' &&
  Boolean(process.env.MYSQL_TEST_USER && process.env.MYSQL_TEST_PASSWORD);

test('MySQL backend integration uses only the isolated test database', { skip: !hasTestDatabase }, async (t) => {
  process.env.NODE_ENV = 'test';
  const { closeDatabase, db, initializeDatabase, withDatabaseContext } = await import('./db.js');
  await initializeDatabase();
  t.after(() => closeDatabase());

  await t.test('creates the application schema with its foreign keys', async () => {
    const tables = await db.prepare(
      'SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = ?'
    ).get('autorecruiter_test', 'BASE TABLE');
    const foreignKeys = await db.prepare(
      'SELECT COUNT(*) AS count FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ?'
    ).get('autorecruiter_test');
    assert.equal(Number(tables.count), 27);
    assert.equal(Number(foreignKeys.count), 61);
  });

  await t.test('assigns more than one Team Lead to a team', async () => {
    const teamId = crypto.randomUUID();
    const leadIds = [crypto.randomUUID(), crypto.randomUUID()];
    try {
      await db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run(teamId, `Integration Team ${teamId}`);
      for (const [index, leadId] of leadIds.entries()) {
        await db.prepare(`
          INSERT INTO profiles (id, full_name, email, password_hash, role)
          VALUES (?, ?, ?, 'test-only', 'team_lead')
        `).run(leadId, `Integration Team Lead ${index + 1}`, `${leadId}@integration.invalid`);
        await db.prepare(
          'INSERT INTO team_lead_assignments (team_id, lead_id) VALUES (?, ?)'
        ).run(teamId, leadId);
      }
      const assigned = await db.prepare(
        'SELECT lead_id FROM team_lead_assignments WHERE team_id = ? ORDER BY lead_id'
      ).all(teamId);
      assert.deepEqual(assigned.map((row) => row.lead_id).sort(), leadIds.sort());
      const visibleLeads = await db.prepare(`
        SELECT DISTINCT p.id
        FROM profiles p
        WHERE p.role = 'team_lead' AND p.is_active = 1
          AND EXISTS (
            SELECT 1 FROM team_lead_assignments tla
            WHERE tla.team_id = ? AND tla.lead_id = p.id
          )
      `).all(teamId);
      assert.deepEqual(visibleLeads.map((row) => row.id).sort(), leadIds.sort());
    } finally {
      await db.prepare('DELETE FROM teams WHERE id = ?').run(teamId);
      for (const leadId of leadIds) await db.prepare('DELETE FROM profiles WHERE id = ?').run(leadId);
    }
  });

  await t.test('executes prepared reads and writes inside a rollback-safe transaction', async () => {
    const key = `integration_${crypto.randomUUID()}`;
    await withDatabaseContext(async () => {
      await db.exec('BEGIN');
      try {
        await db.prepare('INSERT INTO portal_settings (`key`, value) VALUES (?, ?)').run(key, 'before');
        await db.prepare('UPDATE portal_settings SET value = ? WHERE `key` = ?').run('after', key);
        const row = await db.prepare('SELECT value FROM portal_settings WHERE `key` = ?').get(key);
        assert.equal(row.value, 'after');
        await db.exec('ROLLBACK');
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    });
    const row = await db.prepare('SELECT value FROM portal_settings WHERE `key` = ?').get(key);
    assert.equal(row, undefined);
  });

  await t.test('converts ISO timestamps for MySQL datetime columns and keeps dates date-only', async () => {
    const id = crypto.randomUUID();
    const timestamp = '2026-12-25T07:15:41.238Z';
    await withDatabaseContext(async () => {
      await db.exec('BEGIN');
      try {
        await db.prepare(`
          INSERT INTO profiles (id, full_name, email, password_hash, role, notice_start_date, last_active_at)
          VALUES (?, 'Date Format Check', ?, 'test-only', 'recruiter', ?, ?)
        `).run(id, `${id}@integration.invalid`, timestamp.slice(0, 10), timestamp);
        const row = await db.prepare(
          'SELECT notice_start_date, last_active_at FROM profiles WHERE id = ?'
        ).get(id);
        assert.equal(row.notice_start_date, '2026-12-25');
        assert.equal(row.last_active_at, '2026-12-25 07:15:41.238');
        await db.exec('ROLLBACK');
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    });
  });

  await t.test('prevents two recruiters from claiming the same candidate', async () => {
    const candidateId = crypto.randomUUID();
    const recruiterIds = [crypto.randomUUID(), crypto.randomUUID()];
    const suffix = crypto.randomUUID();
    try {
      for (const [index, id] of recruiterIds.entries()) {
        await db.prepare(`
          INSERT INTO profiles (id, full_name, email, password_hash, role)
          VALUES (?, ?, ?, ?, 'recruiter')
        `).run(id, `Integration Recruiter ${index + 1}`, `${id}@integration.invalid`, 'test-only');
      }
      await db.prepare(`
        INSERT INTO candidate_leads (id, full_name, phone, normalized_phone, preferred_language, is_shared_pool, consent_given)
        VALUES (?, 'Integration Candidate', ?, ?, 'English', 1, 1)
      `).run(candidateId, `+91000${suffix.slice(0, 10)}`, suffix);

      const claim = (recruiterId) => withDatabaseContext(async () => {
        await db.exec('BEGIN');
        try {
          const result = await db.prepare(`
            UPDATE candidate_leads
            SET assigned_to = ?, is_shared_pool = 0, updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = ? AND assigned_to IS NULL AND is_shared_pool = 1
          `).run(recruiterId, candidateId);
          await db.exec('COMMIT');
          return Number(result.changes);
        } catch (error) {
          await db.exec('ROLLBACK');
          throw error;
        }
      });

      const results = await Promise.all(recruiterIds.map(claim));
      assert.deepEqual(results.sort(), [0, 1]);
      const winner = await db.prepare('SELECT assigned_to FROM candidate_leads WHERE id = ?').get(candidateId);
      assert.ok(recruiterIds.includes(winner.assigned_to));
    } finally {
      await db.prepare('DELETE FROM candidate_leads WHERE id = ?').run(candidateId);
      for (const id of recruiterIds) await db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    }
  });

  await t.test('rejection removes unpaid incentives but preserves approved and paid records', async () => {
    const candidateId = crypto.randomUUID();
    const recruiterId = crypto.randomUUID();
    const suffix = crypto.randomUUID();
    const earningIds = [];
    const requestId = crypto.randomUUID();
    try {
      await db.prepare(`
        INSERT INTO profiles (id, full_name, email, password_hash, role)
        VALUES (?, 'Integration Recruiter', ?, 'test-only', 'recruiter')
      `).run(recruiterId, `${recruiterId}@integration.invalid`);
      await db.prepare(`
        INSERT INTO candidate_leads (id, full_name, phone, normalized_phone, preferred_language, is_shared_pool, consent_given)
        VALUES (?, 'Rejected Integration Candidate', ?, ?, 'English', 1, 1)
      `).run(candidateId, `+91000${suffix.slice(0, 10)}`, suffix);

      for (const status of ['pending', 'eligible', 'approved', 'paid']) {
        const earningId = crypto.randomUUID();
        earningIds.push(earningId);
        await db.prepare(`
          INSERT INTO recruiter_earnings (id, recruiter_id, lead_id, incentive_type, amount, candidate_joined_at, status)
          VALUES (?, ?, ?, 'regular', 500, CURRENT_TIMESTAMP(3), ?)
        `).run(earningId, recruiterId, candidateId, status);
      }
      await db.prepare(`
        INSERT INTO payout_requests (id, recruiter_id, amount, status)
        VALUES (?, ?, 100, 'pending')
      `).run(requestId, recruiterId);
      await db.prepare(`
        INSERT INTO payout_request_items (id, payout_request_id, source_type, source_id, amount)
        VALUES (?, ?, 'conversion', ?, 100)
      `).run(crypto.randomUUID(), requestId, earningIds[0]);

      assert.equal(await removeUnpaidConversionIncentives(db, candidateId, recruiterId), 2);
      const remaining = await db.prepare(
        'SELECT status FROM recruiter_earnings WHERE lead_id = ? ORDER BY status'
      ).all(candidateId);
      assert.deepEqual(remaining.map((earning) => earning.status), ['approved', 'paid']);
      const payout = await db.prepare('SELECT status, notes FROM payout_requests WHERE id = ?').get(requestId);
      assert.equal(payout.status, 'rejected');
      assert.match(payout.notes, /candidate incentive .* removed after candidate rejection/);
    } finally {
      await db.prepare('DELETE FROM candidate_leads WHERE id = ?').run(candidateId);
      await db.prepare('DELETE FROM profiles WHERE id = ?').run(recruiterId);
    }
  });
});
