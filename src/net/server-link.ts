// The room server's side of the Link interface: one host, many WebSocket-like sockets.
// Joiners are untrusted: frames that are too big or not JSON are dropped here, and the host's
// own message guards (protocol.ts) check the rest. No DOM access in src/net/, and no
// server-platform types, so tests drive it with fake sockets.
import { TUNING } from '../config';
import type { Link, PeerId } from './transport';

export interface ServerSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export class ServerLink implements Link {
  readonly isHost = true;
  readonly via = 'server' as const;
  private readonly socks = new Map<PeerId, ServerSocket>();
  private nextId = 1;
  private readonly msgCbs: Array<(from: PeerId, msg: unknown) => void> = [];
  private readonly joinCbs: Array<(peer: PeerId) => void> = [];
  private readonly leaveCbs: Array<(peer: PeerId) => void> = [];

  constructor(readonly code: string) {}

  /** Sockets still open. */
  get size(): number {
    return this.socks.size;
  }

  /** A socket connected; returns its peer id. */
  add(sock: ServerSocket): PeerId {
    const id = `p${this.nextId++}`;
    this.socks.set(id, sock);
    for (const cb of this.joinCbs) cb(id);
    return id;
  }

  /** A frame arrived from `peer`. */
  receive(peer: PeerId, data: string): void {
    if (!this.socks.has(peer) || data.length > TUNING.NET_SERVER_MAX_FRAME) return;
    let msg: unknown;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    for (const cb of this.msgCbs) cb(peer, msg);
  }

  /** `peer`'s socket closed or failed. Safe to call more than once. */
  drop(peer: PeerId): void {
    if (!this.socks.delete(peer)) return;
    for (const cb of this.leaveCbs) cb(peer);
  }

  send(msg: unknown, to?: PeerId): void {
    const data = JSON.stringify(msg);
    if (to !== undefined) {
      this.trySend(to, data);
      return;
    }
    for (const id of [...this.socks.keys()]) this.trySend(id, data);
  }

  private trySend(peer: PeerId, data: string): void {
    const sock = this.socks.get(peer);
    if (!sock) return;
    try {
      sock.send(data);
    } catch {
      this.drop(peer); // the socket is already gone
    }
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

  /** Drops one joiner without telling the host (the Link contract for a kick). */
  kick(peer: PeerId): void {
    const sock = this.socks.get(peer);
    if (!sock) return;
    this.socks.delete(peer);
    try {
      sock.close(1000, 'kicked');
    } catch { /* already closed */ }
  }

  close(): void {
    for (const id of [...this.socks.keys()]) this.kick(id);
  }
}
