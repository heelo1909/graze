// RoomHub: every room on one server process (the Render server), plus Play Online matchmaking.
// It answers like the Worker: {t:'ok', code} then the normal messages, or {t:'notfound'} / {t:'taken'}.
import { describe, expect, test } from 'vitest';
import { TUNING } from '../src/config';
import type { ToJoiner } from '../src/net/protocol';
import { RoomHub } from '../src/net/server-hub';
import { Matchmaker } from '../src/net/server-lobby';

class Sock {
  got: Array<{ t: string } & Record<string, unknown>> = [];
  closed = false;
  send(d: string): void { this.got.push(JSON.parse(d)); }
  close(): void { this.closed = true; }
  last<T extends ToJoiner['t'] | 'ok' | 'taken' | 'notfound'>(t: T) { return this.got.filter((m) => m.t === t).at(-1); }
}

const hello = (name: string) => JSON.stringify({ t: 'hello', name });

describe('RoomHub', () => {
  test('create, join, and an unknown code is notfound', () => {
    const hub = new RoomHub({ seed: () => 7 });
    const a = new Sock();
    const ja = hub.connect('ABCD', { create: true }, a)!;
    expect(a.got[0]).toEqual({ t: 'ok', code: 'ABCD' });
    ja.receive(hello('Ann'));
    const b = new Sock();
    hub.connect('ABCD', {}, b)!.receive(hello('Bo'));
    expect(b.last('lobby')).toMatchObject({ you: 1, owner: 0 });
    expect(hub.rooms).toBe(1);

    const c = new Sock();
    expect(hub.connect('WXYZ', {}, c)).toBeNull();
    expect(c.got).toEqual([{ t: 'notfound' }]);
    expect(c.closed).toBe(true);
  });

  test('creating a code that is in use is taken; a private code is taken for public too', () => {
    const hub = new RoomHub({ seed: () => 7 });
    hub.connect('ABCD', { create: true }, new Sock());
    const s = new Sock();
    expect(hub.connect('ABCD', { create: true }, s)).toBeNull();
    expect(s.got).toEqual([{ t: 'taken' }]);
    const p = new Sock();
    expect(hub.connect('ABCD', { public: true }, p)).toBeNull();
    expect(p.got).toEqual([{ t: 'taken' }]);
  });

  test('the room is removed when the last socket closes', () => {
    const hub = new RoomHub({ seed: () => 7 });
    const ja = hub.connect('ABCD', { create: true }, new Sock())!;
    const jb = hub.connect('ABCD', {}, new Sock())!;
    ja.closed();
    expect(hub.rooms).toBe(1);
    jb.closed();
    jb.closed(); // safe twice
    expect(hub.rooms).toBe(0);
    expect(hub.connect('ABCD', {}, new Sock())).toBeNull();
  });

  test('tick steps every room: a started private room sends snaps', () => {
    const hub = new RoomHub({ seed: () => 7 });
    const a = new Sock();
    const ja = hub.connect('ABCD', { create: true }, a)!;
    ja.receive(hello('Ann'));
    ja.receive(JSON.stringify({ t: 'start' }));
    for (let i = 0; i <= 60; i++) hub.tick(i / 60);
    expect(a.got.filter((m) => m.t === 'snap').length).toBeGreaterThan(20);
  });

  test('Play Online: findPublic gives the same open game until it is full', () => {
    let r = 0;
    const hub = new RoomHub({ seed: () => 7, rand: () => (r = (r + 0.37) % 1) });
    const code = hub.findPublic(0);
    expect(hub.findPublic(0)).toBe(code); // a just-handed-out code counts, so friends land together
    for (let i = 0; i < TUNING.FFA_MAX_CARS; i++) {
      const s = new Sock();
      hub.connect(code, { public: true }, s)!.receive(hello(`P${i}`));
    }
    hub.tick(1);
    expect(hub.findPublic(1)).not.toBe(code);
  });
});

describe('Matchmaker', () => {
  test('picks the fullest fresh game with space; forgets stale and empty ones', () => {
    let r = 0;
    const mm = new Matchmaker(() => (r = (r + 0.37) % 1));
    mm.report('AAAA', 2, 0);
    mm.report('BBBB', 5, 0);
    mm.report('CCCC', TUNING.FFA_MAX_CARS, 0);
    expect(mm.find(1000)).toBe('BBBB');
    mm.report('BBBB', 0, 1000);
    expect(mm.find(1000)).toBe('AAAA');
    const later = TUNING.PUBLIC_STALE_S * 1000 + 1;
    const fresh = mm.find(later);
    expect(['AAAA', 'BBBB', 'CCCC']).not.toContain(fresh);
  });
});
