// Joiner side of an online room: mirrors the host's match from snapshots so the
// normal renderer and HUD can draw it. No DOM access in src/net/.
import { createMatch } from '../sim/match';
import { isMode } from '../sim/modes';
import type { Match } from '../sim/match';
import { createWorld } from '../sim/world';
import type { Car, SimEvent, Steer } from '../sim/types';
import type { ChatLine } from './chat';
import { isToJoiner } from './protocol';
import type { NetSnap, RoomSettings, ToHost, ToJoiner } from './protocol';
import { Predictor } from './predict';
import { SnapBuffer } from './snapbuf';
import type { Link } from './transport';

export type ClientState = 'lobby' | 'refused' | 'playing' | 'hostLeft';

export class ClientSession {
  state: ClientState = 'lobby';
  refusedReason: 'full' | 'started' | null = null;
  lobby: Extract<ToJoiner, { t: 'lobby' }> | null = null;
  you = 0;
  /** The seat that runs the lobby (null: not told, e.g. an older host). */
  ownerSeat: number | null = null;
  /** The mirror of the host's match; null outside a match. */
  match: Match | null = null;
  private readonly buf = new SnapBuffer();
  private readonly predictor = new Predictor();
  /** Snapshot events waiting until other cars are drawn at their time (at = arrival). */
  private events: Array<{ at: number; events: SimEvent[] }> = [];
  /** Own-car trail and graze events: shown at once (your car is drawn where you are now). */
  private ownEvents: SimEvent[] = [];
  private feed: string[] = [];
  private chats: ChatLine[] = [];
  private pingId = 0;
  private pingSentAt = new Map<number, number>();
  private lastPingAt = -Infinity;
  private rtts: number[] = [];
  private lastSent: Steer | null = null;
  /** Clock time of the newest snap this match (null before the first). */
  lastSnapAt: number | null = null;
  private out: Car[] = [];
  private readonly changeCbs: Array<() => void> = [];

  constructor(
    private readonly link: Link,
    name: string,
    private readonly clock: () => number = () => performance.now() / 1000,
  ) {
    link.onMessage((_from, msg) => this.handle(msg));
    link.onLeave(() => {
      if (this.state !== 'refused') this.state = 'hostLeft'; // a refusal kicks us too
      this.changed();
    });
    link.send({ t: 'hello', name } satisfies ToHost);
  }

  onChange(cb: () => void): void {
    this.changeCbs.push(cb);
  }

  /** How far in the past other cars are drawn (s); adapts to the link. */
  get smoothing(): number {
    return this.buf.delay;
  }

  /** Round trip to the host in ms (median of the last few), or null before the first answer. */
  get ping(): number | null {
    if (this.rtts.length === 0) return null;
    const s = [...this.rtts].sort((a, b) => a - b);
    return s[s.length >> 1]!;
  }

  /** Call every frame: sends a ping once a second. */
  pingTick(): void {
    const now = this.clock();
    if (now - this.lastPingAt < 1) return;
    this.lastPingAt = now;
    const id = ++this.pingId;
    this.pingSentAt.set(id, now);
    if (this.pingSentAt.size > 10) this.pingSentAt.delete(this.pingSentAt.keys().next().value as number);
    this.link.send({ t: 'ping', id } satisfies ToHost);
  }

  /** True when this player runs the lobby of a server room (Start, settings, Back to lobby). */
  get isOwner(): boolean {
    return this.ownerSeat === this.you;
  }

  /** Owner only (the server ignores anyone else). */
  sendSet(settings: RoomSettings): void {
    this.link.send({ t: 'set', ...settings } satisfies ToHost);
  }

  sendStart(): void {
    this.link.send({ t: 'start' } satisfies ToHost);
  }

  sendAgain(): void {
    this.link.send({ t: 'again' } satisfies ToHost);
  }

  sendChat(text: string): void {
    this.link.send({ t: 'chat', text } satisfies ToHost);
  }

  /** Chat lines since the last call. */
  takeChat(): ChatLine[] {
    const c = this.chats;
    this.chats = [];
    return c;
  }

  sendSteer(s: Steer): void {
    if (s === this.lastSent) return;
    this.lastSent = s;
    this.link.send({ t: 'steer', s } satisfies ToHost);
  }

  /** Events for the renderer and audio: your own car's at once, everyone else's once the render
   *  time (`now` minus the smoothing delay) reaches the snapshot they came in. Infinity: all. */
  takeEvents(now = Infinity): SimEvent[] {
    const out = this.ownEvents;
    this.ownEvents = [];
    const t = now - this.buf.delay;
    let n = 0;
    while (n < this.events.length && this.events[n]!.at <= t) out.push(...this.events[n++]!.events);
    this.events.splice(0, n);
    return out;
  }

  /** Feed lines (e.g. "Rook left") since the last call. */
  takeFeed(): string[] {
    const f = this.feed;
    this.feed = [];
    return f;
  }

  stale(now: number): boolean {
    return this.buf.stale(now);
  }

