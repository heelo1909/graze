// Public room list for matchmaking ("Play Online"): lobbies/<CODE> = {n: people, at: ms}.
// The host refreshes its entry and the server removes it when the host disconnects; anything not
// refreshed for PUBLIC_STALE_S is ignored. No DOM access in src/net/.
import { TUNING } from '../config';
import type { RelayDb } from './relay';

const REFRESH_MS = (TUNING.PUBLIC_STALE_S * 1000) / 3;

/** Matchmaking for the game: find an open public room, or list your own. */
export interface PublicRooms {
  find(): Promise<string | null>;
  list(code: string): Promise<PublicListing>;
}

export interface PublicListing {
  /** How many people are in the game now. */
  update(people: number): void;
  close(): void;
}

/** Lists room `code` publicly on `db` (which the listing owns and closes). */
export async function listPublicRoom(db: RelayDb, code: string): Promise<PublicListing> {
  const path = `lobbies/${code}`;
  await db.removeOnDisconnect(path);
  let people = 1;
  let closed = false;
  const write = (): void => { if (!closed) void db.set(path, { n: people, at: Date.now() }).catch(() => undefined); };
  write();
  const timer = setInterval(write, REFRESH_MS);
  return {
    update(n: number): void {
      if (n === people) return;
      people = n;
      write();
    },
    close(): void {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      void db.remove(path).catch(() => undefined).then(() => db.close());
    },
  };
}

/** The fullest fresh public room with space, or null. Closes `db`. */
export async function findPublicRoom(db: RelayDb): Promise<string | null> {
  try {
    const all = (await db.read('lobbies')) as Record<string, { n?: unknown; at?: unknown }> | null;
    const now = Date.now();
    let best: string | null = null;
    let bestN = -1;
    for (const [code, v] of Object.entries(all ?? {})) {
      const n = typeof v?.n === 'number' ? v.n : 0;
      const at = typeof v?.at === 'number' ? v.at : 0;
      if (n >= TUNING.FFA_MAX_CARS || now - at > TUNING.PUBLIC_STALE_S * 1000) continue;
      if (n > bestN) { best = code; bestN = n; }
    }
    return best;
  } finally {
    db.close();
  }
}
