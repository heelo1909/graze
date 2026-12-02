// One room on the room server: runs HostSession (private room) or FfaHost (public game) headless
// at the fixed 60 Hz step, whatever the server's timer does. No DOM access in src/net/, and no
// server-platform types, so tests run it over LoopbackHub.
import { stepsFor } from '../loop';
import type { Difficulty } from '../bots/bot';
import { FfaHost } from './ffa-host';
import { HostSession } from './host';
import type { Link } from './transport';

export type RoomKind = 'private' | 'public';

/** Bot levels on the room server. Impossible bots cost ~1.9 ms a step, more than a free server's
 *  whole budget (Render free: 0.1 CPU), so they stay in solo, couch and player-hosted rooms. */
export const SERVER_LEVELS: Difficulty[] = ['easy', 'medium'];

export class ServerRoom {
  readonly host: HostSession | FfaHost;
  private acc = 0;
  private last: number | null = null;

  constructor(link: Link, readonly kind: RoomKind, seed: () => number) {
    if (kind === 'private') {
      this.host = new HostSession(link, null, { seed, levels: SERVER_LEVELS });
    } else {
      const f = new FfaHost(link, null);
      f.seed = seed();
      this.host = f;
    }
  }

  /** Call often (the server's timer); `nowS` is a clock in seconds. Runs as many fixed steps as are due. */
  tick(nowS: number): void {
    if (this.last === null) {
      this.last = nowS;
      return;
    }
    const r = stepsFor(this.acc, nowS - this.last);
    this.last = nowS;
    this.acc = r.rest;
    for (let i = 0; i < r.steps; i++) this.host.step(0);
  }

  /** People in the room (driving or waiting). */
  get people(): number {
    return this.host.people;
  }

  get empty(): boolean {
    return this.people === 0;
  }
}
