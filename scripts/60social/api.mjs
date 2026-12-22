import { execFileSync } from 'node:child_process';
import { homedir, userInfo } from 'node:os';

export const keychainAccount = userInfo().username;
export const service = name => '60social.analytics-v2.' + name;

export function secret(name) {
  try {
    return execFileSync(
      'security',
      ['find-generic-password', '-s', service(name), '-a', keychainAccount, '-w'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();
  } catch {
    throw new Error('Missing Keychain item ' + service(name));
  }
}

export function endpoint() {
  const url = new URL(process.env.ANALYTICS_ENGINE_URL ?? '');
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (
    (!loopback && url.protocol !== 'https:') ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error('ANALYTICS_ENGINE_URL must be an HTTPS origin or a loopback HTTP origin.');
  }
  return url.origin;
}

export async function call(path, { method = 'GET', body, token, headers = {}, allow = [] } = {}) {
  const response = await fetch(endpoint() + '/api' + path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...headers,
    },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  const result = await response.json().catch(() => undefined);
  if (!response.ok && !allow.includes(response.status)) {
    throw new Error(method + ' ' + path + ' returned HTTP ' + response.status);
  }
  return { status: response.status, result };
}

export async function login(username, password) {
  const { result } = await call('/auth/login', { method: 'POST', body: { username, password } });
  if (!result?.token || result.user?.passwordChangeRequired) throw new Error('Login failed.');
  return result;
}

export async function adminLogin() {
  const result = await login('admin', secret('admin-password'));
  if (!result.user.isAdmin) throw new Error('Expected the preview admin.');
  return result.token;
}

export function sbsqlPath() {
  return homedir() + '/.claude/skills/andrews-supabase/scripts/sbsql';
}
