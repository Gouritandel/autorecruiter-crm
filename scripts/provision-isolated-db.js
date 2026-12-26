import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import 'dotenv/config';
import mysql from 'mysql2/promise';
import { getSecureConnectionOptions } from './mysql-security.js';

function readHidden(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Run this command in an interactive terminal so the MySQL administrator password stays hidden.');
  }

  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let value = '';
    process.stdout.write(prompt);
    input.setRawMode(true);
    input.resume();
    const onData = (chunk) => {
      for (const byte of chunk) {
        if (byte === 3) {
          input.setRawMode(false);
          input.pause();
          input.removeListener('data', onData);
          process.stdout.write('\n');
          reject(new Error('MySQL test-database setup cancelled.'));
          return;
        }
        if (byte === 13 || byte === 10) {
          input.setRawMode(false);
          input.pause();
          input.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (byte === 8 || byte === 127) value = value.slice(0, -1);
        else if (byte >= 32) value += String.fromCharCode(byte);
      }
    };
    input.on('data', onData);
  });
}

function saveTestSettings(filePath, settings) {
  let contents = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  for (const [key, value] of Object.entries(settings)) {
    const line = `${key}=${value}`;
    const expression = new RegExp(`^${key}=.*$`, 'm');
    contents = expression.test(contents)
      ? contents.replace(expression, line)
      : `${contents.trimEnd()}\n${line}\n`;
  }
  fs.writeFileSync(filePath, contents, { encoding: 'utf8', mode: 0o600 });
}

const host = process.env.MYSQL_HOST || '127.0.0.1';
if (!['127.0.0.1', 'localhost'].includes(host)) {
  throw new Error('The isolated MySQL test database may only be provisioned on localhost.');
}
const port = Number(process.env.MYSQL_PORT || 3306);
const database = 'autorecruiter_test';
const testUser = 'autorecruiter_test_app';
const userHost = '127.0.0.1';
const testPassword = crypto.randomBytes(32).toString('hex');
const adminPassword = await readHidden('MySQL administrator password (input hidden): ');
const admin = await mysql.createConnection({
  host,
  port,
  user: 'root',
  password: adminPassword,
  connectTimeout: 5000,
  ...getSecureConnectionOptions(),
});

try {
  await admin.query(
    `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin`
  );
  await admin.query(
    `CREATE USER IF NOT EXISTS '${testUser}'@'${userHost}' IDENTIFIED BY ?`,
    [testPassword]
  );
  await admin.query(
    `ALTER USER '${testUser}'@'${userHost}' IDENTIFIED BY ?`,
    [testPassword]
  );
  await admin.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES, CREATE TEMPORARY TABLES ON \`${database}\`.* TO '${testUser}'@'${userHost}'`
  );

  const testConnection = await mysql.createConnection({
    host,
    port,
    user: testUser,
    password: testPassword,
    database,
    connectTimeout: 5000,
    ...getSecureConnectionOptions(),
  });
  try {
    await testConnection.query('SELECT 1');
  } finally {
    await testConnection.end();
  }

  saveTestSettings(path.resolve('.env'), {
    MYSQL_TEST_HOST: host,
    MYSQL_TEST_PORT: String(port),
    MYSQL_TEST_DATABASE: database,
    MYSQL_TEST_USER: testUser,
    MYSQL_TEST_PASSWORD: testPassword,
  });
  console.log('Isolated MySQL test database and least-privilege test login are ready; settings saved locally.');
} finally {
  await admin.end();
}
