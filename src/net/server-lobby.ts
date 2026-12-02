// Play Online matchmaking on the room server: open public games and how many people are in each.
// Used by the Node server (server-hub.ts) and the Cloudflare Worker's Lobby object. Times are ms.
import { TUNING } from '../config';
import { makeRoomCode } from './code';

export class Matchmaker {
  private readonly games = new Map<string, { n: number; at: number }>();

  constructor(private readonly rand: () => number) {}

  /** A public game now has `n` people (0: it closed). */
  report(code: string, n: number, nowMs: number): void {
    if (n <= 0) this.games.delete(code);
    else this.games.set(code, { n, at: nowMs });
  }

  /** The fullest fresh game with space, or a new code. A just-handed-out code counts (as 0 people)
   *  until it goes stale, so friends who press Play Online together land together. */
  find(nowMs: number): string {
    for (const [code, g] of this.games) if (nowMs - g.at > TUNING.PUBLIC_STALE_S * 1000) this.games.delete(code);
    let best: string | null = null;
    let bestN = -1;
    for (const [code, g] of this.games) {
      if (g.n < TUNING.FFA_MAX_CARS && g.n > bestN) { best = code; bestN = g.n; }
    }
    if (best === null) {
      do best = makeRoomCode(this.rand); while (this.games.has(best));
      this.games.set(best, { n: 0, at: nowMs });
    }
    return best;
  }
}
