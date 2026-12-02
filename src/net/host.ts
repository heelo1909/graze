// Host side of an online room: the lobby and the match loop. Runs in the host player's tab, or
// headless on the room server (hostName null: no seat for the server; the first person in seat
// order is the owner and sends the lobby commands). No DOM access in src/net/.
import { botSteer, newBotMemory } from '../bots/bot';
import type { BotMemory, Difficulty } from '../bots/bot';
import { TUNING } from '../config';
import { createMatch, stepMatch } from '../sim/match';
import { applyMode } from '../sim/modes';
import type { Match } from '../sim/match';
import type { Mode, SimEvent, Slot, Steer } from '../sim/types';
import { ChatHub, type ChatLine } from './chat';
import { mergeTrails } from './compact';
import { BOT_NAMES, SEAT_COLORS, isToHost } from './protocol';
import type { LobbySeat, NetSnap, ToHost, ToJoiner } from './protocol';
import type { Link, PeerId } from './transport';

const NAME_MAX = 12;

export function cleanName(raw: string, seatNumber: number): string {
  const n = raw.trim().slice(0, NAME_MAX).trim();
  return n === '' ? `Player ${seatNumber}` : n;
}

/** The snapshot of `m` the host sends joiners (events merged; see compact.ts). */
export function buildSnap(m: Match, tick: number, pending: SimEvent[]): NetSnap {
  return {
    tick,
    phase: m.phase,
    phaseTime: m.phaseTime,
    round: m.round,
    totals: m.totals,
    lastRound: m.lastRound,
    cutoffTotals: m.cutoffTotals,
    time: m.world.time,
    bounds: m.world.bounds,
    cars: m.world.cars.map((c) => ({
      x: c.x, y: c.y, vx: c.vx, vy: c.vy, heading: c.heading,
      hold: c.hold, boost: c.boost, alive: c.alive,
    })),
    events: mergeTrails(pending),
  };
}

export class HostSession {
  /** Seat 0 is the host (player-hosted) or the first joiner (headless). */
  seats: LobbySeat[];
  bots = true;
  difficulty: Difficulty = 'medium';
  mode: Mode = 'classic';
  /** Set once the match begins; later hellos are refused. */
  started = false;
  /** peers[i] is the peer in seat i; the host's own seat 0 (player-hosted) has no peer. */
  protected peers: Array<PeerId | null>;
  /** Runs on the room server: no seat of its own. */
  readonly headless: boolean;
  private readonly seed: () => number;
  /** Bot levels the owner may pick (null: all). The room server passes Easy and Medium. */
  readonly levels: Difficulty[] | null;
  match: Match | null = null;
  private readonly steers = new Map<PeerId, Steer>();
  private mem: BotMemory[] = [];
  private tickCount = 0;
  private pending: SimEvent[] = [];
  private readonly changeCbs: Array<() => void> = [];
  private readonly chatHub: ChatHub;

  constructor(
    protected readonly link: Link,
    hostName: string | null,
    opts: { seed?: () => number; levels?: Difficulty[] } = {},
  ) {
    this.headless = hostName === null;
    this.seats = hostName === null ? [] : [{ name: cleanName(hostName, 1), color: SEAT_COLORS[0] }];
    this.peers = hostName === null ? [] : [null];
    this.seed = opts.seed ?? (() => Date.now() % 100000);
    this.levels = opts.levels ?? null;
    this.chatHub = new ChatHub(link);
    link.onMessage((from, msg) => this.handleMessage(from, msg));
    link.onLeave((peer) => this.handleLeave(peer));
  }

  onChange(cb: () => void): void {
    this.changeCbs.push(cb);
  }

  onChat(cb: (c: ChatLine) => void): void {
    this.chatHub.onChat(cb);
  }

  /** The host typed a chat message. */
  chat(text: string): void {
    const s = this.seats[0]!;
    this.chatHub.post('host', s.name, s.color, text);
  }

  setBots(on: boolean): void {
    if (this.started) return;
    this.bots = on;
    this.lobbyChanged();
  }

  setDifficulty(d: Difficulty): void {
    if (this.started) return;
    this.difficulty = d;
    this.lobbyChanged();
  }

  setMode(m: Mode): void {
    if (this.started) return;
    this.mode = m;
    this.lobbyChanged();
  }

  /** People in the room (the host player included). */
  get people(): number {
    return this.peers.filter((p) => p != null).length + (this.headless ? 0 : 1);
  }

  /** The seat that runs the lobby: the host's, or (headless) the first seat with a person. */
  get ownerSeat(): number {
    return this.headless ? this.peers.findIndex((p) => p != null) : 0;
  }

  /** Server rooms tell everyone who the owner is; player-hosted rooms leave the messages as they were. */
  private ownerField(): { owner?: number } {
    return this.headless ? { owner: this.ownerSeat } : {};
  }

  canStart(): boolean {
    const cars = this.bots ? TUNING.NET_MAX_CARS : this.seats.length;
    return cars >= 2;
  }

  protected handleMessage(from: PeerId, msg: unknown): void {
    if (!isToHost(msg)) return;
    if (msg.t === 'hello') this.handleHello(from, msg.name);
    else if (msg.t === 'ping') this.link.send({ t: 'pong', id: msg.id } satisfies ToJoiner, from);
    else if (msg.t === 'chat') {
      const seat = this.seats[this.peers.indexOf(from)];
      if (seat) this.chatHub.post(from, seat.name, seat.color, msg.text);
    } else if (msg.t === 'steer') {
      if (this.match && this.peers.includes(from)) this.steers.set(from, msg.s);
    } else if (this.headless && this.peers[this.ownerSeat] === from) this.ownerCommand(msg);
  }

