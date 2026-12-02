// Every room on one server process (the Render room server): rooms by code, the handshake answers,
// one clock for all rooms, and Play Online matchmaking. Speaks the same handshake as the Worker:
// {t:'ok', code} then the normal ToHost / ToJoiner messages, or {t:'notfound'} / {t:'taken'}.
// No DOM, Node or Cloudflare types here, so tests drive it with fake sockets.
import { Matchmaker } from './server-lobby';
import { ServerLink, type ServerSocket } from './server-link';
import { ServerRoom } from './server-room';

export interface ConnectFlags { create?: boolean; public?: boolean }

/** What the server calls for one connected socket. */
export interface Joined {
  receive(data: string): void;
  /** The socket closed or failed. Safe to call more than once. */
  closed(): void;
}

interface Live { link: ServerLink; room: ServerRoom }

export class RoomHub {
  private readonly live = new Map<string, Live>();
  private readonly seed: () => number;
  private readonly mm: Matchmaker;
  private nowMs = 0;

  constructor(opts: { seed?: () => number; rand?: () => number } = {}) {
    const rand = opts.rand ?? Math.random;
    this.seed = opts.seed ?? (() => Math.floor(rand() * 100000));
    this.mm = new Matchmaker(rand);
  }

  /** Rooms open now. */
  get rooms(): number {
    return this.live.size;
  }

  /** People in all rooms. */
  get people(): number {
    let n = 0;
    for (const r of this.live.values()) n += r.room.people;
    return n;
  }

  /** A socket asked for room `code` (already normalised). Null: it was answered and closed. */
  connect(code: string, flags: ConnectFlags, sock: ServerSocket): Joined | null {
    let r = this.live.get(code);
    const refuse = (t: 'notfound' | 'taken'): null => {
      sock.send(JSON.stringify({ t }));
      sock.close(1000, t);
      return null;
    };
    if (!r) {
      if (!flags.create && !flags.public) return refuse('notfound');
      const link = new ServerLink(code);
      r = { link, room: new ServerRoom(link, flags.public ? 'public' : 'private', this.seed) };
      this.live.set(code, r);
    } else if (flags.create || (flags.public && r.room.kind !== 'public')) {
      return refuse('taken');
    }
    const { link } = r;
    sock.send(JSON.stringify({ t: 'ok', code }));
    const id = link.add(sock);
    let gone = false;
    return {
      receive: (data) => { if (!gone) link.receive(id, data); },
      closed: () => {
        if (gone) return;
        gone = true;
        link.drop(id);
        if (link.size === 0 && this.live.get(code)?.link === link) this.shut(code);
      },
    };
  }

  /** Play Online: the code of the game to join (GET /public). */
  findPublic(nowS: number): string {
    return this.mm.find(nowS * 1000);
  }

  /** Call often (one server timer); runs every room's due steps. `nowS` is a clock in seconds. */
  tick(nowS: number): void {
    this.nowMs = nowS * 1000;
    for (const [code, r] of this.live) {
      r.room.tick(nowS);
      if (r.room.kind === 'public') this.mm.report(code, Math.max(1, r.room.people), this.nowMs);
    }
  }

  private shut(code: string): void {
    const r = this.live.get(code);
    if (!r) return;
    this.live.delete(code);
    if (r.room.kind === 'public') this.mm.report(code, 0, this.nowMs);
    r.link.close();
  }
}
