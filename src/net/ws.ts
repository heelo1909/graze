// Browser side of server-hosted rooms: a WebSocket to the room server (server/worker.ts), and
// serverFirst, which falls back to player-hosted rooms when the server can't help.
// Handshake: the server's first message is {t:'ok', code} | {t:'taken'} | {t:'notfound'}; after
// that the socket carries the normal ToHost / ToJoiner messages. No DOM access in src/net/ (only
// the WebSocket and fetch globals, which are injected in tests).
import { TUNING } from '../config';
import { makeRoomCode } from './code';
import { RoomError, type Link, type OnStatus, type PeerId, type Transport } from './transport';

/** The parts of a browser WebSocket used here. */
export interface WsLike {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

type FetchLike = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export interface WsOptions {
  WS?: (url: string) => WsLike;
  fetch?: FetchLike;
  rand?: () => number;
  timeoutMs?: number;
}

export interface ServerTransport extends Transport {
  /** "Play Online" on the server: the fullest open public game, or a new one. */
  playPublic(onStatus?: OnStatus): Promise<Link>;
  /** Pings the server so a free host that sleeps when idle (Render) starts waking now. Never throws. */
  wake(): void;
}

const MAX_CODE_TRIES = 5;
const HOST_ID: PeerId = 'server';
const unreachable = (): RoomError => new RoomError('network', "Couldn't reach the game server");

/** The joiner's end of a room on the server. */
class WsLink implements Link {
  readonly isHost = false;
  readonly via = 'server' as const;
  private readonly msgCbs: Array<(from: PeerId, msg: unknown) => void> = [];
  private readonly leaveCbs: Array<(peer: PeerId) => void> = [];
  /** Messages that arrived before anyone listened. */
  private early: unknown[] = [];
  private closedByUs = false;

  constructor(readonly code: string, private readonly ws: WsLike) {
    ws.onmessage = (ev) => {
      const msg = parse(ev.data);
      if (msg === undefined) return;
      if (this.msgCbs.length === 0) this.early.push(msg);
      else for (const cb of this.msgCbs) cb(HOST_ID, msg);
    };
    ws.onclose = () => {
      if (this.closedByUs) return;
      this.closedByUs = true;
      for (const cb of this.leaveCbs) cb(HOST_ID);
    };
    ws.onerror = null;
  }

  send(msg: unknown): void {
    if (this.closedByUs) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch { /* closing: the close event follows */ }
  }
  onMessage(cb: (from: PeerId, msg: unknown) => void): void {
    this.msgCbs.push(cb);
    const early = this.early;
    this.early = [];
    for (const m of early) cb(HOST_ID, m);
  }
  onJoin(): void {}
  onLeave(cb: (peer: PeerId) => void): void {
    this.leaveCbs.push(cb);
  }
  kick(): void {}
  close(): void {
    if (this.closedByUs) return;
    this.closedByUs = true;
    this.ws.close();
  }
}

function parse(data: unknown): unknown {
  if (typeof data !== 'string') return undefined;
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return undefined;
  }
}

/** `base` is the server's http(s) or ws(s) address. */
export function wsTransport(base: string, opts: WsOptions = {}): ServerTransport {
  const root = base.replace(/\/+$/, '');
  const wsRoot = root.replace(/^http/, 'ws');
  const httpRoot = root.replace(/^ws/, 'http');
  const open = opts.WS ?? ((url: string) => new WebSocket(url) as unknown as WsLike);
  const doFetch: FetchLike = opts.fetch ?? ((url) => fetch(url));
  const rand = opts.rand ?? Math.random;
  const timeoutMs = opts.timeoutMs ?? TUNING.NET_SERVER_TIMEOUT_S * 1000;

  /** Opens `/room/<code>` and waits for the handshake. */
  function connect(code: string, query: string): Promise<Link> {
    return new Promise<Link>((resolve, reject) => {
      let ws: WsLike;
      try {
        ws = open(`${wsRoot}/room/${code}${query}`);
      } catch {
        reject(unreachable());
        return;
      }
      let done = false;
      const finish = (err: RoomError | null): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err === null) {
          resolve(new WsLink(code, ws));
          return;
        }
        ws.onclose = null;
        try { ws.close(); } catch { /* already closed */ }
        reject(err);
      };
      const timer = setTimeout(() => finish(unreachable()), timeoutMs);
      ws.onmessage = (ev) => {
        const m = parse(ev.data) as { t?: unknown } | undefined;
        if (m?.t === 'ok') finish(null);
        else if (m?.t === 'taken') finish(new RoomError('taken', 'Room code in use'));
        else if (m?.t === 'notfound') finish(new RoomError('not-found', 'Room not found'));
      };
      ws.onclose = () => finish(unreachable());
      ws.onerror = () => finish(unreachable());
    });
  }

  return {
    async createRoom(onStatus?: OnStatus): Promise<Link> {
      onStatus?.('Opening a room on the game server…');
      for (let i = 0; i < MAX_CODE_TRIES; i++) {
        try {
          return await connect(makeRoomCode(rand), '?create=1');
        } catch (e) {
          if (!(e instanceof RoomError && e.kind === 'taken')) throw e;
        }
      }
      throw new RoomError('taken', 'Could not find a free room code');
    },
    joinRoom(code: string, onStatus?: OnStatus): Promise<Link> {
      onStatus?.('Joining on the game server…');
      return connect(code, '');
    },
    async playPublic(onStatus?: OnStatus): Promise<Link> {
      onStatus?.('Looking for a game…');
      let code: unknown;
      try {
        const res = await doFetch(`${httpRoot}/public`);
        if (!res.ok) throw unreachable();
        code = ((await res.json()) as { code?: unknown } | null)?.code;
      } catch {
        throw unreachable();
      }
      if (typeof code !== 'string') throw unreachable();
      return connect(code, '?public=1');
    },
    wake(): void {
      try {
        void doFetch(`${httpRoot}/health`).catch(() => undefined);
      } catch { /* no network: nothing to wake */ }
    },
  };
}

/** Server rooms first; player-hosted rooms (`backup`) when the server can't be reached or doesn't have the code. */
export function serverFirst(server: Transport, backup: Transport): Transport {
  return {
    async createRoom(onStatus?: OnStatus): Promise<Link> {
      try {
        return await server.createRoom(onStatus);
      } catch {
        return backup.createRoom(onStatus);
      }
    },
    async joinRoom(code: string, onStatus?: OnStatus): Promise<Link> {
      try {
        return await server.joinRoom(code, onStatus);
      } catch {
        return backup.joinRoom(code, onStatus);
      }
    },
  };
}
