import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { withTimeout } from '../src/net/timeout';
import { ICE_SERVERS } from '../src/net/ice';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('a promise that settles in time passes its value through', async () => {
  const p = withTimeout(Promise.resolve(7), 1000, () => new Error('slow'));
  await expect(p).resolves.toBe(7);
});

test('a promise that never settles rejects with the timeout error', async () => {
  const p = withTimeout(new Promise<number>(() => {}), 1000, () => new Error('slow'));
  const caught = p.catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(999);
  let done = false;
  void caught.then(() => { done = true; });
  await Promise.resolve();
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(2);
  expect(((await caught) as Error).message).toBe('slow');
});

test('a rejection before the deadline keeps its own error', async () => {
  const p = withTimeout(Promise.reject(new Error('own')), 1000, () => new Error('slow'));
  await expect(p).rejects.toThrow('own');
});

test('the timeout callback runs so callers can tear down', async () => {
  const onTimeout = vi.fn(() => new Error('slow'));
  const p = withTimeout(new Promise<number>(() => {}), 500, onTimeout).catch(() => undefined);
  await vi.advanceTimersByTimeAsync(600);
  await p;
  expect(onTimeout).toHaveBeenCalledTimes(1);
});

test('ICE list has STUN and no dead peerjs.com relays', () => {
  const urls = ICE_SERVERS.flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]));
  expect(urls.some((u) => u.startsWith('stun:'))).toBe(true);
  expect(urls.some((u) => u.includes('turn.peerjs.com'))).toBe(false);
});
