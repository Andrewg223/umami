import { isbot } from 'isbot';
import clickhouse from '@/lib/clickhouse';
import { type CollectionCache, resolveCollectionSession } from '@/lib/collection-session';
import { CACHE_TOKEN_TYPE, COLLECTION_TYPE, EVENT_TYPE } from '@/lib/constants';
import { secret } from '@/lib/crypto';
import { getClientInfo, hasBlockedIp } from '@/lib/detect';
import { createToken, parseToken } from '@/lib/jwt';
import { fetchWebsite } from '@/lib/load';
import { checkCollectionRequest } from '@/lib/preview-collection';
import { parseRequest } from '@/lib/request';
import { badRequest, forbidden, json, serverError } from '@/lib/response';
import { safeDecodeURI, safeDecodeURIComponent } from '@/lib/url';
import { createSession, saveEvent } from '@/queries/sql';
import { collectionSchema } from './request-schema';

export async function POST(request: Request) {
  const blocked = checkCollectionRequest(request);
  if (blocked) return blocked;

  try {
    const { body, error } = await parseRequest(request, collectionSchema, { skipAuth: true });

    if (error) {
      return error();
    }

    const { type, payload } = body;

    if (type === 'error') {
      const { collectError } = await import('@/lib/errors/collect');
      return collectError(request, payload);
    }

    if (!payload.website || type === COLLECTION_TYPE.identify) {
      return badRequest({ message: 'Only website events and performance are accepted.' });
    }

    const {
      website: websiteId,
      hostname,
      screen,
      language,
      url,
      referrer,
      name,
      data,
      title,
      tag,
      lcp,
      inp,
      cls,
      fcp,
      ttfb,
    } = payload;

    const info = await getClientInfo(request, payload);
    const { ip, userAgent, browser, os, device, country, region, city } = info;

    if (isbot(userAgent)) return json({ beep: 'boop' });
    if (await hasBlockedIp(ip)) return forbidden();

    const website = await fetchWebsite(websiteId);
    if (!website || website.deletedAt) {
      return badRequest({ message: 'Website not found.' });
    }

    let cache: CollectionCache | null = null;
    const cacheHeader = request.headers.get('x-umami-cache');
    if (cacheHeader) {
      const result = await parseToken(cacheHeader, secret());
      if (result?.type === CACHE_TOKEN_TYPE && result.websiteId === websiteId) {
        cache = result;
      }
    }

    const createdAt = new Date();
    const { sessionId, visitId, iat, linked } = resolveCollectionSession({
      sourceId: websiteId,
      ip,
      userAgent,
      createdAt,
      cache,
    });

    if (!clickhouse.enabled && sessionId !== cache?.sessionId) {
      await createSession({
        id: sessionId,
        websiteId,
        browser,
        os,
        device,
        screen,
        language,
        country,
        region,
        city,
        createdAt,
      });
    }

    if (type === COLLECTION_TYPE.event) {
      const base = hostname ? `https://${hostname}` : 'https://localhost';
      const currentUrl = new URL(url, base);

      let urlPath =
        currentUrl.pathname === '/undefined' ? '' : currentUrl.pathname + currentUrl.hash;
      const urlQuery = currentUrl.search.substring(1);
      const urlDomain = currentUrl.hostname.replace(/^www\./, '');

      let referrerPath: string;
      let referrerQuery: string;
      let referrerDomain: string;

      // UTM Params
      const utmSource = currentUrl.searchParams.get('utm_source');
      const utmMedium = currentUrl.searchParams.get('utm_medium');
      const utmCampaign = currentUrl.searchParams.get('utm_campaign');
      const utmContent = currentUrl.searchParams.get('utm_content');
      const utmTerm = currentUrl.searchParams.get('utm_term');

      // Click IDs
      const gclid = currentUrl.searchParams.get('gclid');
      const fbclid = currentUrl.searchParams.get('fbclid');
      const msclkid = currentUrl.searchParams.get('msclkid');
      const ttclid = currentUrl.searchParams.get('ttclid');
      const lifatid = currentUrl.searchParams.get('li_fat_id');
      const twclid = currentUrl.searchParams.get('twclid');

      if (process.env.REMOVE_TRAILING_SLASH) {
        // Never strip the root slash, otherwise the home page is saved with an empty path
        urlPath = urlPath.replace(/(?!^)\/(?=(#.*)?$)/, '');
      }

      if (referrer) {
        // Canonicalize the event domain (lowercase, punycode, no port) so it
        // compares correctly against the parsed referrer hostname
        let eventDomain = urlDomain;
        if (hostname) {
          try {
            eventDomain = new URL(`https://${hostname}`).hostname.replace(/^www\./, '');
          } catch {
            eventDomain = hostname.replace(/^www\./, '');
          }
        }
        // Resolve path-only referrers against the event's domain, not the localhost fallback
        const referrerUrl = new URL(referrer, eventDomain ? `https://${eventDomain}` : base);

        referrerPath = referrerUrl.pathname;
        referrerQuery = referrerUrl.search.substring(1);
        referrerDomain = referrerUrl.hostname.replace(/^www\./, '');

        // Never save the referrer domain for self-referrals
        if (referrerDomain === eventDomain) {
          referrerDomain = undefined;
        }
      }

      const eventType = name ? EVENT_TYPE.customEvent : EVENT_TYPE.pageView;

      await saveEvent({
        websiteId,
        sessionId,
        visitId,
        eventType,
        createdAt,

        // Page
        pageTitle: safeDecodeURIComponent(title),
        hostname: hostname || urlDomain,
        urlPath: safeDecodeURI(urlPath),
        urlQuery,
        referrerPath: safeDecodeURI(referrerPath),
        referrerQuery,
        referrerDomain,

        // Session
        browser,
        os,
        device,
        screen,
        language,
        country,
        region,
        city,

        // Events
        eventName: name,
        eventData: data,
        tag,

        // UTM
        utmSource,
        utmMedium,
        utmCampaign,
        utmContent,
        utmTerm,

        // Click IDs
        gclid,
        fbclid,
        msclkid,
        ttclid,
        lifatid,
        twclid,
      });
    } else if (type === COLLECTION_TYPE.performance) {
      const base = hostname ? `https://${hostname}` : 'https://localhost';
      const currentUrl = new URL(url, base);
      const urlPath = currentUrl.pathname === '/undefined' ? '' : currentUrl.pathname;

      await saveEvent({
        websiteId,
        sessionId,
        visitId,
        urlPath,
        pageTitle: safeDecodeURIComponent(title),
        eventType: EVENT_TYPE.performance,
        browser,
        os,
        device,
        screen,
        language,
        country,
        region,
        city,
        lcp,
        inp,
        cls,
        fcp,
        ttfb,
        createdAt,
      });
    }

    if (!linked) return json({ ok: true });

    const token = createToken(
      { websiteId, sessionId, visitId, iat, type: CACHE_TOKEN_TYPE },
      secret(),
    );

    return json({ cache: token, sessionId, visitId });
  } catch {
    return serverError('Collection failed.');
  }
}
