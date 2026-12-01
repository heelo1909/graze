import { describe, expect, test, vi } from 'vitest';
import { ICE_SERVERS } from '../src/net/ice';
import { iceServerSource } from '../src/net/turn';

const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
const turn = { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' };

describe('relay passwords (ice.json)', () => {
  test('uses the answer (list form) and keeps our STUN servers too', async () => {
    const get = iceServerSource('https://w.example/ice', ok({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }, turn] }));
    const ice = await get();
    expect(ice).toContainEqual(turn);
    for (const s of ICE_SERVERS) expect(ice).toContainEqual(s);
  });

  test('also understands the single-object answer form', async () => {
    const get = iceServerSource('https://w.example/ice', ok({ iceServers: turn }));
    expect(await get()).toContainEqual(turn);
  });

  test('asks once and reuses the answer', async () => {
    const f = ok({ iceServers: [turn] });
    const get = iceServerSource('https://w.example/ice', f);
    await get();
    await get();
    expect(f).toHaveBeenCalledTimes(1);
  });

  test('an error, a bad answer or no URL falls back to STUN only', async () => {
    expect(await iceServerSource('https://w.example/ice', vi.fn(async () => new Response('no', { status: 502 })))()).toEqual(ICE_SERVERS);
    expect(await iceServerSource('https://w.example/ice', ok({ nope: 1 }))()).toEqual(ICE_SERVERS);
    expect(await iceServerSource('https://w.example/ice', vi.fn(async () => { throw new Error('offline'); }))()).toEqual(ICE_SERVERS);
    expect(await iceServerSource(null, ok({}))()).toEqual(ICE_SERVERS);
  });

  test('an answer that never comes is given up on after the timeout', async () => {
    vi.useFakeTimers();
    const get = iceServerSource('https://w.example/ice', vi.fn(() => new Promise<Response>(() => {})));
    const p = get();
    await vi.advanceTimersByTimeAsync(3100);
    expect(await p).toEqual(ICE_SERVERS);
    vi.useRealTimers();
  });
});
