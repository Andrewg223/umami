import { expect, test } from 'vitest';
import { OPTIONS, POST } from './route';

test('blocks recording and heatmap submissions before processing', async () => {
  expect(OPTIONS().status).toBe(404);
  expect((await POST()).status).toBe(404);
});
