import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { adminLogin, call, keychainAccount, login, secret, service } from './api.mjs';
import { ensureWebsite, listWebsites, websiteId } from './provision.mjs';

const marker = 'sample-' + randomUUID();
const domain = marker + '.example';
const readerName = marker + '-reader';
const userAgent =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
const window = 'period=today&timezone=Europe%2FLondon';
const create = (path, body, token) => call(path, { method: 'POST', body, token });
const collectorHeaders = {
  'x-60social-collector-key': secret('collector-key'),
  'user-agent': userAgent,
};
const deletions = [];

async function run(token) {
  const websites = [];
  for (const suffix of ['a', 'b']) {
    const businessId = marker + '-' + suffix;
    const { result: team } = await create('/teams', { name: businessId }, token);
    assert.ok(team.id);
    // PUSH cleanup before creation. The deterministic UUID also covers a lost create response.
    deletions.push('/teams/' + team.id, '/websites/' + websiteId(businessId));
    const input = { businessId, domain, teamId: team.id, token };
    const website = await ensureWebsite(input);
    assert.deepEqual(await ensureWebsite(input), website);
    websites.push(website);
  }
  const [a, b] = websites;
  const mappings = await listWebsites(token);
  for (const website of websites)
    assert.ok(mappings.some(row => row.websiteId === website.websiteId));
  console.log('Provisioning returned the same IDs twice and listed both sample sites.');

  const readerId = randomUUID();
  const readerPassword = randomBytes(32).toString('hex');
  const readerService = service('smoke-reader-password');
  execFileSync(
    'security',
    ['add-generic-password', '-s', readerService, '-a', keychainAccount, '-w', readerPassword],
    { stdio: 'ignore' },
  );
  try {
    deletions.push('/users/' + readerId);
    await create(
      '/users',
      { id: readerId, username: readerName, password: readerPassword, role: 'view-only' },
      token,
    );
    await create(
      '/teams/' + a.teamId + '/users',
      { userId: readerId, role: 'team-view-only' },
      token,
    );
    const reader = await login(readerName, readerPassword);
    assert.equal(reader.user.isAdmin, false);
    assert.equal(reader.user.role, 'view-only');

    const send = async (website, path, extra = {}, headers = {}) => {
      const { result } = await call('/send', {
        method: 'POST',
        headers: { ...collectorHeaders, ...headers },
        body: {
          type: 'event',
          payload: {
            website,
            hostname: domain,
            url: path,
            tag: marker,
            ip: '192.0.2.17',
            ...extra,
          },
        },
      });
      return result;
    };
    for (const { websiteId: id } of websites) {
      const first = await send(id, '/sample-first', { id: 'ignored-1' });
      const second = await send(id, '/sample-second', { id: 'ignored-2', salt: 'ignored' });
      assert.ok(first.sessionId);
      assert.equal(first.sessionId, second.sessionId);
      await send(id, '/sample-second', { name: 'sample_contact_click' });
    }
    const optOut = await send(a.websiteId, '/sample-opt-out', {}, { 'sec-gpc': '1' });
    assert.equal(optOut.reason, 'privacy-preference');

    const stats = id => '/websites/' + id + '/stats?' + window;
    for (const { websiteId: id } of websites) {
      const { result } = await call(stats(id), { token });
      assert.equal(result.pageviews, 2);
      assert.equal(result.visitors, 1);
      const eventStats = await call('/websites/' + id + '/events/stats?' + window, { token });
      assert.equal(eventStats.result?.data?.events, 1);
    }
    const own = await call(stats(a.websiteId), { token: reader.token });
    assert.equal(own.result.visitors, 1);
    const other = await call(stats(b.websiteId), { token: reader.token, allow: [401, 403] });
    assert.ok([401, 403].includes(other.status));
    const recording = await call('/record', {
      method: 'POST',
      body: { type: 'heatmap' },
      allow: [404],
    });
    assert.equal(recording.status, 404);
    console.log(
      'Both sites returned 2 views, 1 visitor and 1 event. Reader A was denied site B (' +
        other.status +
        '). GPC and recorder gate passed.',
    );
  } finally {
    execFileSync(
      'security',
      ['delete-generic-password', '-s', readerService, '-a', keychainAccount],
      { stdio: 'ignore' },
    );
  }
}

try {
  const token = await adminLogin();
  try {
    await run(token);
  } finally {
    const failures = [];
    for (const path of deletions.reverse()) {
      try {
        await call(path, { method: 'DELETE', token });
      } catch {
        failures.push(path);
      }
    }
    if (failures.length) {
      throw new Error(
        'Sample cleanup failed for ' + failures.join(', ') + '. Sample marker ' + marker,
      );
    }
    const remaining = await listWebsites(token);
    assert.equal(remaining.filter(site => site.businessId.startsWith(marker)).length, 0);
    console.log('Sample cleanup completed and both sample websites are absent from the list.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
