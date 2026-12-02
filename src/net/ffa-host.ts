// Host of a public FFA game (user request 2026-11-30): starts at once, never ends, and people can
// join any time. A joiner waits (with chat) until the current round ends, then gets a car; humans
// replace bots, up to FFA_MAX_CARS. Each round starts as a fresh match that carries the round
// number and everyone's points (kept per person, not per seat). Someone who leaves drives on as a
// bot until the round ends, then their seat goes. Headless (hostName null, on the room server):
// no seat for the server, and when nobody is driving, a newcomer starts a fresh round at once.
// No DOM access in src/net/.
import { botSteer, newBotMemory } from '../bots/bot';
import type { BotMemory, Difficulty } from '../bots/bot';
import { TUNING } from '../config';
import { createMatch, stepMatch } from '../sim/match';
import type { Match } from '../sim/match';
import type { SimEvent, Slot, Steer } from '../sim/types';
import { ChatHub, type ChatLine } from './chat';
import { buildSnap, cleanName } from './host';
import { BOT_NAMES, SEAT_COLORS, isToHost } from './protocol';
import type { LobbySeat, ToJoiner } from './protocol';
import type { Link, PeerId } from './transport';

/** Bots top a game up to this many cars. */
const MIN_CARS = TUNING.NET_MAX_CARS;

interface Player { peer: PeerId | null; name: string; total: number; cutoffs: number; gone: boolean }

export class FfaHost {
  readonly mode = 'ffa' as const;
  readonly started = true;
  match: Match | null = null;
  /** Players with a car this round, in seat order (seat 0 is the host). */
  private playing: Player[] = [];
  /** Joined during a round; they get a car at the next one. */
  private waiting: Player[] = [];
  private readonly steers = new Map<PeerId, Steer>();
  private mem: BotMemory[] = [];
  private tickCount = 0;
  private pending: SimEvent[] = [];
  /** Seeds every round (set by begin, or by the room server before anyone joins). */
  seed = 0;
  readonly headless: boolean;
  private readonly changeCbs: Array<() => void> = [];
  private readonly chatHub: ChatHub;

  constructor(
    private readonly link: Link,
    hostName: string | null,
    readonly difficulty: Difficulty = 'medium',
    clock?: () => number,
  ) {
    this.headless = hostName === null;
    this.playing = hostName === null ? [] : [{ peer: null, name: cleanName(hostName, 1), total: 0, cutoffs: 0, gone: false }];
    this.chatHub = new ChatHub(link, clock);
    link.onMessage((from, msg) => this.handleMessage(from, msg));
    link.onLeave((peer) => this.handleLeave(peer));
  }

  /** Everyone in the game or waiting for the next round (for the waiting screen and the listing). */
  get seats(): LobbySeat[] {
    return [...this.playing, ...this.waiting].filter((p) => !p.gone)
      .map((p, i) => ({ name: p.name, color: SEAT_COLORS[i] ?? SEAT_COLORS[0] }));
  }

  /** People in the game (to show the public listing how full it is). */
  get people(): number {
    return this.seats.length;
  }

  onChange(cb: () => void): void { this.changeCbs.push(cb); }
  onChat(cb: (c: ChatLine) => void): void { this.chatHub.onChat(cb); }

  chat(text: string): void {
    this.chatHub.post('host', this.playing[0]!.name, SEAT_COLORS[0], text);
  }

  /** Starts round 1 straight away. */
  begin(seed: number): Match {
    this.seed = seed;
    return this.startRound(1);
  }

  step(localSteer: Steer): SimEvent[] {
    const m = this.match;
    if (!m) return [];
    const round = m.round;
    const steers: Steer[] = m.world.cars.map((car, i) => {
      if (m.phase !== 'play') return 0;
      if (car.isBot) return car.alive ? botSteer(m.world, i, this.mem[i]!, this.difficulty) : 0;
      const p = this.playing[i];
      if (!p || p.peer === null) return i === 0 && !this.headless ? localSteer : 0;
      return this.steers.get(p.peer) ?? 0;
    });
    const events = stepMatch(m, steers);
    this.pending.push(...events);
    this.tickCount++;
    if (m.round !== round) {
      // the round-end pause is over: next round, with whoever is here now
      this.keepScores(m);
      this.startRound(m.round);
      return events;
    }
    if (this.tickCount % TUNING.NET_SNAP_EVERY_TICKS === 0) this.sendSnap(m);
    return events;
  }

  private keepScores(m: Match): void {
    this.playing.forEach((p, i) => {
      p.total = m.totals[i] ?? p.total;
      p.cutoffs = m.cutoffTotals[i] ?? p.cutoffs;
    });
  }

