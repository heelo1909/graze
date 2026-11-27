// Where rivals can be during an Impossible bot's plan. A rival might hold left, nothing or right;
// its trail follows it, so anywhere it can pass is dangerous from then on. Pure and headless.
import { DT } from '../config';
import { stepCar } from '../sim/car';
import type { Car, Steer } from '../sim/types';

const STEERS: readonly Steer[] = [-1, 0, 1];
/** How close to a rival's path counts as running into it (arena units). */
const RIVAL_CLEAR = 18;
/** A rival's path this many ticks ahead is as good as a trail already: it can't turn away in time. */
const CERTAIN_TICKS = 12;

export const NO_RIVAL = 0;
export const RISK_RIVAL = 1;
export const CERTAIN_RIVAL = 2;

/** Where rival `r` goes over `ticks` ticks for each constant steer: [steer][tick] x,y pairs. */
export function rivalArcs(r: Car, ticks: number): Float32Array {
  const out = new Float32Array(STEERS.length * ticks * 2);
  STEERS.forEach((s, si) => {
    const sc = { ...r };
    for (let k = 0; k < ticks; k++) {
      stepCar(sc, s, DT);
      out[(si * ticks + k) * 2] = sc.x;
      out[(si * ticks + k) * 2 + 1] = sc.y;
    }
  });
  return out;
}

/** Whether (x,y) at plan tick `tick` (time `t`) is within RIVAL_CLEAR of anywhere the rival can have
 *  been by then: CERTAIN_RIVAL for its body or where it will be within CERTAIN_TICKS, RISK_RIVAL for
 *  later points on its possible arcs, else NO_RIVAL. `ticks` is the arcs' length. */
export function rivalPath(r: Car, arc: Float32Array, ticks: number, x: number, y: number, tick: number, t: number): number {
  const reach = Math.hypot(r.vx, r.vy) * t + RIVAL_CLEAR;
  const dx0 = x - r.x;
  const dy0 = y - r.y;
  const d2 = dx0 * dx0 + dy0 * dy0;
  if (d2 > reach * reach) return NO_RIVAL;
  const c2 = RIVAL_CLEAR * RIVAL_CLEAR;
  if (d2 < c2) return CERTAIN_RIVAL;
  const upto = Math.min(tick, ticks);
  let found = NO_RIVAL;
  for (let si = 0; si < STEERS.length; si++) {
    const base = si * ticks * 2;
    for (let k = 0; k < upto; k++) {
      const dx = x - arc[base + k * 2]!;
      const dy = y - arc[base + k * 2 + 1]!;
      if (dx * dx + dy * dy < c2) {
        if (k < CERTAIN_TICKS) return CERTAIN_RIVAL;
        found = RISK_RIVAL;
        break;
      }
    }
  }
  return found;
}
