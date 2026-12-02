// Server-hosted rooms: the server runs HostSession / FfaHost headless (no seat of its own).
// The first person in seat order is the owner and sends the lobby commands.
import { describe, expect, test } from 'vitest';
import { TUNING } from '../src/config';
import { ClientSession } from '../src/net/client';
import { LoopbackHub } from '../src/net/loopback';
import type { ToJoiner } from '../src/net/protocol';
import { ServerRoom } from '../src/net/server-room';
import type { Link } from '../src/net/transport';

interface J { l: Link; c: ClientSession; got: ToJoiner[] }

async function setup(kind: 'private' | 'public') {
  const hub = new LoopbackHub();
  const link = await hub.transport().createRoom();
  const room = new ServerRoom(link, kind, () => 42);
  let now = 0;
  const join = async (name: string): Promise<J> => {
    const l = await hub.transport().joinRoom(link.code);
    const got: ToJoiner[] = [];
    l.onMessage((_f, m) => got.push(m as ToJoiner));
    const c = new ClientSession(l, name, () => now);
    hub.flush();
    return { l, c, got };
  };
  const run = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      now += 1 / 60;
      room.tick(now);
      hub.flush();
    }
  };
  return { hub, room, join, run };
}

const last = <T extends ToJoiner['t']>(j: J, t: T): Extract<ToJoiner, { t: T }> | undefined =>
  j.got.filter((m) => m.t === t).at(-1) as Extract<ToJoiner, { t: T }> | undefined;

describe('server room (private)', () => {
  test('first joiner is owner', async () => {
    const { join } = await setup('private');
    const a = await join('Ann');
    const b = await join('Bo');
    expect(a.c.lobby?.seats.map((s) => s.name)).toEqual(['Ann', 'Bo']);
    expect(a.c.isOwner).toBe(true);
    expect(b.c.isOwner).toBe(false);
    expect(b.c.you).toBe(1);
  });

  test('non-owner commands are ignored', async () => {
    const { hub, room, join } = await setup('private');
    await join('Ann');
    const b = await join('Bo');
    b.c.sendSet({ bots: false, mode: 'nogaps' });
    b.c.sendStart();
    hub.flush();
    expect(room.host.started).toBe(false);
    expect(b.c.lobby).toMatchObject({ bots: true, mode: 'classic' });
  });

  test('server rooms offer Easy and Medium only: Impossible is refused, lobby lists the levels', async () => {
    const { hub, join } = await setup('private');
    const a = await join('Ann');
    const b = await join('Bo');
    expect(b.c.lobby?.levels).toEqual(['easy', 'medium']);
    a.c.sendSet({ difficulty: 'impossible' });
    hub.flush();
    expect(b.c.lobby?.difficulty).toBe('medium');
    a.c.sendSet({ difficulty: 'easy' });
    hub.flush();
    expect(b.c.lobby?.difficulty).toBe('easy');
  });

  test('owner starts, everyone gets start and snaps', async () => {
    const { hub, room, join, run } = await setup('private');
    const a = await join('Ann');
    const b = await join('Bo');
    a.c.sendSet({ difficulty: 'easy', mode: 'nogaps' });
    hub.flush();
    expect(b.c.lobby).toMatchObject({ difficulty: 'easy', mode: 'nogaps' });
    a.c.sendStart();
    hub.flush();
    expect(room.host.started).toBe(true);
    expect(last(a, 'start')).toMatchObject({ you: 0, seed: 42, mode: 'nogaps' });
    expect(last(b, 'start')).toMatchObject({ you: 1 });
    expect(last(a, 'start')!.slots.map((s) => s.isBot)).toEqual([false, false, true, true]);
    run(1);
    expect(a.c.state).toBe('playing');
    expect(last(b, 'snap')!.snap.tick).toBeGreaterThanOrEqual(59);
  });

  test('owner leaves, next becomes owner', async () => {
    const { hub, room, join } = await setup('private');
    const a = await join('Ann');
    const b = await join('Bo');
    a.l.close();
    hub.flush();
    expect(b.c.you).toBe(0);
    expect(b.c.isOwner).toBe(true);
    b.c.sendStart();
    hub.flush();
    expect(room.host.started).toBe(true);
  });

  test('owner again returns everyone to lobby', async () => {
    const { hub, room, join, run } = await setup('private');
    const a = await join('Ann');
    const b = await join('Bo');
    a.c.sendStart();
    hub.flush();
    a.c.sendAgain(); // too early: ignored
    hub.flush();
    expect(room.host.started).toBe(true);
    room.host.match!.phase = 'matchEnd';
    a.c.sendAgain();
    hub.flush();
    expect(room.host.started).toBe(false);
    expect(b.c.state).toBe('lobby');
    run(0.1);
  });

  test('empty after everyone leaves mid-match', async () => {
    const { hub, room, join, run } = await setup('private');
    const a = await join('Ann');
    const b = await join('Bo');
    a.c.sendStart();
    hub.flush();
    run(0.5);
    expect(room.empty).toBe(false);
    a.l.close();
    hub.flush();
    expect(room.empty).toBe(false);
    b.l.close();
    hub.flush();
    expect(room.empty).toBe(true);
  });
});

describe('server room (public)', () => {
  test('first joiner plays at once', async () => {
    const { room, join, run } = await setup('public');
    expect(room.empty).toBe(true);
    const a = await join('Ann');
    expect(a.c.state).toBe('playing');
    expect(a.c.you).toBe(0);
    expect(room.host.match!.slots.map((s) => s.isBot)).toEqual([false, true, true, true]);
    run(0.5);
    expect(a.c.lastSnapAt).not.toBeNull();
    const b = await join('Bo'); // mid-round: waits for the next round
    expect(b.c.lobby?.waiting).toBe(true);
    expect(room.people).toBe(2);
  });

  test('9th person refused', async () => {
    const { join } = await setup('public');
    for (let i = 0; i < TUNING.FFA_MAX_CARS; i++) await join(`p${i}`);
    const late = await join('late');
    expect(late.c.state).toBe('refused');
  });

  test('a waiting joiner starts at once when the last player leaves', async () => {
    const { hub, room, join } = await setup('public');
    const a = await join('Ann');
    const b = await join('Bo');
    expect(b.c.lobby?.waiting).toBe(true);
    a.l.close();
    hub.flush();
    expect(b.c.state).toBe('playing');
    expect(room.host.match!.slots[0]!.name).toBe('Bo');
  });
});
