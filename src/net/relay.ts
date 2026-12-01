// Relay transport: carries room messages through a shared realtime database (Firebase, see
// firebase.ts) for networks that block direct laptop-to-laptop links. Same Link semantics as
// PeerJS and the loopback. The host still runs the game; the database only carries messages.
// No DOM access in src/net/.
//
// Layout under rooms/<CODE>/ (the host's disconnect removes the whole room):
//   host            {at}             the room is open while this exists
//   peers/<id>      {at}             one per joiner, removed when it disconnects or is kicked
//   toHost/<key>    {f: id, m}       joiner → host, deleted once read
//   to/<id>/<key>   {m}              host → one joiner, deleted once read
// `m` is a batch of messages packed into one JSON string (outbox.ts): the database would drop
// empty arrays and nulls, and one write in flight per target keeps a slow upload from piling up.
import { normalizeCode } from './code';
import { Outbox, unpack } from './outbox';
import { RoomError } from './transport';
import type { Link, PeerId } from './transport';

/** The few database operations the relay needs; firebase.ts and memrelay.ts implement it. */
export interface RelayDb {
  set(path: string, value: unknown): Promise<void>;
  /** Appends `value` under `path` with a time-ordered key. */
  push(path: string, value: unknown): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** The value at `path` (objects for branches), or null. */
  read(path: string): Promise<unknown>;
  /** Existing children first (in key order), then new ones as they appear. Returns unsubscribe. */
  onChildAdded(path: string, cb: (key: string, value: unknown) => void): () => void;
  onChildRemoved(path: string, cb: (key: string) => void): () => void;
  /** Fires when `path` stops existing (having existed). Returns unsubscribe. */
  onGone(path: string, cb: () => void): () => void;
  /** The server removes `path` when this client disconnects. */
  removeOnDisconnect(path: string): Promise<void>;
  close(): void;
}

export interface RelayTransport {
  /** Opens room `code` (rejects 'taken' if it is live). */
  host(code: string): Promise<Link>;
  join(code: string): Promise<Link>;
}

const ID_LEN = 10;
const ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';

function newId(): string {
  let s = '';
  for (let i = 0; i < ID_LEN; i++) s += ID_CHARS.charAt(Math.floor(Math.random() * ID_CHARS.length));
  return s;
}

type MsgCb = (from: PeerId, msg: unknown) => void;
type PeerCb = (peer: PeerId) => void;

abstract class RelayLink implements Link {
  readonly via = 'backup' as const;
  protected readonly msgCbs: MsgCb[] = [];
  protected readonly joinCbs: PeerCb[] = [];
  protected readonly leaveCbs: PeerCb[] = [];
  protected readonly unsubs: Array<() => void> = [];
  protected closed = false;
  abstract readonly isHost: boolean;

  constructor(protected readonly db: RelayDb, readonly code: string) {}

  protected get room(): string { return `rooms/${this.code}`; }

  abstract send(msg: unknown, to?: PeerId): void;
  abstract kick(peer: PeerId): void;
  onMessage(cb: MsgCb): void { this.msgCbs.push(cb); }
  onJoin(cb: PeerCb): void { this.joinCbs.push(cb); }
  onLeave(cb: PeerCb): void { this.leaveCbs.push(cb); }

  protected shutdown(paths: string[]): void {
    if (this.closed) return;
    this.closed = true;
    for (const u of this.unsubs) u();
    for (const p of paths) void this.db.remove(p).catch(() => undefined);
    this.db.close();
  }
  abstract close(): void;
}

class RelayHostLink extends RelayLink {
  readonly isHost = true;
  private readonly joined = new Set<PeerId>();
  private readonly kicked = new Set<PeerId>();
  /** One outgoing queue per joiner (a kick waits for it to drain, so the last message lands first). */
  private readonly outboxes = new Map<PeerId, Outbox>();

