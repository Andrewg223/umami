import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { adminLogin, call } from './api.mjs';

const prefix = '60social-business:';

export function websiteId(businessId) {
  if (!/^[\w.-]{1,70}$/.test(businessId ?? '')) throw new Error('Invalid business ID.');
  const bytes = createHash('sha256')
    .update(prefix + businessId)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const id = bytes.toString('hex');
  return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join(
    '-',
  );
}

export async function ensureWebsite({ businessId, domain, teamId, token }) {
  const id = websiteId(businessId);
  const name = prefix + businessId;
  if (!teamId || !domain) throw new Error('The business team ID and website domain are required.');

  const get = () => call('/websites/' + id, { token, allow: [404] });
  let { result } = await get();
  if (!result?.id) {
    try {
      ({ result } = await call('/websites', {
        method: 'POST',
        token,
        body: { id, name, domain, teamId },
      }));
    } catch (error) {
      // A concurrent attempt or an ambiguous network failure may have created it.
      ({ result } = await get());
      if (!result?.id) throw error;
    }
  }

  if (
    result?.id !== id ||
    result.name !== name ||
    result.teamId !== teamId ||
    result.domain !== domain
  ) {
    throw new Error(
      'Website exists with different metadata. Resolve the mismatch before retrying.',
    );
  }
  return { businessId, websiteId: id, domain, teamId };
}

export async function listWebsites(token) {
  const sites = [];
  let page = 1;
  for (;;) {
    const { result } = await call('/admin/websites?pageSize=100&page=' + page, { token });
    if (!Array.isArray(result?.data) || !Number.isInteger(result.count)) {
      throw new Error('Unexpected paginated websites response.');
    }
    sites.push(...result.data);
    if (!result.data.length || sites.length >= result.count) break;
    page++;
  }
  return sites
    .filter(site => site.name.startsWith(prefix))
    .map(site => ({
      businessId: site.name.slice(prefix.length),
      websiteId: site.id,
      domain: site.domain,
      teamId: site.teamId,
    }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action, businessId, domain, teamId] = process.argv.slice(2);
    if (!['ensure', 'list'].includes(action)) {
      throw new Error('Usage: provision.mjs list | ensure <business-id> <domain> <team-id>');
    }
    const token = await adminLogin();
    const result =
      action === 'ensure'
        ? await ensureWebsite({ businessId, domain, teamId, token })
        : await listWebsites(token);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
