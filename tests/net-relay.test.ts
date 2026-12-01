// Relay transport (the Firebase fallback) over an in-memory database: same Link semantics as the loopback.
import { describe, expect, test } from 'vitest';
import { MemRelay } from '../src/net/memrelay';
import { relayTransport } from '../src/net/relay';
import { RoomError } from '../src/net/transport';

async function setup(): Promise<{ mem: MemRelay; t: ReturnType<typeof relayTransport> }> {
  const mem = new MemRelay();
  return { mem, t: relayTransport(() => Promise.resolve(mem.client())) };
}

describe('relay transport', () => {
  test('delivers both ways, in order, through JSON', async () => {
    const { mem, t } = await setup();
    const host = await t.host('KQZT');
    const joins: string[] = [];
    const hostGot: Array<[string, unknown]> = [];
    host.onJoin((p) => joins.push(p));
    host.onMessage((f, m) => hostGot.push([f, m]));
    const joiner = await t.join('kqzt');
    const joinerGot: unknown[] = [];
    joiner.onMessage((_f, m) => joinerGot.push(m));
    await mem.settle();
    expect(joins).toHaveLength(1);
    joiner.send({ t: 'hello', name: 'Bo' });
    joiner.send({ t: 'steer', s: 1 });
    host.send({ events: [], n: 2 });
    await mem.settle();
    expect(hostGot).toEqual([[joins[0], { t: 'hello', name: 'Bo' }], [joins[0], { t: 'steer', s: 1 }]]);
    expect(joinerGot).toEqual([{ events: [], n: 2 }]); // empty arrays survive the database
    expect(joiner.code).toBe('KQZT');
  });

  test('host sends to one joiner or to all', async () => {
    const { mem, t } = await setup();
    const host = await t.host('KQZT');
    const ids: string[] = [];
    host.onJoin((p) => ids.push(p));
    const a = await t.join('KQZT');
    const b = await t.join('KQZT');
    const got = { a: [] as unknown[], b: [] as unknown[] };
    a.onMessage((_f, m) => got.a.push(m));
    b.onMessage((_f, m) => got.b.push(m));
    await mem.settle();
    host.send({ x: 1 }, ids[1]);
    host.send({ x: 2 });
    await mem.settle();
    expect(got.a).toEqual([{ x: 2 }]);
    expect(got.b).toEqual([{ x: 1 }, { x: 2 }]);
  });

  test('joiner close fires host onLeave; host close fires joiner onLeave', async () => {
    const { mem, t } = await setup();
    const host = await t.host('KQZT');
    const joins: string[] = [];
    const left: string[] = [];
    host.onJoin((p) => joins.push(p));
    host.onLeave((p) => left.push(p));
    const j1 = await t.join('KQZT');
    const j2 = await t.join('KQZT');
    const j2Left: string[] = [];
    j2.onLeave((p) => j2Left.push(p));
    await mem.settle();
    j1.close();
    await mem.settle();
    expect(left).toEqual([joins[0]]);
    host.close();
    await mem.settle();
    expect(j2Left).toEqual(['KQZT']);
  });

  test('a dropped connection counts as leaving (server-side cleanup)', async () => {
    const { mem, t } = await setup();
    const host = await t.host('KQZT');
    const left: string[] = [];
    host.onLeave((p) => left.push(p));
    await t.join('KQZT');
    await mem.settle();
    mem.dropClient(1); // the joiner's tab died
    await mem.settle();
    expect(left).toHaveLength(1);
  });

  test('kick: the joiner gets the last message, then onLeave; the host hears nothing', async () => {
    const { mem, t } = await setup();
    const host = await t.host('KQZT');
    const joins: string[] = [];
    const hostLeft: string[] = [];
    host.onJoin((p) => joins.push(p));
    host.onLeave((p) => hostLeft.push(p));
    const joiner = await t.join('KQZT');
    const seen: string[] = [];
    joiner.onMessage(() => seen.push('msg'));
    joiner.onLeave(() => seen.push('leave'));
    await mem.settle();
    host.send({ t: 'refused', reason: 'full' }, joins[0]);
    host.kick(joins[0]!);
    await mem.settle();
    expect(seen).toEqual(['msg', 'leave']);
    expect(hostLeft).toHaveLength(0);
  });

  test('joining a room nobody hosts is not-found', async () => {
    const { t } = await setup();
    const err = await t.join('ZZZZ').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RoomError);
    expect((err as RoomError).kind).toBe('not-found');
  });

  test('hosting a code that is already live is taken', async () => {
    const { t } = await setup();
    await t.host('KQZT');
    const err = await t.host('KQZT').catch((e: unknown) => e);
    expect((err as RoomError).kind).toBe('taken');
  });

  test('consumed messages are deleted so the database does not fill up', async () => {
    const { mem, t } = await setup();
    const host = await t.host('KQZT');
    const joiner = await t.join('KQZT');
    joiner.onMessage(() => {});
    host.onMessage(() => {});
    await mem.settle();
    for (let i = 0; i < 5; i++) { host.send({ i }); joiner.send({ i }); }
    await mem.settle();
    expect(mem.keysUnder('rooms/KQZT/toHost')).toHaveLength(0);
    expect(mem.keysUnder('rooms/KQZT/to')).toHaveLength(0);
  });
});

describe('a whole online session over the relay', () => {
  test('lobby, start and live snapshots reach the joiner; its steering reaches the host', async () => {
    const { HostSession } = await import('../src/net/host');
    const { ClientSession } = await import('../src/net/client');
    const { mem, t } = await setup();
    const host = new HostSession(await t.host('KQZT'), 'Ann');
    const client = new ClientSession(await t.join('KQZT'), 'Bo', () => 0);
    await mem.settle();
    await mem.settle();
    expect(host.seats.map((s) => s.name)).toEqual(['Ann', 'Bo']);
    expect(client.state).toBe('lobby');
    host.start(7);
    await mem.settle();
    expect(client.state).toBe('playing');
    for (let i = 0; i < 60 * 4; i++) { host.step(0); await mem.settle(); }
    expect(client.match?.phase).toBe('play');
    expect(client.lastSnapAt).not.toBeNull();
    client.sendSteer(1);
    await mem.settle();
    host.step(0);
    expect(host.match!.world.cars[1]!.lastSteer).toBe(1);
  });
});

describe('relay outbox', () => {
  test('messages sent during a slow write go out together in the next one, in order', async () => {
    const { Outbox } = await import('../src/net/outbox');
    const writes: string[] = [];
    const pending: Array<() => void> = [];
    const out = new Outbox((m) => { writes.push(m); return new Promise<void>((r) => { pending.push(r); }); }, 2);
    out.send({ a: 1 });
    out.send({ b: 2 });
    out.send({ c: 3 });
    out.send({ d: 4 });
    expect(writes).toEqual(['[{"a":1}]', '[{"b":2}]']); // two writes in flight, the rest waits
    pending[0]!();
    await Promise.resolve(); await Promise.resolve();
    expect(writes[2]).toBe('[{"c":3},{"d":4}]'); // the backlog as one batch
  });

  test('packing rounds fractions to 2 decimals and keeps integers and empty arrays', async () => {
    const { pack, unpack } = await import('../src/net/outbox');
    const s = pack([{ x: 612.3456789, tick: 7, events: [], ok: true, nothing: null }]);
    expect(s).toBe('[{"x":612.35,"tick":7,"events":[],"ok":true,"nothing":null}]');
    expect(unpack(s)).toEqual([{ x: 612.35, tick: 7, events: [], ok: true, nothing: null }]);
  });
});
