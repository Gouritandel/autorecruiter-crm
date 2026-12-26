import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import 'dotenv/config';
import mysql from 'mysql2/promise';
import { getSecureConnectionOptions, getTrustedServerPublicKeyPath } from './mysql-security.js';

function readHidden(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Run this command in an interactive terminal so the MySQL admin password can be entered privately.');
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
          reject(new Error('MySQL setup cancelled.'));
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
        if (byte === 8 || byte === 127) {
          value = value.slice(0, -1);
          continue;
        }
        if (byte >= 32) value += String.fromCharCode(byte);
      }
    };

    input.on('data', onData);
  });
}

function setEnvValues(filePath, values) {
  const examplePath = path.resolve('.env.example');
  let contents = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, 'utf8')
    : fs.existsSync(examplePath)
      ? fs.readFileSync(examplePath, 'utf8')
      : '';

  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`;
    const expression = new RegExp(`^${key}=.*$`, 'm');
    contents = expression.test(contents)
      ? contents.replace(expression, line)
      : `${contents.trimEnd()}\n${line}\n`;
  }

  fs.writeFileSync(filePath, contents, { encoding: 'utf8', mode: 0o600 });
}

const host = process.env.MYSQL_HOST || '127.0.0.1';
const port = Number(process.env.MYSQL_PORT || 3306);
const database = process.env.MYSQL_DATABASE || 'autorecruiter';
const appUser = process.env.MYSQL_USER || 'autorecruiter_app';
const appHost = '127.0.0.1';
if (!/^[A-Za-z0-9_]+$/.test(database) || !/^[A-Za-z0-9_]+$/.test(appUser)) {
  throw new Error('MYSQL_DATABASE and MYSQL_USER may contain only letters, numbers, and underscores.');
}

const adminPassword = await readHidden('MySQL admin password (input hidden): ');
const appPassword = crypto.randomBytes(32).toString('hex');
const secureConnectionOptions = getSecureConnectionOptions();
const connection = await mysql.createConnection({
  host,
  port,
  user: 'root',
  password: adminPassword,
  connectTimeout: 5000,
  ...secureConnectionOptions,
});

try {
  await connection.query(
    `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
  );
  await connection.query(
    `CREATE USER IF NOT EXISTS '${appUser}'@'${appHost}' IDENTIFIED BY ?`,
    [appPassword]
  );
  await connection.query(
    `ALTER USER '${appUser}'@'${appHost}' IDENTIFIED BY ?`,
    [appPassword]
  );
  await connection.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, CREATE TEMPORARY TABLES ON \`${database}\`.* TO '${appUser}'@'${appHost}'`
  );

  const appConnection = await mysql.createConnection({
    host,
    port,
    user: appUser,
    password: appPassword,
    database,
    connectTimeout: 5000,
    ...secureConnectionOptions,
  });
  try {
    await appConnection.query('SELECT 1');
  } finally {
    await appConnection.end();
  }

  const envValues = {
    MYSQL_HOST: host,
    MYSQL_PORT: String(port),
    MYSQL_DATABASE: database,
    MYSQL_USER: appUser,
    MYSQL_PASSWORD: appPassword,
  };
  if (!process.env.MYSQL_SSL_CA_PATH?.trim()) {
    const publicKeyPath = path.resolve('server', 'data', 'mysql-server-public.pem');
    const trustedKeyPath = getTrustedServerPublicKeyPath();
    fs.mkdirSync(path.dirname(publicKeyPath), { recursive: true });
    if (path.resolve(trustedKeyPath).toLowerCase() !== publicKeyPath.toLowerCase()) {
      fs.copyFileSync(trustedKeyPath, publicKeyPath);
    }
    fs.accessSync(publicKeyPath, fs.constants.R_OK);
    envValues.MYSQL_SERVER_PUBLIC_KEY_PATH = publicKeyPath;
  }

  setEnvValues(path.resolve('.env'), envValues);
  console.log(`MySQL database and app login are ready. Local settings saved in ${path.resolve('.env')}.`);
} finally {
  await connection.end();
}
