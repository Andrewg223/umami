import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { resolveCollectionSession } from './collection-session';

const visitor = {
  sourceId: '2e2fc91f-77a7-4e5d-a7b1-18a74c67b4e0',
  ip: '192.0.2.1',
  userAgent: 'Desktop Browser',
};

const at = (utc: string) => resolveCollectionSession({ ...visitor, createdAt: new Date(utc) });

beforeEach(() => {
  vi.stubEnv('APP_SECRET', 'fixture-app-secret');
  vi.stubEnv('ANALYTICS_VISITOR_SECRET', 'fixture-visitor-key');
  vi.stubEnv('ANALYTICS_VISITOR_CODE', 'derived-daily');
  vi.stubEnv('SALT_ROTATION', 'daily');
});
afterEach(() => vi.unstubAllEnvs());

describe('London daily visitor codes', () => {
  test('same visitor on the same London day keeps the code', () => {
    expect(at('2026-06-14T23:01:00Z').sessionId).toBe(at('2026-06-15T22:59:00Z').sessionId);
  });

  test.each([
    ['winter midnight', '2026-01-15T23:59:59Z', '2026-01-16T00:00:00Z'],
    ['summer midnight', '2026-06-15T22:59:59Z', '2026-06-15T23:00:00Z'],
    ['spring change day ends', '2026-03-29T22:59:59Z', '2026-03-29T23:00:00Z'],
    ['autumn change day ends', '2026-10-25T23:59:59Z', '2026-10-26T00:00:00Z'],
  ])('rotates at %s', (_label, a, b) => {
    expect(at(a).sessionId).not.toBe(at(b).sessionId);
  });

  test.each([
    ['spring jump', '2026-03-29T00:59:59Z', '2026-03-29T01:00:00Z'],
    ['autumn repeated hour', '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z'],
  ])('same visitor stays on one London day across %s', (_label, a, b) => {
    expect(at(a).sessionId).toBe(at(b).sessionId);
  });

  test('rotation of the server key changes the code', () => {
    const day = '2026-06-15T10:00:00Z';
    const original = at(day).sessionId;
    vi.stubEnv('ANALYTICS_VISITOR_SECRET', 'other-fixture-visitor-key');
    expect(at(day).sessionId).not.toBe(original);
  });

  test('off mode assigns independent internal IDs without a visitor code', () => {
    vi.stubEnv('ANALYTICS_VISITOR_CODE', 'off');
    const day = '2026-06-15T10:00:00Z';
    expect(at(day).linked).toBe(false);
    expect(at(day).sessionId).not.toBe(at(day).sessionId);
  });
});
