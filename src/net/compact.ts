// Smaller snapshots: a car lays its trail in 2-unit pieces, several per tick, all on one straight
// line. Joiners only draw trails, so consecutive collinear pieces of one car can travel as a single
// segment. No DOM access in src/net/.
import type { SimEvent } from '../sim/types';

/** How far (arena units) a piece's end may sit off the merged line and still count as straight. */
const STRAIGHT = 0.05;

type Trail = Extract<SimEvent, { type: 'trail' }>;

/** Merges each run of consecutive, connected, collinear trail pieces of the same car. Order kept. */
export function mergeTrails(events: SimEvent[]): SimEvent[] {
  const out: SimEvent[] = [];
  for (const e of events) {
    const prev = out[out.length - 1];
    if (e.type === 'trail' && prev?.type === 'trail' && prev.car === e.car && joins(prev, e)) {
      out[out.length - 1] = { ...prev, x1: e.x1, y1: e.y1 };
    } else {
      out.push(e);
    }
  }
  return out;
}

function joins(a: Trail, b: Trail): boolean {
  if (a.x1 !== b.x0 || a.y1 !== b.y0) return false;
  const dx = a.x1 - a.x0;
  const dy = a.y1 - a.y0;
  const len = Math.hypot(dx, dy);
  if (len === 0) return true;
  // distance of b's end from the line through a
  return Math.abs((b.x1 - a.x0) * dy - (b.y1 - a.y0) * dx) / len <= STRAIGHT;
}
