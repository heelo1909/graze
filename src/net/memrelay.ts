// In-memory stand-in for the Firebase database, for tests of the relay transport.
// Writes apply at once; listener callbacks are queued and run on flush(), in write order.
// Values round-trip through JSON like the real database. No DOM access in src/net/.
import type { RelayDb } from './relay';

interface Listener { path: string; kind: 'added' | 'removed' | 'gone'; cb: (key: string, value: unknown) => void; seen: boolean; on: boolean }

export class MemRelay {
  private readonly store = new Map<string, unknown>();
  private readonly listeners: Listener[] = [];
  private readonly onDisc = new Map<number, string[]>();
  private queue: Array<() => void> = [];
  private clients = 0;
  private pushN = 0;

  /** A database client (each one can be dropped separately). */
  client(): RelayDb {
    const id = this.clients++;
    this.onDisc.set(id, []);
    const mine: Listener[] = [];
    const listen = (l: Listener): (() => void) => {
      this.listeners.push(l);
      mine.push(l);
      return () => { l.on = false; };
    };
    return {
      set: (p, v) => { this.write(p, v); return Promise.resolve(); },
      push: (p, v) => { this.write(`${p}/k${String(this.pushN++).padStart(8, '0')}`, v); return Promise.resolve(); },
      remove: (p) => { this.erase(p); return Promise.resolve(); },
      exists: (p) => Promise.resolve(this.has(p)),
      read: (p) => Promise.resolve(this.has(p) ? this.read(p) : null),
      onChildAdded: (p, cb) => {
        const l: Listener = { path: p, kind: 'added', cb, seen: false, on: true };
        for (const k of this.children(p)) this.queue.push(() => { if (l.on) cb(k, this.read(`${p}/${k}`)); });
        return listen(l);
      },
      onChildRemoved: (p, cb) => listen({ path: p, kind: 'removed', cb: (k) => cb(k), seen: false, on: true }),
      onGone: (p, cb) => listen({ path: p, kind: 'gone', cb: () => cb(), seen: this.has(p), on: true }),
      removeOnDisconnect: (p) => { this.onDisc.get(id)?.push(p); return Promise.resolve(); },
      close: () => {
        for (const l of mine) l.on = false;
        this.dropClient(id);
      },
    };
  }

  /** The server noticed client `id` disconnected: run its removeOnDisconnect paths. */
  dropClient(id: number): void {
    const paths = this.onDisc.get(id) ?? [];
    this.onDisc.set(id, []);
    for (const p of paths) this.erase(p);
  }

  flush(): void {
    while (this.queue.length > 0) {
      const batch = this.queue;
      this.queue = [];
      for (const job of batch) job();
    }
  }

  /** Like flush(), but also lets follow-up writes (queued behind a write in flight) happen. */
  async settle(): Promise<void> {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
      this.flush();
    }
  }

  /** Child keys currently stored under `path` (for tests). */
  keysUnder(path: string): string[] {
    const pre = `${path}/`;
    return [...this.store.keys()].filter((k) => k.startsWith(pre));
  }

  private has(p: string): boolean {
    return this.store.has(p) || this.keysUnder(p).length > 0;
  }

  private children(p: string): string[] {
    const pre = `${p}/`;
    const out = new Set<string>();
    for (const k of this.store.keys()) if (k.startsWith(pre)) out.add(k.slice(pre.length).split('/')[0]!);
    return [...out].sort();
  }

  /** A path's value: the stored leaf, or an object built from everything under it. */
  private read(p: string): unknown {
    if (this.store.has(p)) return JSON.parse(JSON.stringify(this.store.get(p))) as unknown;
    const o: Record<string, unknown> = {};
    for (const k of this.children(p)) o[k] = this.read(`${p}/${k}`);
    return o;
  }

  private write(p: string, v: unknown): void {
    const before = new Map(this.listeners.filter((l) => l.on).map((l) => [l, this.has(l.path)]));
    const isNewChild = (parent: string): boolean => !this.has(`${parent}/${p.slice(parent.length + 1).split('/')[0]}`);
    const fresh = this.listeners.filter((l) => l.on && l.kind === 'added' && p.startsWith(`${l.path}/`) && isNewChild(l.path));
    this.erase(p, true);
    this.store.set(p, JSON.parse(JSON.stringify(v)) as unknown);
    for (const l of fresh) {
      const key = p.slice(l.path.length + 1).split('/')[0]!;
      this.queue.push(() => { if (l.on) l.cb(key, this.read(`${l.path}/${key}`)); });
    }
    for (const [l, had] of before) if (l.kind === 'gone' && !had && this.has(l.path)) l.seen = true;
  }

  private erase(p: string, quiet = false): void {
    const gone = this.listeners.filter((l) => l.on && (l.kind === 'removed' || l.kind === 'gone'));
    const childrenBefore = new Map(gone.filter((l) => l.kind === 'removed').map((l) => [l, this.children(l.path)]));
    const hadBefore = new Map(gone.filter((l) => l.kind === 'gone').map((l) => [l, this.has(l.path)]));
    this.store.delete(p);
    for (const k of this.keysUnder(p)) this.store.delete(k);
    if (quiet) return;
    for (const [l, kids] of childrenBefore) {
      const now = new Set(this.children(l.path));
      for (const k of kids) if (!now.has(k)) this.queue.push(() => { if (l.on) l.cb(k, undefined); });
    }
    for (const [l, had] of hadBefore) {
      if ((had || l.seen) && !this.has(l.path)) {
        l.seen = false;
        this.queue.push(() => { if (l.on) l.cb('', undefined); });
      }
    }
  }
}
