// Browser side of server rooms: wsTransport (WebSocket to the room server) and serverFirst
// (try the server, fall back to player-hosted rooms).
import { describe, expect, test } from 'vitest';
import { serverFirst, wsTransport, type WsLike } from '../src/net/ws';
import { RoomError, type Link, type Transport } from '../src/net/transport';

/** A fake room server: decides each socket's handshake reply from its URL. */
class FakeServer {
  sockets: FakeWs[] = [];
  taken = new Set<string>();
  rooms = new Set<string>();
  silent = false;
  readonly WS = (url: string): WsLike => {
    const ws = new FakeWs(url);
    this.sockets.push(ws);
    queueMicrotask(() => this.answer(ws));
    return ws;
  };
  private answer(ws: FakeWs): void {
    if (this.silent) return;
    ws.onopen?.();
    const u = new URL(ws.url);
    const code = u.pathname.split('/').pop()!;
    if (u.searchParams.has('create')) {
      if (this.taken.has(code)) return ws.reply({ t: 'taken' });
      this.rooms.add(code);
    } else if (!this.rooms.has(code) && !u.searchParams.has('public')) return ws.reply({ t: 'notfound' });
    ws.reply({ t: 'ok', code });
  }
}

class FakeWs implements WsLike {
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  send(d: string): void { this.sent.push(d); }
  close(): void { if (this.closed) return; this.closed = true; this.onclose?.(); }
  reply(m: unknown): void { this.onmessage?.({ data: JSON.stringify(m) }); }
}

const failing = (kind: RoomError['kind']): Transport => ({
  createRoom: () => Promise.reject(new RoomError(kind, kind)),
  joinRoom: () => Promise.reject(new RoomError(kind, kind)),
});
const fakeLink = (code: string, isHost: boolean): Link => ({
  code, isHost, send() {}, onMessage() {}, onJoin() {}, onLeave() {}, kick() {}, close() {},
});
const backup: Transport = {
  createRoom: async () => fakeLink('BKUP', true),
  joinRoom: async (code) => fakeLink(code, false),
};

describe('wsTransport', () => {
  test('create opens a room and the link carries messages both ways', async () => {
    const srv = new FakeServer();
    const t = wsTransport('https://rooms.example.dev', { WS: srv.WS, rand: () => 0 });
    const link = await t.createRoom();
    expect(link).toMatchObject({ code: 'AAAA', isHost: false, via: 'server' });
    expect(srv.sockets[0]!.url).toBe('wss://rooms.example.dev/room/AAAA?create=1');
    const got: unknown[] = [];
    link.onMessage((_f, m) => got.push(m));
    srv.sockets[0]!.reply({ t: 'pong', id: 3 });
    link.send({ t: 'ping', id: 3 });
    expect(got).toEqual([{ t: 'pong', id: 3 }]);
    expect(srv.sockets[0]!.sent).toEqual(['{"t":"ping","id":3}']);
  });

  test('create retries a taken code', async () => {
    const srv = new FakeServer();
    srv.taken.add('AAAA');
    let n = 0;
    const t = wsTransport('ws://localhost:8787', { WS: srv.WS, rand: () => (n++ < 4 ? 0 : 0.99) });
    const link = await t.createRoom();
    expect(link.code).toBe('ZZZZ');
    expect(srv.sockets[0]!.closed).toBe(true);
  });

  test('join unknown code rejects not-found', async () => {
    const srv = new FakeServer();
    const t = wsTransport('ws://localhost:8787', { WS: srv.WS });
    await expect(t.joinRoom('KQZT')).rejects.toMatchObject({ kind: 'not-found' });
  });

  test('a server that never answers times out as a network error', async () => {
    const srv = new FakeServer();
    srv.silent = true;
    const t = wsTransport('ws://localhost:8787', { WS: srv.WS, timeoutMs: 10 });
    await expect(t.joinRoom('KQZT')).rejects.toMatchObject({ kind: 'network' });
    expect(srv.sockets[0]!.closed).toBe(true);
  });

  test('the server closing the socket tells the joiner the host left', async () => {
    const srv = new FakeServer();
    srv.rooms.add('KQZT');
    const t = wsTransport('ws://localhost:8787', { WS: srv.WS });
    const link = await t.joinRoom('KQZT');
    const left: string[] = [];
    link.onLeave((p) => left.push(p));
    srv.sockets[0]!.close();
    expect(left).toEqual(['server']);
  });

  test('playPublic asks matchmaking for a code, then joins it as a public game', async () => {
    const srv = new FakeServer();
    const fetchFn = async (url: string) => {
      expect(url).toBe('https://rooms.example.dev/public');
      return { ok: true, json: async () => ({ code: 'PQRS' }) };
    };
    const t = wsTransport('https://rooms.example.dev', { WS: srv.WS, fetch: fetchFn });
    const link = await t.playPublic();
    expect(link.code).toBe('PQRS');
    expect(srv.sockets[0]!.url).toBe('wss://rooms.example.dev/room/PQRS?public=1');
  });

  test('wake pings /health so a sleeping server starts, and ignores failures', async () => {
    const asked: string[] = [];
    const ok = wsTransport('wss://rooms.example.dev/', { fetch: async (url) => { asked.push(url); return { ok: true, json: async () => null }; } });
    ok.wake();
    expect(asked).toEqual(['https://rooms.example.dev/health']);
    const bad = wsTransport('https://rooms.example.dev', { fetch: async () => { throw new Error('offline'); } });
    expect(() => bad.wake()).not.toThrow();
    await new Promise((r) => setTimeout(r, 0)); // a rejected wake must not surface as unhandled
  });
});

describe('serverFirst', () => {
  test('uses the server when it answers', async () => {
    const srv = new FakeServer();
    const t = serverFirst(wsTransport('ws://x', { WS: srv.WS }), backup);
    expect((await t.createRoom()).via).toBe('server');
  });

  test('create falls back when the server fails', async () => {
    const t = serverFirst(failing('network'), backup);
    expect((await t.createRoom()).code).toBe('BKUP');
  });

  test('join falls back when the server says not-found', async () => {
    const t = serverFirst(failing('not-found'), backup);
    const link = await t.joinRoom('KQZT');
    expect(link).toMatchObject({ code: 'KQZT', isHost: false });
  });

  test('join reports not-found when neither has the room', async () => {
    const t = serverFirst(failing('network'), failing('not-found'));
    await expect(t.joinRoom('KQZT')).rejects.toMatchObject({ kind: 'not-found' });
  });
});
