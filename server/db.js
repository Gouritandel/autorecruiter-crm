import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import mysql from 'mysql2/promise';
import { getSecureConnectionOptions } from '../scripts/mysql-security.js';
import { jobCodeForId } from './jobCode.js';

const isTest = process.env.NODE_ENV === 'test';
const envPrefix = isTest ? 'MYSQL_TEST_' : 'MYSQL_';
const setting = (name, fallback = '') => process.env[`${envPrefix}${name}`] || fallback;
const database = setting('DATABASE');
const user = setting('USER');
const password = setting('PASSWORD');

if (!database || !user || !password) {
  throw new Error(`${envPrefix}DATABASE, ${envPrefix}USER, and ${envPrefix}PASSWORD must be configured before starting the API.`);
}
if (isTest && database !== 'autorecruiter_test') {
  throw new Error('Tests may only use the isolated autorecruiter_test database.');
}

const pool = mysql.createPool({
  host: setting('HOST', '127.0.0.1'),
  port: Number(setting('PORT', '3306')),
  database,
  user,
  password,
  waitForConnections: true,
  connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT || 10),
  queueLimit: 0,
  connectTimeout: 5000,
  dateStrings: true,
  timezone: 'Z',
  ...getSecureConnectionOptions(),
});

const transactionContext = new AsyncLocalStorage();

function currentConnection() {
  return transactionContext.getStore()?.connection || null;
}

function normalizeMysqlParameter(value) {
  if (typeof value !== 'string') return value;
  const isoTimestamp = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)(Z|[+-]\d{2}:\d{2})$/);
  if (isoTimestamp) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString().replace('T', ' ').replace(/Z$/, '');
  }
  const localTimestamp = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(\.\d{1,3})?)?$/);
  if (localTimestamp) {
    return `${localTimestamp[1]} ${localTimestamp[2]}:${localTimestamp[3] || '00'}${localTimestamp[4] || ''}`;
  }
  return value;
}

async function execute(sql, params = []) {
  const executor = currentConnection() || pool;
  return executor.execute(sql, params.map(normalizeMysqlParameter));
}

async function closeTransaction(action) {
  const context = transactionContext.getStore();
  if (!context?.connection) throw new Error(`${action} requested without an active MySQL transaction.`);
  const connection = context.connection;
  if (action === 'COMMIT') {
    await connection.commit();
    context.connection = null;
    connection.release();
    return;
  }
  try {
    await connection.rollback();
  } catch (error) {
    context.connection = null;
    connection.destroy();
    throw error;
  }
  context.connection = null;
  connection.release();
}

export async function withDatabaseContext(callback) {
  return transactionContext.run({ connection: null }, callback);
}

export function databaseContextMiddleware(_req, res, next) {
  const context = { connection: null };
  transactionContext.run(context, () => {
    res.once('finish', () => {
      if (!context.connection) return;
      const connection = context.connection;
      context.connection = null;
      connection.rollback()
        .then(() => connection.release())
        .catch((error) => {
          connection.destroy();
          console.error('Failed to roll back an unfinished request transaction:', error);
        });
    });
    next();
  });
}

export const db = {
  prepare(sql) {
    return {
      async get(...params) {
        const [rows] = await execute(sql, params);
        return rows[0];
      },
      async all(...params) {
        const [rows] = await execute(sql, params);
        return rows;
      },
      async run(...params) {
        const [result] = await execute(sql, params);
        return {
          changes: Number(result.affectedRows || 0),
          lastInsertRowid: result.insertId,
        };
      },
    };
  },
  async exec(sql) {
    const command = String(sql).trim().replace(/;$/, '').toUpperCase();
    if (command === 'BEGIN') {
      const context = transactionContext.getStore();
      if (!context) throw new Error('A MySQL transaction must run inside a request or database context.');
      if (context.connection) throw new Error('Nested MySQL transactions are not supported.');
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        context.connection = connection;
      } catch (error) {
        connection.release();
        throw error;
      }
      return;
    }
    if (command === 'COMMIT') return closeTransaction('COMMIT');
    if (command === 'ROLLBACK') return closeTransaction('ROLLBACK');
    const connection = currentConnection() || pool;
    await connection.query(sql);
  },
};

