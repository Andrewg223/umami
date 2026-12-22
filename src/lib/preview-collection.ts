import { timingSafeEqual } from 'node:crypto';
import { getAppSecret } from './app-secret';
import { getVisitorCodeMode } from './collection-session';
import { getSalt } from './crypto';
import { forbidden, json, serviceUnavailable } from './response';

export function checkCollectionRequest(request: Request) {
  const key = process.env.ANALYTICS_COLLECTOR_KEY;
  if (!key?.trim()) return serviceUnavailable();

  try {
    getAppSecret();
    getVisitorCodeMode();
    getSalt(process.env.SALT_ROTATION, new Date());
  } catch {
    return serviceUnavailable();
  }

  const expected = Buffer.from(key);
  const received = Buffer.from(request.headers.get('x-60social-collector-key') ?? '');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return forbidden();
  }

  if (
    request.headers.get('sec-gpc') === '1' ||
    request.headers.get('dnt') === '1' ||
    request.headers.get('x-60social-analytics-opt-out') === '1'
  ) {
    return json({ ok: false, reason: 'privacy-preference' });
  }
}