  /** One fixed step of the own-car prediction; only while the round is live. */
  stepLocal(steer: Steer): void {
    if (this.predicting()) this.predictor.step(steer);
  }

  /** Cars to draw at `now`: own car predicted during play, everything else interpolated. */
  cars(now: number): Car[] {
    const m = this.match;
    if (!m) return this.out;
    const poses = this.buf.poses(now);
    const cars = m.world.cars;
    while (this.out.length < cars.length) this.out.push({ ...cars[this.out.length]! });
    this.out.length = cars.length;
    const own = this.predicting();
    cars.forEach((c, i) => {
      const o = this.out[i]!;
      Object.assign(o, c);
      const p = own && i === this.you ? this.predictor.car : poses?.[i];
      if (!p) return;
      o.x = p.x; o.y = p.y; o.vx = p.vx; o.vy = p.vy;
      o.heading = p.heading; o.hold = p.hold; o.boost = p.boost;
    });
    return this.out;
  }

  private predicting(): boolean {
    const m = this.match;
    return m !== null && m.phase === 'play' && m.world.cars[this.you]?.alive === true;
  }

  private handle(msg: unknown): void {
    if (!isToJoiner(msg)) return;
    switch (msg.t) {
      case 'lobby':
        this.lobby = msg;
        this.you = msg.you;
        this.ownerSeat = msg.owner ?? null;
        if (this.state === 'playing') this.endMatch();
        this.state = 'lobby';
        break;
      case 'refused':
        this.state = 'refused';
        this.refusedReason = msg.reason;
        break;
      case 'start':
        this.you = msg.you;
        if (msg.owner !== undefined) this.ownerSeat = msg.owner;
        this.match = createMatch(msg.slots, msg.seed, isMode(msg.mode) ? msg.mode : 'classic');
        // public games start each round as a new match that carries the round number and scores
        if (msg.round !== undefined) this.match.round = msg.round;
        if (msg.totals) this.match.totals = msg.totals.slice();
        if (msg.cutoffTotals) this.match.cutoffTotals = msg.cutoffTotals.slice();
        this.buf.clear();
        this.events = [];
        this.ownEvents = [];
        this.lastSent = null;
        this.lastSnapAt = null;
        this.predictor.reset(this.match.world.cars[this.you] ?? this.predictor.car);
        this.state = 'playing';
        break;
      case 'snap':
        this.applySnap(msg.snap);
        break;
      case 'pong': {
        const sent = this.pingSentAt.get(msg.id);
        if (sent === undefined) return;
        this.pingSentAt.delete(msg.id);
        this.rtts.push((this.clock() - sent) * 1000);
        if (this.rtts.length > 5) this.rtts.shift();
        return; // no screen change
      }
      case 'chat':
        this.chats.push({ name: String(msg.name), color: String(msg.color), text: String(msg.text) });
        break;
      case 'left': {
        if (msg.owner !== undefined) this.ownerSeat = msg.owner;
        const m = this.match;
        const slot = m?.slots[msg.seat];
        if (!m || !slot) return;
        slot.isBot = true;
        const car = m.world.cars[msg.seat];
        if (car) car.isBot = true;
        this.feed.push(`${slot.name} left`);
        break;
      }
    }
    this.changed();
  }

  private endMatch(): void {
    this.match = null;
    this.lastSnapAt = null;
    this.buf.clear();
    this.events = [];
    this.ownEvents = [];
  }

  private applySnap(s: NetSnap): void {
    const m = this.match;
    if (!m) return;
    if (s.round !== m.round) {
      m.world = createWorld(m.slots, m.seed + s.round, m.mode);
      this.events = []; // queued old-round events would paint ghost trails on the new world
      this.ownEvents = [];
      this.buf.clear();
      this.predictor.reset(m.world.cars[this.you] ?? this.predictor.car);
    }
    m.phase = s.phase;
    m.phaseTime = s.phaseTime;
    m.round = s.round;
    m.totals = s.totals;
    m.lastRound = s.lastRound;
    m.cutoffTotals = s.cutoffTotals;
    m.world.time = s.time;
    m.world.bounds = s.bounds;
    s.cars.forEach((n, i) => {
      const c = m.world.cars[i];
      if (!c) return;
      c.x = n.x; c.y = n.y; c.vx = n.vx; c.vy = n.vy;
      c.heading = n.heading; c.hold = n.hold; c.boost = n.boost; c.alive = n.alive;
    });
    this.lastSnapAt = this.clock();
    this.buf.push(s, this.lastSnapAt);
    const mine = s.cars[this.you];
    if (mine?.alive) this.predictor.correct(mine);
    const own: SimEvent[] = [];
    const rest: SimEvent[] = [];
    for (const e of s.events) ((e.type === 'trail' || e.type === 'graze') && e.car === this.you ? own : rest).push(e);
    this.ownEvents.push(...own);
    if (rest.length > 0) this.events.push({ at: this.lastSnapAt, events: rest });
  }

  private changed(): void {
    for (const cb of this.changeCbs) cb();
  }
}
