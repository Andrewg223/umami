import { execFileSync } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { adminLogin, call, endpoint, secret } from './api.mjs';

const sql = String.raw`
\getenv admin_hash TASK651_ADMIN_PASSWORD_HASH
WITH changed AS (
  UPDATE umami."user"
     SET password = :'admin_hash', updated_at = NOW()
   WHERE user_id = '41e2b680-648e-4b09-bcd7-3e2b10c06264'
     AND username = 'admin' AND role = 'admin'
     AND password = '$2b$10$BUli0c.muyCW1ErNJc3jL.vFRFtFJWrT8/GcR4A.sUdCznaXiqFXa'
   RETURNING 1
)
SELECT COUNT(*) FROM changed;
`;

try {
  const { hostname } = new URL(endpoint());
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
    throw new Error('Admin bootstrap requires the loopback engine origin.');
  }

  const password = secret('admin-password');
  if (password.length < 32 || Buffer.byteLength(password) > 72) {
    throw new Error('Provide a 32 to 72 byte random admin password in the Keychain.');
  }
  // The restricted engine login owns the tables, so the update must run as that login.
  const database = new URL(process.env.DATABASE_URL ?? '');
  const count = execFileSync(process.env.PSQL ?? 'psql', ['-XAtq', '-v', 'ON_ERROR_STOP=1'], {
    env: {
      ...process.env,
      PGHOST: database.hostname,
      PGPORT: database.port || '5432',
      PGUSER: decodeURIComponent(database.username),
      PGDATABASE: database.pathname.slice(1),
      PGPASSWORD: secret('db-password'),
      PGSSLMODE: 'require',
      TASK651_ADMIN_PASSWORD_HASH: bcrypt.hashSync(password, 10),
    },
    input: sql,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
  }).trim();
  if (count !== '1' && count !== '0') {
    throw new Error('Unexpected seeded admin update count.');
  }

  const original = await call('/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'umami' },
    allow: [401],
  });
  if (original.status !== 401 || original.result?.token) {
    throw new Error('Loopback still accepts the seeded admin login.');
  }
  await adminLogin();
  console.log('Loopback verification passed. Seeded admin login returned 401 and the Keychain admin logged in.');
} catch (error) {
  console.error(error.status ? 'Test schema admin bootstrap failed.' : error.message);
  process.exitCode = 1;
}
