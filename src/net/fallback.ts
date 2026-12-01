// Automatic fallback (sections.md §5.1/§9): try the direct link first; if it fails, carry the
// room through the relay. Players never pick a network mode. The host opens the room on both,
// so any joiner can use either; its Link merges them. No DOM access in src/net/.
import { TUNING } from '../config';
import { makeRoomCode } from './code';
import type { RelayTransport } from './relay';
import { withTimeout } from './timeout';
import { RoomError } from './transport';
import type { Link, OnStatus, PeerId, Transport } from './transport';

const MAX_CODE_TRIES = 5;
const RELAY_MS = TUNING.NET_BROKER_TIMEOUT_S * 1000;
const relayDown = (): RoomError => new RoomError('network', "Couldn't reach the backup server either.");

/** Host side over several links: joiner ids get a per-link prefix so they never collide. */
class MergedLink implements Link {
  readonly isHost = true;
  readonly code: string;

  constructor(private readonly links: Array<{ tag: string; link: Link }>) {
    this.code = links[0]!.link.code;
  }

  private route(peer: PeerId): { link: Link; id: PeerId } | null {
    for (const { tag, link } of this.links) if (peer.startsWith(tag)) return { link, id: peer.slice(tag.length) };
    return null;
  }

  send(msg: unknown, to?: PeerId): void {
    if (to === undefined) for (const { link } of this.links) link.send(msg);
    else { const r = this.route(to); r?.link.send(msg, r.id); }
  }
  onMessage(cb: (from: PeerId, msg: unknown) => void): void {
    for (const { tag, link } of this.links) link.onMessage((f, m) => cb(tag + f, m));
  }
  onJoin(cb: (peer: PeerId) => void): void {
    for (const { tag, link } of this.links) link.onJoin((p) => cb(tag + p));
  }
  onLeave(cb: (peer: PeerId) => void): void {
    for (const { tag, link } of this.links) link.onLeave((p) => cb(tag + p));
  }
  kick(peer: PeerId): void {
    const r = this.route(peer);
    r?.link.kick(r.id);
  }
  close(): void {
    for (const { link } of this.links) link.close();
  }
}

export function withFallback(direct: Transport, relay: RelayTransport | null): Transport {
  if (!relay) return direct;
  return {
    async createRoom(onStatus?: OnStatus): Promise<Link> {
      let d: Link | null = null;
      let directErr: unknown = null;
      try { d = await direct.createRoom(onStatus); } catch (e) { directErr = e; }
      let r: Link | null = null;
      if (d) {
        // same code on the relay; a relay problem must not cost the direct room
        r = await withTimeout(relay.host(d.code), RELAY_MS, relayDown).catch(() => null);
      } else {
        onStatus?.('Opening a backup room…');
        for (let i = 0; i < MAX_CODE_TRIES && !r; i++) {
          try {
            r = await withTimeout(relay.host(makeRoomCode(Math.random)), RELAY_MS, relayDown);
          } catch (e) {
            if (!(e instanceof RoomError && e.kind === 'taken')) throw directErr ?? e;
          }
        }
      }
      if (d && r) return new MergedLink([{ tag: 'd:', link: d }, { tag: 'r:', link: r }]);
      if (d) return d;
      if (r) return r;
      throw directErr ?? new RoomError('taken', 'Could not find a free room code');
    },

    async joinRoom(code: string, onStatus?: OnStatus): Promise<Link> {
      try {
        return await direct.joinRoom(code, onStatus);
      } catch (directErr) {
        onStatus?.('Trying the backup connection…');
        try {
          return await withTimeout(relay.join(code), RELAY_MS, relayDown);
        } catch (relayErr) {
          // "not found" on the relay only means more than the direct error if both said so
          const directMissing = directErr instanceof RoomError && directErr.kind === 'not-found';
          if (relayErr instanceof RoomError && relayErr.kind === 'not-found' && !directMissing) throw directErr;
          throw relayErr;
        }
      }
    },
  };
}
