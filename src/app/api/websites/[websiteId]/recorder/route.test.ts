import { expect, test } from 'vitest';
import { GET, OPTIONS } from './route';

test('does not return recorder configuration', async () => {
  expect(OPTIONS().status).toBe(404);
  expect((await GET()).status).toBe(404);
});