  private startRound(round: number): Match {
    this.playing = [...this.playing.filter((p) => !p.gone), ...this.waiting].slice(0, TUNING.FFA_MAX_CARS);
    this.waiting = [];
    const slots: Slot[] = this.playing.map((p, i) => ({ name: p.name, color: SEAT_COLORS[i] ?? SEAT_COLORS[0], isBot: false }));
    for (let i = slots.length, b = 0; i < MIN_CARS; i++, b++) {
      slots.push({ name: BOT_NAMES[b] ?? `Bot ${b + 1}`, color: SEAT_COLORS[i] ?? SEAT_COLORS[0], isBot: true });
    }
    const m = createMatch(slots, this.seed + round * 7919, 'ffa');
    m.round = round;
    m.totals = slots.map((_, i) => this.playing[i]?.total ?? 0);
    m.cutoffTotals = slots.map((_, i) => this.playing[i]?.cutoffs ?? 0);
    this.match = m;
    this.mem = slots.map(() => newBotMemory());
    this.steers.clear();
    this.pending = [];
    this.playing.forEach((p, i) => {
      if (p.peer === null) return;
      this.link.send({
        t: 'start', slots, seed: this.seed + round * 7919, you: i, mode: 'ffa',
        round, totals: m.totals, cutoffTotals: m.cutoffTotals,
      } satisfies ToJoiner, p.peer);
    });
    this.changed();
    return m;
  }

  private sendSnap(m: Match): void {
    const snap = buildSnap(m, this.tickCount, this.pending);
    this.pending = [];
    for (const p of this.playing) if (p.peer !== null && !p.gone) this.link.send({ t: 'snap', snap } satisfies ToJoiner, p.peer);
  }

  private handleMessage(from: PeerId, msg: unknown): void {
    if (!isToHost(msg)) return;
    if (msg.t === 'hello') return this.handleHello(from, msg.name);
    if (msg.t === 'ping') return this.link.send({ t: 'pong', id: msg.id } satisfies ToJoiner, from);
    const all = [...this.playing, ...this.waiting];
    const who = all.find((p) => p.peer === from && !p.gone);
    if (!who) return;
    if (msg.t === 'chat') {
      const seat = this.seats.findIndex((s) => s.name === who.name);
      this.chatHub.post(from, who.name, SEAT_COLORS[Math.max(0, seat)] ?? SEAT_COLORS[0], msg.text);
    } else if (msg.t === 'steer' && this.playing.includes(who)) { // owner commands don't apply here
      this.steers.set(from, msg.s);
    }
  }

  private handleHello(from: PeerId, rawName: string): void {
    if ([...this.playing, ...this.waiting].some((p) => p.peer === from)) return;
    if (this.people >= TUNING.FFA_MAX_CARS) {
      this.link.send({ t: 'refused', reason: 'full' } satisfies ToJoiner, from);
      this.link.kick(from);
      return;
    }
    this.waiting.push({ peer: from, name: cleanName(rawName, this.people + 1), total: 0, cutoffs: 0, gone: false });
    if (this.startIfIdle()) return;
    this.tellWaiting();
    this.changed();
  }

  /** Headless: nobody is driving but someone is waiting, so start a fresh round now. */
  private startIfIdle(): boolean {
    if (!this.headless || this.waiting.length === 0 || this.playing.some((p) => !p.gone)) return false;
    this.startRound((this.match?.round ?? 0) + 1);
    return true;
  }

  /** The waiting screen: who's here, and that they're in from the next round. */
  private tellWaiting(): void {
    const seats = this.seats;
    this.waiting.forEach((p) => {
      if (p.peer === null) return;
      const you = seats.findIndex((s) => s.name === p.name);
      this.link.send({
        t: 'lobby', seats, bots: true, difficulty: this.difficulty, you, mode: 'ffa', waiting: true,
      } satisfies ToJoiner, p.peer);
    });
  }

  private handleLeave(peer: PeerId): void {
    const w = this.waiting.findIndex((p) => p.peer === peer);
    if (w >= 0) {
      this.waiting.splice(w, 1);
      this.tellWaiting();
      this.changed();
      return;
    }
    const seat = this.playing.findIndex((p) => p.peer === peer);
    const p = this.playing[seat];
    if (!p) return;
    p.gone = true; // their seat goes at the next round; a bot drives it until then
    this.steers.delete(peer);
    const m = this.match;
    const slot = m?.slots[seat];
    if (m && slot) {
      slot.isBot = true;
      const car = m.world.cars[seat];
      if (car) car.isBot = true;
      this.mem[seat] = newBotMemory();
    }
    this.link.send({ t: 'left', seat } satisfies ToJoiner);
    if (this.startIfIdle()) return;
    this.changed();
  }

  private changed(): void {
    for (const cb of this.changeCbs) cb();
  }
}
