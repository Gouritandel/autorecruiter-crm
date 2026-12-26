import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getSecureConnectionOptions, getTrustedServerPublicKeyPath } from './mysql-security.js';

test('uses the standard MySQL 8.4 Windows public-key location by default', () => {
  assert.equal(
    getTrustedServerPublicKeyPath({ ProgramData: 'D:\\ProgramData' }),
    path.join('D:\\ProgramData', 'MySQL', 'MySQL Server 8.4', 'Data', 'public_key.pem')
  );
});

test('uses a trusted MySQL RSA public key without enabling key retrieval', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'autorecruiter-mysql-key-'));
  const publicKey = '-----BEGIN PUBLIC KEY-----\nlocal-test-key\n-----END PUBLIC KEY-----\n';
  const keyPath = path.join(directory, 'public_key.pem');
  fs.writeFileSync(keyPath, publicKey);

  try {
    const options = getSecureConnectionOptions({ MYSQL_SERVER_PUBLIC_KEY_PATH: keyPath });
    assert.deepEqual(options.serverPublicKey, Buffer.from(publicKey));
    assert.equal(options.allowPublicKeyRetrieval, undefined);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('prefers certificate-validated TLS when a CA path is configured', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'autorecruiter-mysql-ca-'));
  const caCertificate = 'local-test-ca';
  const caPath = path.join(directory, 'ca.pem');
  fs.writeFileSync(caPath, caCertificate);

  try {
    const options = getSecureConnectionOptions({
      MYSQL_SSL_CA_PATH: caPath,
      MYSQL_SERVER_PUBLIC_KEY_PATH: 'unused.pem',
    });
    assert.deepEqual(options.ssl.ca, Buffer.from(caCertificate));
    assert.equal(options.ssl.rejectUnauthorized, true);
    assert.equal(options.serverPublicKey, undefined);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('does not silently allow unverified server key retrieval when the key is unreadable', () => {
  const missingPath = path.join(os.tmpdir(), `missing-mysql-key-${crypto.randomUUID()}.pem`);
  assert.throws(
    () => getSecureConnectionOptions({ MYSQL_SERVER_PUBLIC_KEY_PATH: missingPath }),
    /Unverified public-key retrieval is disabled/
  );
});
