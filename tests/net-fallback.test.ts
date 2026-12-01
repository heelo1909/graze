// Auto-fallback: a joiner whose direct link fails is carried by the relay; the host hears both.
import { describe, expect, test } from 'vitest';
import { withFallback } from '../src/net/fallback';
import { LoopbackHub } from '../src/net/loopback';
import { MemRelay } from '../src/net/memrelay';
import { relayTransport } from '../src/net/relay';
import { RoomError, type Link, type Transport } from '../src/net/transport';

/** A direct transport whose joins always fail like a blocked network (hosting still works). */
function blockedJoins(inner: Transport): Transport {
  return {
    createRoom: (s) => inner.createRoom(s),
    joinRoom: () => Promise.reject(new RoomError('network', "Found the room but couldn't connect to it.")),
  };
}

async function flushAll(hub: LoopbackHub, mem: MemRelay): Promise<void> {
  for (let i = 0; i < 3; i++) { hub.flush(); await mem.settle(); }
}

describe('fallback transport', () => {
  test('a blocked direct join falls back to the relay; messages flow both ways', async () => {
    const hub = new LoopbackHub();
    const mem = new MemRelay();
    const relay = relayTransport(() => Promise.resolve(mem.client()));
    const statuses: string[] = [];
    const host = await withFallback(hub.transport(), relay).createRoom();
    const joins: string[] = [];
    const got: unknown[] = [];
    host.onJoin((p) => joins.push(p));
    host.onMessage((_f, m) => got.push(m));
    const joiner = await withFallback(blockedJoins(hub.transport()), relay).joinRoom(host.code, (s) => statuses.push(s));
    const back: unknown[] = [];
    joiner.onMessage((_f, m) => back.push(m));
    await flushAll(hub, mem);
    joiner.send({ t: 'hello', name: 'Bo' });
    await flushAll(hub, mem);
    host.send({ t: 'ok' }, joins[0]);
    await flushAll(hub, mem);
    expect(joins).toHaveLength(1);
    expect(got).toEqual([{ t: 'hello', name: 'Bo' }]);
    expect(back).toEqual([{ t: 'ok' }]);
    expect(statuses.some((s) => s.includes('backup'))).toBe(true);
  });

  test('the host merges direct and relayed joiners under distinct ids', async () => {
    const hub = new LoopbackHub();
    const mem = new MemRelay();
    const relay = relayTransport(() => Promise.resolve(mem.client()));
    const host = await withFallback(hub.transport(), relay).createRoom();
    const joins: string[] = [];
    const left: string[] = [];
    host.onJoin((p) => joins.push(p));
    host.onLeave((p) => left.push(p));
    const direct: Link = await withFallback(hub.transport(), relay).joinRoom(host.code);
    const relayed: Link = await withFallback(blockedJoins(hub.transport()), relay).joinRoom(host.code);
    const got = { d: [] as unknown[], r: [] as unknown[] };
    direct.onMessage((_f, m) => got.d.push(m));
    relayed.onMessage((_f, m) => got.r.push(m));
    await flushAll(hub, mem);
    expect(joins).toHaveLength(2);
    expect(new Set(joins).size).toBe(2);
    host.send({ all: 1 });
    host.send({ one: 1 }, joins[1]);
    await flushAll(hub, mem);
    expect(got.d).toEqual([{ all: 1 }]);
    expect(got.r).toEqual([{ all: 1 }, { one: 1 }]);
    relayed.close();
    await flushAll(hub, mem);
    expect(left).toEqual([joins[1]]);
  });

  test('with no relay configured, the direct error comes through unchanged', async () => {
    const hub = new LoopbackHub();
    const host = await hub.transport().createRoom();
    const err = await withFallback(blockedJoins(hub.transport()), null).joinRoom(host.code).catch((e: unknown) => e);
    expect((err as RoomError).message).toContain("couldn't connect");
  });

  test('a code nobody hosts anywhere is not-found', async () => {
    const hub = new LoopbackHub();
    const mem = new MemRelay();
    const relay = relayTransport(() => Promise.resolve(mem.client()));
    const err = await withFallback(hub.transport(), relay).joinRoom('ZZZZ').catch((e: unknown) => e);
    expect((err as RoomError).kind).toBe('not-found');
  });

  test('if the direct room server is unreachable the host still opens a relay room', async () => {
    const mem = new MemRelay();
    const relay = relayTransport(() => Promise.resolve(mem.client()));
    const down: Transport = {
      createRoom: () => Promise.reject(new RoomError('network', "Couldn't reach the room server.")),
      joinRoom: () => Promise.reject(new RoomError('network', "Couldn't reach the room server.")),
    };
    const host = await withFallback(down, relay).createRoom();
    const joins: string[] = [];
    host.onJoin((p) => joins.push(p));
    await withFallback(down, relay).joinRoom(host.code);
    await mem.settle();
    expect(joins).toHaveLength(1);
  });
});
