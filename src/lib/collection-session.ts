import { getSalt, getVisitorSecret, uuid } from './crypto';

export interface CollectionCache {
  websiteId: string;
  sessionId: string;
  visitId: string;
  iat: number;
}

export function getVisitorCodeMode() {
  const mode = process.env.ANALYTICS_VISITOR_CODE ?? 'derived-daily';
  if (mode !== 'derived-daily' && mode !== 'off') {
    throw new Error('Invalid ANALYTICS_VISITOR_CODE.');
  }
  return mode;
}

export function resolveCollectionSession({
  sourceId,
  ip,
  userAgent,
  createdAt,
  cache,
}: {
  sourceId: string;
  ip: string;
  userAgent: string;
  createdAt: Date;
  cache?: CollectionCache | null;
}) {
  const visitorSecret = getVisitorSecret();
  const linked = getVisitorCodeMode() === 'derived-daily' && Boolean(ip && userAgent);
  const iat = Math.floor(+createdAt / 1000);
  const sessionId = linked
    ? uuid(
        JSON.stringify([sourceId, ip, userAgent]),
        getSalt(process.env.SALT_ROTATION, createdAt, visitorSecret),
      )
    : uuid();

  if (linked && cache?.sessionId === sessionId && cache.iat <= iat && iat - cache.iat <= 1800) {
    return { sessionId, visitId: cache.visitId, iat: cache.iat, linked };
  }

  return {
    sessionId,
    visitId: linked ? uuid(sessionId, String(Math.floor(iat / 3600))) : uuid(),
    iat,
    linked,
  };
}