  private ownerCommand(msg: Extract<ToHost, { t: 'set' | 'start' | 'again' }>): void {
    if (msg.t === 'start') {
      if (this.canStart() && !this.started) this.start(this.seed());
    } else if (msg.t === 'again') this.toLobby();
    else if (!this.started) {
      if (msg.bots !== undefined) this.bots = msg.bots;
      if (msg.difficulty !== undefined && (this.levels?.includes(msg.difficulty) ?? true)) this.difficulty = msg.difficulty;
      if (msg.mode !== undefined) this.mode = msg.mode;
      this.lobbyChanged();
    }
  }

  /** Builds the slots (seats as humans, then bots up to the car cap), tells every joiner, returns the match. */
  start(seed: number): Match {
    const slots: Slot[] = this.seats.map((s) => ({ name: s.name, color: s.color, isBot: false }));
    if (this.bots) {
      for (let i = slots.length; i < TUNING.NET_MAX_CARS; i++) {
        slots.push({
          name: BOT_NAMES[i - this.seats.length] ?? `Bot ${i}`,
          color: SEAT_COLORS[i] ?? SEAT_COLORS[0],
          isBot: true,
        });
      }
    }
    const modeSlots = applyMode(slots, this.mode);
    this.started = true;
    this.steers.clear();
    this.mem = slots.map(() => newBotMemory());
    this.tickCount = 0;
    this.pending = [];
    const match = createMatch(modeSlots, seed, this.mode);
    this.match = match;
    for (let i = 0; i < this.peers.length; i++) {
      const peer = this.peers[i];
      if (peer == null) continue;
      this.link.send({ t: 'start', slots: modeSlots, seed, you: i, mode: this.mode, ...this.ownerField() } satisfies ToJoiner, peer);
    }
    return match;
  }

  /** One fixed step. Returns this tick's events for the host's own renderer. */
  step(localSteer: Steer): SimEvent[] {
    const m = this.match;
    if (!m || m.phase === 'matchEnd') return [];
    const steers: Steer[] = m.world.cars.map((car, i) => {
      if (m.phase !== 'play') return 0;
      if (car.isBot) return car.alive ? botSteer(m.world, i, this.mem[i]!, this.difficulty) : 0;
      if (i === 0 && !this.headless) return localSteer;
      const peer = this.peers[i];
      return (peer == null ? undefined : this.steers.get(peer)) ?? 0;
    });
    const events = stepMatch(m, steers);
    const ended = (): boolean => m.phase === 'matchEnd'; // stepMatch may have moved it on
    this.pending.push(...events);
    this.tickCount++;
    if (this.tickCount % TUNING.NET_SNAP_EVERY_TICKS === 0 || ended()) this.sendSnap(m);
    return events;
  }

  private sendSnap(m: Match): void {
    const snap = buildSnap(m, this.tickCount, this.pending);
    this.pending = [];
    this.link.send({ t: 'snap', snap } satisfies ToJoiner);
  }

  /** Back to the lobby after a match; leavers' seats are dropped. Only valid in matchEnd. */
  toLobby(): void {
    if (!this.match || this.match.phase !== 'matchEnd') return;
    const keep = this.peers.map((p, i) => (i === 0 && !this.headless) || p != null);
    this.seats = this.seats.filter((_, i) => keep[i]);
    this.peers = this.peers.filter((_, i) => keep[i]);
    this.seats.forEach((s, k) => (s.color = SEAT_COLORS[k] ?? SEAT_COLORS[0]));
    this.match = null;
    this.started = false;
    this.steers.clear();
    this.pending = [];
    this.lobbyChanged();
  }

  private handleHello(from: PeerId, rawName: string): void {
    if (this.peers.includes(from)) return;
    if (this.started) return this.refuse(from, 'started');
    if (this.seats.length >= TUNING.NET_MAX_CARS) return this.refuse(from, 'full');
    const seat = this.seats.length;
    this.seats.push({ name: cleanName(rawName, seat + 1), color: SEAT_COLORS[seat] ?? SEAT_COLORS[0] });
    this.peers.push(from);
    this.lobbyChanged();
  }

  private refuse(peer: PeerId, reason: 'full' | 'started'): void {
    this.link.send({ t: 'refused', reason } satisfies ToJoiner, peer);
    this.link.kick(peer);
  }

  protected handleLeave(peer: PeerId): void {
    const i = this.peers.indexOf(peer);
    if (i < 0) return;
    if (this.started) return this.leaveMatch(i, peer);
    this.seats.splice(i, 1);
    this.peers.splice(i, 1);
    this.seats.forEach((s, k) => (s.color = SEAT_COLORS[k] ?? SEAT_COLORS[0]));
    this.lobbyChanged();
  }

  /** A joiner left mid-match: its seat keeps playing as a bot. */
  private leaveMatch(seat: number, peer: PeerId): void {
    this.peers[seat] = null;
    this.steers.delete(peer);
    const m = this.match;
    const slot = m?.slots[seat];
    if (m && slot) {
      slot.isBot = true;
      const car = m.world.cars[seat];
      if (car) car.isBot = true;
      this.mem[seat] = newBotMemory();
    }
    this.link.send({ t: 'left', seat, ...this.ownerField() } satisfies ToJoiner);
  }

  protected lobbyChanged(): void {
    for (let i = 0; i < this.peers.length; i++) {
      const peer = this.peers[i];
      if (peer == null) continue;
      const m: ToJoiner = {
        t: 'lobby',
        seats: this.seats,
        bots: this.bots,
        difficulty: this.difficulty,
        you: i,
        mode: this.mode,
        ...this.ownerField(),
        ...(this.levels ? { levels: this.levels } : {}),
      };
      this.link.send(m, peer);
    }
    for (const cb of this.changeCbs) cb();
  }
}
