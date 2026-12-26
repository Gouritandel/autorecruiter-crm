import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

export function getTrustedServerPublicKeyPath(env = process.env) {
  if (env.MYSQL_SERVER_PUBLIC_KEY_PATH?.trim()) {
    return path.resolve(env.MYSQL_SERVER_PUBLIC_KEY_PATH);
  }
  return path.join(
    env.ProgramData || 'C:\\ProgramData',
    'MySQL',
    'MySQL Server 8.4',
    'Data',
    'public_key.pem'
  );
}

export function getSecureConnectionOptions(env = process.env) {
  const caPath = env.MYSQL_SSL_CA_PATH?.trim();
  if (caPath) {
    return {
      ssl: {
        ca: fs.readFileSync(path.resolve(caPath)),
        rejectUnauthorized: true,
      },
    };
  }

  try {
    return { serverPublicKey: fs.readFileSync(getTrustedServerPublicKeyPath(env)) };
  } catch {
    throw new Error(
      'Cannot read the MySQL server RSA public key. Set MYSQL_SERVER_PUBLIC_KEY_PATH to a readable trusted public_key.pem or set MYSQL_SSL_CA_PATH to the trusted TLS CA certificate. Unverified public-key retrieval is disabled.'
    );
  }
}
