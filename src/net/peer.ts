// PeerJS transport (WebRTC data channels, brokered by the public PeerJS cloud).
// peerjs is loaded with a dynamic import so it ships in its own chunk and the
// solo game never downloads it. Same semantics as the loopback; see transport.ts.
import type { DataConnection, Peer } from 'peerjs';
import { TUNING } from '../config';
import { makeRoomCode, normalizeCode, peerIdFor } from './code';
import { ICE_SERVERS, type IceServer } from './ice';
import { withTimeout } from './timeout';
import { RoomError } from './transport';
import type { Link, OnStatus, PeerId, Transport } from './transport';

const MAX_CODE_TRIES = 5;
const BROKER_MS = TUNING.NET_BROKER_TIMEOUT_S * 1000;
const JOIN_MS = TUNING.NET_JOIN_TIMEOUT_S * 1000;
const peerOpts = (iceServers: IceServer[]): { config: { iceServers: IceServer[] } } => ({ config: { iceServers } });
const brokerDown = (): RoomError =>
  new RoomError('network', "Couldn't reach the room server. Check the internet connection and try again.");

async function loadPeer(): Promise<typeof Peer> {
  const mod = await import('peerjs');
  return mod.Peer;
}

/** Resolves when the Peer is registered with the broker; rejects with the PeerJS error, or a
 *  network RoomError if the broker does not answer within NET_BROKER_TIMEOUT_S. */
function whenOpen(peer: Peer): Promise<void> {
  return withTimeout(new Promise<void>((resolve, reject) => {
    peer.once('open', () => resolve());
    peer.once('error', (err) => reject(err));
  }), BROKER_MS, brokerDown);
}

function errType(err: unknown): string {
  return typeof err === 'object' && err !== null && 'type' in err ? String((err as { type: unknown }).type) : '';
}

class PeerLink implements Link {
  readonly via = 'direct' as const;
  private readonly msgCbs: Array<(from: PeerId, msg: unknown) => void> = [];
  private readonly joinCbs: Array<(peer: PeerId) => void> = [];
  private readonly leaveCbs: Array<(peer: PeerId) => void> = [];
  /** Host: open joiner connections by peer id. Joiner: just the host. */
  private readonly conns = new Map<PeerId, DataConnection>();
  closed = false;
  reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly peer: Peer,
    readonly code: string,
    readonly isHost: boolean,
  ) {}

  /** @internal Wires a connection into this link (already open for a joiner). */
  attach(conn: DataConnection): void {
    const id = conn.peer;
    conn.on('data', (msg) => {
      if (this.conns.get(id) === conn) for (const cb of this.msgCbs) cb(id, msg);
    });
    conn.on('close', () => {
      if (this.conns.get(id) !== conn) return; // already removed (kick or close)
      this.conns.delete(id);
      if (!this.closed) for (const cb of this.leaveCbs) cb(id);
    });
    conn.on('error', () => conn.close());
    this.conns.set(id, conn);
  }

  /** @internal Host: a joiner's channel opened. */
  joined(conn: DataConnection): void {
    this.attach(conn);
    for (const cb of this.joinCbs) cb(conn.peer);
  }

  send(msg: unknown, to?: PeerId): void {
    if (this.closed) return;
    if (this.isHost && to !== undefined) this.conns.get(to)?.send(msg);
    else for (const c of this.conns.values()) c.send(msg);
  }
  onMessage(cb: (from: PeerId, msg: unknown) => void): void {
    this.msgCbs.push(cb);
  }
  onJoin(cb: (peer: PeerId) => void): void {
    this.joinCbs.push(cb);
  }
  onLeave(cb: (peer: PeerId) => void): void {
    this.leaveCbs.push(cb);
  }
  kick(peer: PeerId): void {
    if (!this.isHost) return;
    const conn = this.conns.get(peer);
    if (!conn) return;
    this.conns.delete(peer); // removed first, so our own 'close' handler stays silent
    conn.close({ flush: true }); // let the 'refused' message out before the channel shuts
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.conns.clear();
    this.peer.destroy();
  }
}

