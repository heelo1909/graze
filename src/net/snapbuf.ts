// Joiner-side interpolation buffer: renders other cars a little in the past so two snapshots
// surround the render time. How far in the past adapts to the link: the delay covers 95% of the
// recent gaps between arrivals (the Firebase backup delivers in bursts; a direct link doesn't),
// between NET_INTERP_DELAY_S and NET_INTERP_MAX_S. If a snapshot is later than that, cars coast
// along their velocity for up to NET_EXTRAPOLATE_S instead of freezing. No DOM access in src/net/.
import { TUNING } from '../config';
import { lerp, lerpAngle } from '../render/interp';
import type { NetCar, NetSnap } from './protocol';

const MAX_KEPT = 32;
/** Recent arrival gaps measured, and how many are needed before the delay adapts. */
const GAPS_KEPT = 120;
const GAPS_NEEDED = 20;
const COVER = 0.95;
const MARGIN_S = 0.01;
/** The delay rises at once but falls slowly (per second), so it doesn't flap. */
const FALL_PER_S = 0.05;

interface Entry { at: number; cars: NetCar[] }

/** A late snapshot: keep cars moving along their velocity for `dt` instead of freezing them. */
function coast(cars: NetCar[], dt: number): NetCar[] {
  return cars.map((c) => (c.alive ? { ...c, x: c.x + c.vx * dt, y: c.y + c.vy * dt } : c));
}

export class SnapBuffer {
  private entries: Entry[] = [];
  private gaps: number[] = [];
  private lastAt: number | null = null;
  /** Seconds in the past that other cars are drawn. */
  delay: number = TUNING.NET_INTERP_DELAY_S;

  get size(): number {
    return this.entries.length;
  }

  push(snap: NetSnap, at: number): void {
    if (this.lastAt !== null) this.learn(at - this.lastAt);
    this.lastAt = at;
    this.entries.push({ at, cars: snap.cars });
    if (this.entries.length > MAX_KEPT) this.entries.splice(0, this.entries.length - MAX_KEPT);
  }

  clear(): void {
    this.entries = [];
    this.lastAt = null; // the learned delay is kept: it describes the link, not the round
  }

  private learn(gap: number): void {
    this.gaps.push(gap);
    if (this.gaps.length > GAPS_KEPT) this.gaps.shift();
    if (this.gaps.length < GAPS_NEEDED) return;
    const sorted = [...this.gaps].sort((a, b) => a - b);
    const cover = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * COVER))]! + MARGIN_S;
    const want = Math.min(TUNING.NET_INTERP_MAX_S, Math.max(TUNING.NET_INTERP_DELAY_S, cover));
    if (want >= this.delay) this.delay = want;
    else this.delay = Math.max(want, this.delay - FALL_PER_S * gap);
  }

  /** Car poses at `now - delay`; null when nothing has arrived. */
  poses(now: number): NetCar[] | null {
    const e = this.entries;
    if (e.length === 0) return null;
    const t = now - this.delay;
    let i = 0;
    while (i + 1 < e.length && e[i + 1]!.at <= t) i++;
    if (i > 0) e.splice(0, i);
    const a = e[0]!;
    const b = e[1];
    if (t <= a.at) return a.cars;
    if (!b) return coast(a.cars, Math.min(t - a.at, TUNING.NET_EXTRAPOLATE_S));
    const f = (t - a.at) / (b.at - a.at);
    return a.cars.map((ca, k) => {
      const cb = b.cars[k] ?? ca;
      return {
        x: lerp(ca.x, cb.x, f), y: lerp(ca.y, cb.y, f),
        vx: lerp(ca.vx, cb.vx, f), vy: lerp(ca.vy, cb.vy, f),
        heading: lerpAngle(ca.heading, cb.heading, f),
        hold: lerp(ca.hold, cb.hold, f), boost: lerp(ca.boost, cb.boost, f),
        alive: ca.alive,
      };
    });
  }

  /** True when the newest snapshot is older than NET_STALE_S. False before the first one. */
  stale(now: number): boolean {
    const newest = this.entries[this.entries.length - 1];
    return newest !== undefined && now - newest.at > TUNING.NET_STALE_S;
  }
}