  constructor(db: RelayDb, code: string) {
    super(db, code);
    this.unsubs.push(
      db.onChildAdded(`${this.room}/peers`, (id) => {
        if (this.closed || this.joined.has(id) || this.kicked.has(id)) return;
        this.joined.add(id);
        for (const cb of this.joinCbs) cb(id);
      }),
      db.onChildRemoved(`${this.room}/peers`, (id) => {
        if (this.closed || !this.joined.delete(id)) return;
        for (const cb of this.leaveCbs) cb(id);
      }),
      db.onChildAdded(`${this.room}/toHost`, (key, value) => {
        void db.remove(`${this.room}/toHost/${key}`).catch(() => undefined);
        const v = value as { f?: unknown; m?: unknown } | null;
        const from = typeof v?.f === 'string' ? v.f : '';
        if (this.closed || !from || this.kicked.has(from)) return;
        for (const msg of unpack(v?.m)) for (const cb of this.msgCbs) cb(from, msg);
      }),
    );
  }

  private outbox(id: PeerId): Outbox {
    let o = this.outboxes.get(id);
    if (!o) {
      o = new Outbox((m) => this.db.push(`${this.room}/to/${id}`, { m }));
      this.outboxes.set(id, o);
    }
    return o;
  }

  send(msg: unknown, to?: PeerId): void {
    if (this.closed) return;
    const targets = to === undefined ? [...this.joined] : this.joined.has(to) ? [to] : [];
    for (const id of targets) this.outbox(id).send(msg);
  }

  kick(peer: PeerId): void {
    if (this.closed || !this.joined.delete(peer)) return;
    this.kicked.add(peer);
    const after = this.outboxes.get(peer)?.idle() ?? Promise.resolve();
    void after.then(() => this.db.remove(`${this.room}/peers/${peer}`)).catch(() => undefined);
  }

  close(): void { this.shutdown([this.room]); }
}

class RelayJoinLink extends RelayLink {
  readonly isHost = false;
  private left = false;
  private readonly out: Outbox;

  constructor(db: RelayDb, code: string, private readonly id: string) {
    super(db, code);
    this.out = new Outbox((m) => db.push(`${this.room}/toHost`, { f: id, m }));
    const leave = (): void => {
      if (this.closed || this.left) return;
      this.left = true;
      for (const cb of this.leaveCbs) cb(this.code);
    };
    this.unsubs.push(
      db.onChildAdded(`${this.room}/to/${id}`, (key, value) => {
        void db.remove(`${this.room}/to/${id}/${key}`).catch(() => undefined);
        if (this.closed || this.left) return;
        for (const msg of unpack((value as { m?: unknown } | null)?.m)) for (const cb of this.msgCbs) cb(this.code, msg);
      }),
      db.onGone(`${this.room}/host`, leave), // the host left
      db.onGone(`${this.room}/peers/${id}`, leave), // we were kicked (or timed out)
    );
  }

  send(msg: unknown): void {
    if (this.closed || this.left) return;
    this.out.send(msg);
  }

  kick(): void { /* joiners can't kick */ }

  close(): void { this.shutdown([`${this.room}/peers/${this.id}`, `${this.room}/to/${this.id}`]); }
}

/** `open` connects a fresh database client (one per link, so closing a link disconnects it). */
export function relayTransport(open: () => Promise<RelayDb>): RelayTransport {
  return {
    async host(code: string): Promise<Link> {
      const db = await open();
      try {
        if (await db.exists(`rooms/${code}/host`)) throw new RoomError('taken', 'That room code is in use');
        await db.removeOnDisconnect(`rooms/${code}`);
        await db.set(`rooms/${code}/host`, { at: Date.now() });
      } catch (e) {
        db.close();
        throw e;
      }
      return new RelayHostLink(db, code);
    },

    async join(raw: string): Promise<Link> {
      const code = normalizeCode(raw);
      if (code === null) throw new RoomError('not-found', 'Check the code');
      const db = await open();
      const id = newId();
      try {
        if (!(await db.exists(`rooms/${code}/host`))) throw new RoomError('not-found', 'Room not found');
        await db.removeOnDisconnect(`rooms/${code}/peers/${id}`);
        await db.set(`rooms/${code}/peers/${id}`, { at: Date.now() });
      } catch (e) {
        db.close();
        throw e;
      }
      return new RelayJoinLink(db, code, id);
    },
  };
}