const defaultSettings = {
  batch_size: '5',
  daily_lead_limit: '10',
  retention_days: '30',
  incentives_enabled: '1',
  regular_incentive: '700',
  shared_pool_incentive: '500',
  self_referral_incentive: '1000',
  cross_team_referral_total: '1000',
  cross_team_origin_percent: '30',
  cross_team_converting_percent: '70',
  pending_pool_days: '2',
  login_bonus_amount: '500',
  login_bonus_days: '8',
  withdrawal_lock_days: '30',
  tds_percent: '2',
  platform_fee_percent: '0.02',
};

const schemaPath = fileURLToPath(new URL('./schema.sql', import.meta.url));

export async function initializeDatabase() {
  const connection = await pool.getConnection();
  try {
    await connection.query('SELECT 1');
    const schema = fs.readFileSync(schemaPath, 'utf8');
    for (const statement of schema.split(/;\s*(?:\r?\n|$)/).map((part) => part.trim()).filter(Boolean)) {
      await connection.query(statement);
    }
    const [priorityColumns] = await connection.execute(
      "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'job_openings' AND COLUMN_NAME = 'is_priority'",
      [database]
    );
    if (priorityColumns.length === 0) {
      await connection.query('ALTER TABLE job_openings ADD COLUMN is_priority tinyint(1) NOT NULL DEFAULT 0');
    }
    for (const [key, value] of Object.entries(defaultSettings)) {
      await connection.execute('INSERT IGNORE INTO portal_settings (`key`, value) VALUES (?, ?)', [key, value]);
    }
    const columnAdds = [
      ['profiles', 'payout_method', "ADD COLUMN payout_method varchar(16) NOT NULL DEFAULT ''"],
      ['profiles', 'pan_name', "ADD COLUMN pan_name longtext NOT NULL DEFAULT ('')"],
      ['profiles', 'pan_number', "ADD COLUMN pan_number varchar(10) NOT NULL DEFAULT ''"],
      ['profiles', 'bank_name', "ADD COLUMN bank_name longtext NOT NULL DEFAULT ('')"],
      ['profiles', 'bank_account_name', "ADD COLUMN bank_account_name longtext NOT NULL DEFAULT ('')"],
      ['profiles', 'bank_account_number', "ADD COLUMN bank_account_number longtext NOT NULL DEFAULT ('')"],
      ['profiles', 'bank_ifsc', "ADD COLUMN bank_ifsc varchar(32) NOT NULL DEFAULT ''"],
      ['profiles', 'bank_branch', "ADD COLUMN bank_branch longtext NOT NULL DEFAULT ('')"],
      ['profiles', 'upi_id', "ADD COLUMN upi_id varchar(191) NOT NULL DEFAULT ''"],
      ['profiles', 'razorpay_fund_account_id', 'ADD COLUMN razorpay_fund_account_id varchar(191) DEFAULT NULL'],
      ['profiles', 'payout_verified', 'ADD COLUMN payout_verified tinyint(1) NOT NULL DEFAULT 0'],
      ['payout_requests', 'gross_amount_paise', 'ADD COLUMN gross_amount_paise bigint NOT NULL DEFAULT 0'],
      ['payout_requests', 'tds_amount_paise', 'ADD COLUMN tds_amount_paise bigint NOT NULL DEFAULT 0'],
      ['payout_requests', 'platform_fee_paise', 'ADD COLUMN platform_fee_paise bigint NOT NULL DEFAULT 0'],
      ['payout_requests', 'platform_fee_percent', 'ADD COLUMN platform_fee_percent decimal(7,4) NOT NULL DEFAULT 0.0200'],
      ['payout_requests', 'net_amount_paise', 'ADD COLUMN net_amount_paise bigint NOT NULL DEFAULT 0'],
      ['payout_requests', 'payout_id', 'ADD COLUMN payout_id varchar(191) DEFAULT NULL'],
      ['payout_requests', 'transaction_reference', 'ADD COLUMN transaction_reference varchar(191) DEFAULT NULL'],
      ['payout_requests', 'utr', 'ADD COLUMN utr varchar(191) DEFAULT NULL'],
      ['payout_requests', 'idempotency_key', 'ADD COLUMN idempotency_key varchar(191) DEFAULT NULL'],
      ['payout_requests', 'failure_reason', "ADD COLUMN failure_reason longtext NOT NULL DEFAULT ('')"],
      ['payout_requests', 'requester_name', "ADD COLUMN requester_name longtext NOT NULL DEFAULT ('')"],
      ['payout_requests', 'requester_pan_name', "ADD COLUMN requester_pan_name longtext NOT NULL DEFAULT ('')"],
      ['payout_requests', 'requester_pan_number', "ADD COLUMN requester_pan_number varchar(10) NOT NULL DEFAULT ''"],
      ['payout_requests', 'requester_bank_name', "ADD COLUMN requester_bank_name longtext NOT NULL DEFAULT ('')"],
      ['payout_requests', 'requester_bank_account_name', "ADD COLUMN requester_bank_account_name longtext NOT NULL DEFAULT ('')"],
      ['payout_requests', 'requester_bank_account_number', "ADD COLUMN requester_bank_account_number longtext NOT NULL DEFAULT ('')"],
      ['payout_requests', 'requester_bank_ifsc', "ADD COLUMN requester_bank_ifsc varchar(32) NOT NULL DEFAULT ''"],
      ['payout_requests', 'requester_bank_branch', "ADD COLUMN requester_bank_branch longtext NOT NULL DEFAULT ('')"],
      ['payout_requests', 'requester_upi_id', "ADD COLUMN requester_upi_id varchar(191) NOT NULL DEFAULT ''"],
    ];
    for (const [table, column, alterSql] of columnAdds) {
      const [exists] = await connection.execute(
        'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [database, table, column]
      );
      if (exists.length === 0) await connection.query(`ALTER TABLE ${table} ${alterSql}`);
    }
    const [jobs] = await connection.execute("SELECT id FROM job_openings WHERE job_code IS NULL OR job_code = ''");
    for (const job of jobs) {
      await connection.execute('UPDATE job_openings SET job_code = ? WHERE id = ?', [jobCodeForId(job.id), job.id]);
    }
    await connection.execute(`
      INSERT IGNORE INTO team_lead_assignments (team_id, lead_id)
      SELECT t.id, p.id
      FROM teams t
      JOIN profiles p ON p.id = t.lead_id AND p.role = 'team_lead'
      WHERE t.lead_id IS NOT NULL AND t.lead_id != ''
    `);
    const [tables] = await connection.execute(
      'SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = ?',
      [database, 'BASE TABLE']
    );
    if (Number(tables[0].count) !== 30) {
      throw new Error(`MySQL schema validation failed: expected 30 tables, found ${tables[0].count}.`);
    }
    const [foreignKeys] = await connection.execute(
      'SELECT COUNT(*) AS count FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ?',
      [database]
    );
    if (Number(foreignKeys[0].count) !== 64) {
      throw new Error(`MySQL schema validation failed: expected 64 foreign keys, found ${foreignKeys[0].count}.`);
    }
  } finally {
    connection.release();
  }
}

export async function closeDatabase() {
  const context = transactionContext.getStore();
  if (context?.connection) await closeTransaction('ROLLBACK');
  await pool.end();
}

export async function getSetting(key, fallback = '') {
  const row = await db.prepare('SELECT value FROM portal_settings WHERE `key` = ?').get(key);
  return row?.value ?? fallback;
}

export async function getSettings() {
  const rows = await db.prepare('SELECT `key`, value FROM portal_settings').all();
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}
