import { StringDecoder } from 'node:string_decoder';
import process from 'node:process';
import 'dotenv/config';
import { db, closeDatabase } from '../server/db.js';
import { hashPassword } from '../server/auth.js';

function readHidden(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Run this command in an interactive terminal so the new password stays hidden.');
  }

  return new Promise((resolve, reject) => {
    const input = process.stdin;
    const decoder = new StringDecoder('utf8');
    let value = '';
    process.stdout.write(prompt);
    input.setRawMode(true);
    input.resume();
    const finish = (error) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const character of decoder.write(chunk)) {
        if (character === '\u0003') {
          finish(new Error('Password reset cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          finish();
          return;
        }
        if (character === '\b' || character === '\u007f') {
          value = Array.from(value).slice(0, -1).join('');
        } else if (character >= ' ') {
          value += character;
        }
      }
    };
    input.on('data', onData);
  });
}

if (process.env.NODE_ENV === 'test' || process.env.MYSQL_DATABASE !== 'autorecruiter') {
  throw new Error('Refusing to reset credentials unless MYSQL_DATABASE is exactly autorecruiter.');
}

try {
  const [selectedDatabase] = await db.prepare('SELECT DATABASE() AS name').all();
  if (selectedDatabase?.name !== 'autorecruiter') {
    throw new Error('Connected database is not autorecruiter; no password was changed.');
  }

  const profiles = await db.prepare(
    'SELECT id, role, is_active FROM profiles WHERE email = ? LIMIT 2'
  ).all('admin@autorecruiter.local');
  if (profiles.length !== 1 || profiles[0].role !== 'admin' || !profiles[0].is_active) {
    throw new Error('Expected exactly one active production admin account; no password was changed.');
  }

  const newPassword = await readHidden('New admin password (input hidden): ');
  const confirmation = await readHidden('Confirm new admin password (input hidden): ');
  if (newPassword.length < 8) {
    throw new Error('Password must be at least 8 characters long; no password was changed.');
  }
  if (newPassword !== confirmation) {
    throw new Error('Passwords do not match; no password was changed.');
  }

  const result = await db.prepare(
    "UPDATE profiles SET password_hash = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND role = 'admin' AND is_active = 1"
  ).run(hashPassword(newPassword), profiles[0].id);
  if (result.changes !== 1) {
    throw new Error('Admin password update did not affect exactly one account.');
  }
  console.log('Production admin password updated. The password was not displayed or saved to a file.');
} finally {
  await closeDatabase();
}
