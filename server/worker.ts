// The room server (Cloudflare Worker + Durable Objects, free plan). Each room code is one `Room`
// object that runs the real match (ServerRoom: the same HostSession / FfaHost code a player's tab
// runs) and talks to players over WebSockets. One `Lobby` object does Play Online matchmaking.
//   GET /room/<CODE>?create=1   open a new private room (answers {t:'taken'} if the code is in use)
//   GET /room/<CODE>?public=1   join or open a public game (codes come from /public)
//   GET /room/<CODE>            join a room ({t:'notfound'} if there is none)
//   GET /public                 {code}: the fullest open public game, or a fresh code
// After {t:'ok', code} the socket carries the normal ToHost / ToJoiner messages (src/net/protocol.ts).
import { DT, TUNING } from '../src/config';
import { makeRoomCode, normalizeCode } from '../src/net/code';
import { ServerLink } from '../src/net/server-link';
import { ServerRoom, type RoomKind } from '../src/net/server-room';

interface Env {
  ROOMS: DurableObjectNamespace;
  LOBBY: DurableObjectNamespace;
  /** Comma-separated page origins allowed to connect; empty or unset allows any. */
  ALLOWED_ORIGINS?: string;
}

const LOBBY_NAME = 'lobby';

function allowedOrigin(req: Request, env: Env): string | null {
  const origin = req.headers.get('Origin');
  const list = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (list.length === 0) return origin ?? '*';
  return origin !== null && list.includes(origin) ? origin : null;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const origin = allowedOrigin(req, env);
    if (origin === null) return new Response('Forbidden', { status: 403 });
    const cors = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };

    if (url.pathname === '/public') {
      const res = await env.LOBBY.get(env.LOBBY.idFromName(LOBBY_NAME)).fetch('https://lobby/find');
      return new Response(await res.text(), { headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    const m = /^\/room\/([A-Za-z]{4})$/.exec(url.pathname);
    const code = m ? normalizeCode(m[1]!) : null;
    if (code === null) return new Response('Not found', { status: 404, headers: cors });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426, headers: cors });
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
  },
};

/** One room: lives while someone is connected. */
export class Room {
  private link: ServerLink | null = null;
  private room: ServerRoom | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private reported = -1;
  private reportedAt = 0;

  constructor(_state: DurableObjectState, private readonly env: Env) {}

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const code = normalizeCode(url.pathname.split('/').pop() ?? '') ?? '';
    const create = url.searchParams.has('create');
    const isPublic = url.searchParams.has('public');
    const pair = new WebSocketPair();
    const client = pair[0];
    const ws = pair[1];
    ws.accept();
    const answer = (msg: object): Response => {
      ws.send(JSON.stringify(msg));
      ws.close(1000, 'bye');
      return new Response(null, { status: 101, webSocket: client });
    };

    if (this.room === null) {
      if (!create && !isPublic) return answer({ t: 'notfound' });
      this.open(code, isPublic ? 'public' : 'private');
    } else if (create || (isPublic && this.room.kind !== 'public')) {
      return answer({ t: 'taken' });
    }
    const link = this.link!;
    ws.send(JSON.stringify({ t: 'ok', code }));
    const id = link.add({ send: (d) => ws.send(d), close: (c, r) => ws.close(c, r) });
    ws.addEventListener('message', (ev) => link.receive(id, typeof ev.data === 'string' ? ev.data : ''));
    const gone = (): void => {
      link.drop(id);
      if (this.link === link && link.size === 0) this.shut();
    };
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);
    return new Response(null, { status: 101, webSocket: client });
  }

  private open(code: string, kind: RoomKind): void {
    this.link = new ServerLink(code);
    this.room = new ServerRoom(this.link, kind, () => Math.floor(Math.random() * 100000));
    this.reported = -1;
    this.timer = setInterval(() => this.tick(), DT * 1000);
  }

  private tick(): void {
    const room = this.room;
    if (!room) return;
    room.tick(Date.now() / 1000);
    if (room.kind === 'public') this.report(room.people);
  }

  /** Public games tell matchmaking how full they are (on change, and every NET_SERVER_LISTING_S). */
  private report(people: number): void {
    const now = Date.now();
    if (people === this.reported && now - this.reportedAt < TUNING.NET_SERVER_LISTING_S * 1000) return;
    this.reported = people;
    this.reportedAt = now;
    const code = this.link?.code;
    if (!code) return;
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName(LOBBY_NAME));
    void lobby.fetch('https://lobby/report', { method: 'POST', body: JSON.stringify({ code, n: people }) }).catch(() => undefined);
  }

  /** Everyone left: stop ticking so the object can go idle (and stop costing duration). */
  private shut(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    if (this.room?.kind === 'public') this.report(0);
    this.link?.close();
    this.link = null;
    this.room = null;
  }
}

/** Play Online matchmaking: open public games and how many people are in each. */
export class Lobby {
  private readonly rooms = new Map<string, { n: number; at: number }>();

  constructor(_state: DurableObjectState, _env: Env) {}

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
    for (const [code, r] of this.rooms) if (now - r.at > TUNING.PUBLIC_STALE_S * 1000) this.rooms.delete(code);

    if (url.pathname === '/report' && req.method === 'POST') {
      const body = (await req.json().catch(() => null)) as { code?: unknown; n?: unknown } | null;
      const code = typeof body?.code === 'string' ? normalizeCode(body.code) : null;
      const n = typeof body?.n === 'number' ? body.n : -1;
      if (code !== null && n >= 0) {
        if (n === 0) this.rooms.delete(code);
        else this.rooms.set(code, { n, at: now });
      }
      return new Response('ok');
    }

    // the fullest fresh game with space; a just-handed-out code counts (n 0) so friends land together
    let best: string | null = null;
    let bestN = -1;
    for (const [code, r] of this.rooms) {
      if (r.n < TUNING.FFA_MAX_CARS && r.n > bestN) { best = code; bestN = r.n; }
    }
    if (best === null) {
      do best = makeRoomCode(Math.random); while (this.rooms.has(best));
      this.rooms.set(best, { n: 0, at: now });
    }
    return Response.json({ code: best });
  }
}