/** `joinTimeoutMs`: how long a join waits for the direct link (shorter when a backup exists).
 *  `iceServers`: where to get STUN/TURN servers (turn.ts adds Cloudflare's relay when set up). */
export function peerTransport(opts: { joinTimeoutMs?: number; iceServers?: () => Promise<IceServer[]> } = {}): Transport {
  const joinMs = opts.joinTimeoutMs ?? JOIN_MS;
  const ice = opts.iceServers ?? (() => Promise.resolve(ICE_SERVERS));
  return {
    async createRoom(onStatus?: OnStatus): Promise<Link> {
      onStatus?.('Reaching the room server…');
      const [PeerCtor, iceServers] = await Promise.all([loadPeer(), ice()]);
      for (let i = 0; i < MAX_CODE_TRIES; i++) {
        const code = makeRoomCode(Math.random);
        const peer = new PeerCtor(peerIdFor(code), peerOpts(iceServers));
        try {
          await whenOpen(peer);
        } catch (err) {
          peer.destroy();
          if (errType(err) === 'unavailable-id') continue;
          if (err instanceof RoomError) throw err;
          throw new RoomError('network', `Could not reach the room server (${errType(err) || 'error'})`);
        }
        const link = new PeerLink(peer, code, true);
        peer.on('connection', (conn) => conn.on('open', () => link.joined(conn)));
        peer.on('error', () => { /* a failed joiner attempt must not kill the room */ });
        // lost broker link: keep the code joinable. destroy() emits 'disconnected' before it sets
        // peer.destroyed, so also consult link.closed; delay + cap so an unreachable broker cannot loop.
        let reconnects = 0;
        peer.on('open', () => { reconnects = 0; });
        peer.on('disconnected', () => {
          if (link.closed || peer.destroyed || link.reconnectTimer !== null || reconnects >= 3) return;
          reconnects++;
          link.reconnectTimer = setTimeout(() => {
            link.reconnectTimer = null;
            if (link.closed || peer.destroyed) return;
            try { peer.reconnect(); } catch { /* next 'disconnected' (if any) retries, up to the cap */ }
          }, 1000);
        });
        return link;
      }
      throw new RoomError('taken', 'Could not find a free room code');
    },

    async joinRoom(raw: string, onStatus?: OnStatus): Promise<Link> {
      const code = normalizeCode(raw);
      if (code === null) throw new RoomError('not-found', 'Check the code');
      onStatus?.('Reaching the room server…');
      const [PeerCtor, iceServers] = await Promise.all([loadPeer(), ice()]);
      const peer = new PeerCtor(peerOpts(iceServers));
      try {
        await whenOpen(peer);
      } catch (err) {
        peer.destroy();
        if (err instanceof RoomError) throw err;
        throw new RoomError('network', `Could not reach the room server (${errType(err) || 'error'})`);
      }
      onStatus?.(`Connecting to room ${code}…`);
      const conn = await new Promise<DataConnection>((resolve, reject) => {
        const c = peer.connect(peerIdFor(code), { reliable: true });
        const blocked = (): RoomError => new RoomError('network', "Found the room but couldn't connect to it. The Wi-Fi may be blocking laptop-to-laptop links.");
        const timer = setTimeout(() => reject(blocked()), joinMs);
        const fail = (e: RoomError): void => { clearTimeout(timer); reject(e); };
        c.on('open', () => { clearTimeout(timer); resolve(c); });
        c.on('error', () => fail(blocked()));
        peer.on('error', (err) => {
          fail(errType(err) === 'peer-unavailable'
            ? new RoomError('not-found', 'Room not found')
            : new RoomError('network', `Connection failed (${errType(err) || 'error'})`));
        });
      }).catch((e: unknown) => {
        peer.destroy();
        throw e;
      });
      const link = new PeerLink(peer, code, false);
      link.attach(conn);
      return link;
    },
  };
}
