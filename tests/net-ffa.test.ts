// Public FFA: starts at once, people join any time (from the next round), endless rounds, up to 8 cars, chat.
import { describe, expect, test } from 'vitest';
import { TUNING } from '../src/config';
import { ClientSession } from '../src/net/client';
import { FfaHost } from '../src/net/ffa-host';
import { findPublicRoom, listPublicRoom } from '../src/net/lobbies';
import { LoopbackHub } from '../src/net/loopback';
import { MemRelay } from '../src/net/memrelay';
import type { ToJoiner } from '../src/net/protocol';

async function setup() {
  const hub = new LoopbackHub();
  const link = await hub.transport().createRoom();
  const host = new FfaHost(link, 'Ann');
  host.begin(7);
  let now = 0;
  const join = async (name: string) => {
    const l = await hub.transport().joinRoom(link.code);
    const got: ToJoiner[] = [];
    l.onMessage((_f, m) => got.push(m as ToJoiner));
    const c = new ClientSession(l, name, () => now);
    hub.flush();
    return { c, l, got };
  };
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) { now += 1 / 60; host.step(0); hub.flush(); }
  };
  /** Runs until the next round's countdown starts (round number goes up). */
  const nextRound = () => {
    const r = host.match!.round;
    for (let i = 0; i < 60 * 120 && host.match!.round === r; i++) { now += 1 / 60; host.step(0); hub.flush(); }
  };
  return { hub, host, join, run, nextRound };
}

describe('public FFA host', () => {
  test('starts at once: the host plus bots, endless (no match end)', async () => {
    const { host } = await setup();
    expect(host.match!.slots.map((s) => s.isBot)).toEqual([false, true, true, true]);
    expect(host.match!.mode).toBe('ffa');
  });

  test('a joiner mid-round waits, then takes a bot seat from the next round', async () => {
    const { host, join, run, nextRound } = await setup();
    run(4);
    const bo = await join('Bo');
    expect(bo.c.state).toBe('lobby');
    expect(bo.got.some((m) => m.t === 'lobby')).toBe(true);
    nextRound();
    expect(bo.c.state).toBe('playing');
    const slots = host.match!.slots;
    expect(slots.map((s) => s.name).slice(0, 2)).toEqual(['Ann', 'Bo']);
    expect(slots.filter((s) => s.isBot)).toHaveLength(2);
    expect(bo.c.you).toBe(1);
    expect(bo.c.match!.slots.map((s) => s.name)).toEqual(slots.map((s) => s.name));
  }, 60_000);

  test('points stay with the player across round changes, and nobody ever wins the match', async () => {
    const { host, nextRound } = await setup();
    for (let r = 0; r < 4; r++) nextRound();
    expect(host.match!.phase).not.toBe('matchEnd');
    const before = host.match!.totals[0]!;
    nextRound();
    expect(host.match!.totals[0]!).toBeGreaterThanOrEqual(before);
    expect(host.match!.round).toBeGreaterThanOrEqual(6);
  }, 60_000);

  test('a leaver drives as a bot until the round ends, then the seat is gone', async () => {
    const { host, join, nextRound } = await setup();
    const bo = await join('Bo');
    nextRound();
    expect(host.match!.slots[1]!.name).toBe('Bo');
    bo.l.close();
    nextRound();
    expect(host.match!.slots.map((s) => s.name)).not.toContain('Bo');
    expect(host.match!.slots).toHaveLength(4); // a bot took the seat back
  }, 60_000);

  test('up to FFA_MAX_CARS humans; the next one is told the room is full', async () => {
    const { join, nextRound, host } = await setup();
    const js = [];
    for (let i = 1; i < TUNING.FFA_MAX_CARS; i++) js.push(await join(`P${i}`));
    const extra = await join('Late');
    expect(extra.c.state).toBe('refused');
    expect(extra.c.refusedReason).toBe('full');
    nextRound();
    expect(host.match!.slots).toHaveLength(TUNING.FFA_MAX_CARS);
    expect(host.match!.slots.every((s) => !s.isBot)).toBe(true);
    expect(host.match!.world.cars).toHaveLength(TUNING.FFA_MAX_CARS);
  }, 60_000);

  test('chat reaches everyone with the sender name; long messages are cut, floods are dropped', async () => {
    const { host, join, hub } = await setup();
    const heard: string[] = [];
    host.onChat((c) => heard.push(`${c.name}: ${c.text}`));
    const bo = await join('Bo');
    const cy = await join('Cy');
    bo.l.send({ t: 'chat', text: 'hi all' });
    bo.l.send({ t: 'chat', text: 'spam' }); // inside the rate limit: dropped
    hub.flush();
    host.chat('x'.repeat(200));
    hub.flush();
    const cyChats = cy.got.filter((m): m is Extract<ToJoiner, { t: 'chat' }> => m.t === 'chat');
    expect(cyChats.map((m) => m.text)).toEqual(['hi all', 'x'.repeat(TUNING.CHAT_MAX)]);
    expect(cyChats[0]!.name).toBe('Bo');
    expect(heard[0]).toBe('Bo: hi all');
  });
});

describe('public room list', () => {
  test('finds the fullest open room; full and closed rooms are skipped', async () => {
    const mem = new MemRelay();
    const a = await listPublicRoom(mem.client(), 'AAAA');
    const b = await listPublicRoom(mem.client(), 'BBBB');
    const c = await listPublicRoom(mem.client(), 'CCCC');
    a.update(2);
    b.update(5);
    c.update(TUNING.FFA_MAX_CARS);
    await mem.settle();
    expect(await findPublicRoom(mem.client())).toBe('BBBB');
    b.close();
    await mem.settle();
    expect(await findPublicRoom(mem.client())).toBe('AAAA');
    a.close();
    await mem.settle();
    expect(await findPublicRoom(mem.client())).toBeNull();
  });
});
