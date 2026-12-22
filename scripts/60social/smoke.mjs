import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { call, login, secret } from './api.mjs';
import { ensureWebsite, listWebsites, websiteId } from './provision.mjs';

const marker = 'sample-' + randomUUID();
const domain = marker + '.example';
const readerName = marker + '-reader';
const userAgent =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
const startAt = Date.now() - 300_000;
const create = (path, body, token) => call(path, { method: 'POST', body, token });
const collectorHeaders = {
  'x-60social-collector-key': secret('collector-key'),
  'user-agent': userAgent,
};
const deletions = [];
const denied = [401, 403];

function websiteReads(websiteId, range) {
  const site = '/websites/' + websiteId;
  const report = (path, params = {}) =>
    site + '/' + path + '?' + new URLSearchParams({ ...range, ...params });
  return [
    site,
    report('stats', { compare: 'prev' }),
    report('pageviews', { unit: 'day' }),
    site + '/active',
    '/realtime/' + websiteId + '?timezone=Europe%2FLondon',
    report('metrics', { type: 'referrer', limit: '10' }),
    report('utm/metrics', { type: 'utm_campaign' }),
    report('attribution', { model: 'last-click', type: 'event', step: 'sample_contact_click' }),
    report('metrics', { type: 'path', limit: '10', offset: '0' }),
    report('metrics', { type: 'entry' }),
    report('metrics', { type: 'exit' }),
    report('breakdown', { fields: '["country","device"]' }),
    report('metrics', { type: 'event', limit: '10' }),
    report('events/stats', { event: 'sample_contact_click' }),
    report('goals/stats', { type: 'event', value: 'sample_contact_click' }),
    report('funnels/stats', {
      window: '30',
      steps: JSON.stringify([
        { type: 'path', value: '/sample-second' },
        { type: 'event', value: 'sample_contact_click' },
      ]),
    }),
    report('retention'),
    site + '/segments?type=segment&page=1&pageSize=10',
    report('journeys', { steps: '3', startStep: '/sample-first' }),
    report('revenue/stats', { currency: 'GBP' }),
    report('event-data/values', { eventName: 'sample_search', propertyName: 'term' }),
    report('annotations', { page: '1', pageSize: '10' }),
    report('performance/stats'),
    report('errors/stats'),
    report('errors'),
  ];
}

async function assertDenied(path, token) {
  const { status } = await call(path, { token, allow: denied });
  assert.ok(denied.includes(status), 'Unexpected access to ' + path);
  return status;
}

async function checkReadIsolation(a, b, range, adminToken, readerToken) {
  const failures = [];
  for (const path of websiteReads(b, range)) {
    try {
      const [admin, reader, anonymous] = await Promise.all([
        call(path, { token: adminToken }),
        assertDenied(path, readerToken),
        assertDenied(path),
      ]);
      console.log(path + ' returned admin/reader A/anonymous ' + [admin.status, reader, anonymous]);
    } catch (error) {
      failures.push(error.message);
    }
  }
  const charts = ids => '/websites/charts?' + new URLSearchParams({ ...range, ids });
  const { result: adminCharts } = await call(charts(b), { token: adminToken });
  assert.ok(Object.hasOwn(adminCharts.data, b), 'Admin chart omitted site B');
  const { result: otherCharts } = await call(charts(b), { token: readerToken });
  assert.deepEqual(Object.keys(otherCharts.data), []);
  const { result: mixedCharts } = await call(charts(a + ',' + b), { token: readerToken });
  assert.deepEqual(Object.keys(mixedCharts.data), [a]);
  await assertDenied(charts(a + ',' + b));
  await assertDenied('/admin/websites', readerToken);
  await assertDenied('/admin/websites');
  await assertDenied('/websites?includeTeams=true');
  const { result: readerSites } = await call('/websites?includeTeams=true', { token: readerToken });
  assert.ok(readerSites.data.some(site => site.id === a));
  assert.ok(readerSites.data.every(site => site.id !== b));
  const missingShare = await call('/share/' + marker, { allow: [404] });
  assert.equal(missingShare.status, 404);
  console.log('Both chart requests excluded B for reader A. Anonymous charts and lists were denied. Unprovisioned share returned 404.');
  if (failures.length) throw new Error(failures.join('\n'));
}

async function run(token) {
  const websites = [];
  for (const suffix of ['a', 'b']) {
    const businessId = marker + '-' + suffix;
    // The API returns [team, ownerMembership].
    const { result: [team] } = await create('/teams', { name: businessId }, token);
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
  console.log('Admin website list returned 200 and included both idempotently provisioned samples.');

  const readerId = randomUUID();
  const readerPassword = randomBytes(32).toString('hex');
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

  const range = { startAt, endAt: Date.now() + 300_000, timezone: 'Europe/London' };
  const query = new URLSearchParams(range);
  const stats = id => '/websites/' + id + '/stats?' + query;
  for (const { websiteId: id } of websites) {
    const { status, result } = await call(stats(id), { token });
    assert.equal(status, 200);
    assert.equal(result.pageviews, 2);
    assert.equal(result.visitors, 1);
    const eventStats = await call('/websites/' + id + '/events/stats?' + query, { token });
    assert.equal(eventStats.result?.data?.events, 1);
  }
  const checkStats = async token => {
    const started = performance.now();
    const { status, result } = await call(stats(a.websiteId), { token });
    assert.equal(status, 200);
    assert.equal(result.visitors, 1);
    assert.equal(result.pageviews, 2);
    return Math.round(performance.now() - started);
  };
  console.log('Warm reader stats returned 200 in ' + (await checkStats(reader.token)) + ' ms.');
  const sequential = [];
  for (let i = 0; i < 20; i++) sequential.push(await checkStats(token));
  const concurrent = await Promise.all(Array.from({ length: 5 }, () => checkStats(token)));
  console.log('Admin sample stats returned 200 on all load checks.');
  console.log(`20 sequential requests: ${Math.min(...sequential)}–${Math.max(...sequential)} ms each.`);
  console.log(`5 concurrent requests: ${Math.min(...concurrent)}–${Math.max(...concurrent)} ms each.`);
  const recording = await call('/record', {
    method: 'POST',
    headers: collectorHeaders,
    body: { type: 'heatmap' },
    allow: [404],
  });
  assert.equal(recording.status, 404);
  const recorderConfig = await call('/websites/' + a.websiteId + '/recorder', {
    token: reader.token,
    allow: [404],
  });
  assert.equal(recorderConfig.status, 404);
  console.log(
    'Both sites returned 2 views, 1 visitor and 1 event. GPC wrote zero views. Recorder and config returned 404.',
  );
  await checkReadIsolation(a.websiteId, b.websiteId, range, token, reader.token);
}

try {
  const firstRequestStarted = performance.now();
  const oldLogin = await call('/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'umami' },
    allow: [401],
  });
  assert.equal(oldLogin.status, 401);
  assert.ok(!oldLogin.result?.token);
  const firstRequestMs = Math.round(performance.now() - firstRequestStarted);
  console.log(`Seeded admin login returned 401. First HTTP request: ${firstRequestMs} ms.`);
  const { status, result: admin } = await call('/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: secret('admin-password') },
  });
  assert.equal(status, 200);
  assert.ok(admin?.token && admin.user?.isAdmin && !admin.user.passwordChangeRequired);
  console.log('Current admin login returned 200.');
  const { token } = admin;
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
