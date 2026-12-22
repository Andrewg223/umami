import { execFileSync } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { sbsqlPath, secret } from './api.mjs';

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
  const password = secret('admin-password');
  if (password.length < 32 || Buffer.byteLength(password) > 72) {
    throw new Error('Provide a 32 to 72 byte random admin password in the Keychain.');
  }
  const count = execFileSync(sbsqlPath(), ['60social-demo', '-XAtq', '-v', 'ON_ERROR_STOP=1'], {
    env: { ...process.env, TASK651_ADMIN_PASSWORD_HASH: bcrypt.hashSync(password, 10) },
    input: sql,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
  }).trim();
  if (count !== '1')
    throw new Error(
      'Seeded admin not updated. Verify bootstrap state before exposing any endpoint.',
    );
  console.log('The seeded Test administrator password was replaced.');
} catch (error) {
  console.error(error.status ? 'Test schema admin bootstrap failed.' : error.message);
  process.exitCode = 1;
}
