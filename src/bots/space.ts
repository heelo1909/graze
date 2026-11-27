// Free-space map for the Impossible bots: a coarse copy of the trail grid plus flood fills over it.
// Map-only knowledge, like every bot. Pure and headless.
import { TUNING } from '../config';
import type { Bounds, World } from '../sim/types';

/** Fine grid cells per coarse block (TUNING.CELL 2 → 16-unit blocks). */
const COARSE = 8;
/** Blocks next to a trail or wall are too tight to drive through, except this close (in blocks) to the start. */
const TIGHT_NEAR_START = 3;
const FREE = 0;
const WALL = 1;
const TIGHT = 2;
const MAX_CELLS = Math.ceil(TUNING.ARENA_W / TUNING.CELL / COARSE) * Math.ceil(TUNING.ARENA_H / TUNING.CELL / COARSE);

export interface SpaceMap { tick: number; cols: number; rows: number; size: number; taken: Uint8Array }
const cache = new WeakMap<World, SpaceMap>();

/** The coarse trail map for this tick, shared by every bot in the world. */
export function spaceOf(w: World): SpaceMap {
  let c = cache.get(w);
  if (!c) {
    c = { tick: -1, cols: 0, rows: 0, size: 0, taken: new Uint8Array(MAX_CELLS) };
    cache.set(w, c);
  }
  if (c.tick !== w.tick) {
    const d = w.grid.coarse(COARSE, c.taken);
    c.cols = d.cols; c.rows = d.rows; c.size = d.size; c.tick = w.tick;
  }
  return c;
}

export function cellOf(c: SpaceMap, x: number, y: number): number {
  const col = Math.floor(x / c.size);
  const row = Math.floor(y / c.size);
  if (col < 0 || row < 0 || col >= c.cols || row >= c.rows) return -1;
  return row * c.cols + col;
}

// Scratch buffers (the sim is single-threaded; nothing here survives a decision).
const blocked = new Uint8Array(MAX_CELLS);
const path = new Int32Array(MAX_CELLS);
const seen = new Int32Array(MAX_CELLS);
const myDist = new Int32Array(MAX_CELLS);
const rivalDist = new Int32Array(MAX_CELLS);
const rivalSeen = new Int32Array(MAX_CELLS);
const queue = new Int32Array(MAX_CELLS);
let gen = 0;
let pathGen = 0;
let rivalGen = 0;

/** Breadth-first distances from `starts` over free blocks (not across the marked plan path when
 *  `avoidPath`). Reached blocks get seen[i] === the returned generation and sit in queue[0..count). */
function flood(c: SpaceMap, starts: number[], dist: Int32Array, avoidPath: boolean): { gen: number; count: number } {
  const g = ++gen;
  const total = c.cols * c.rows;
  let head = 0;
  let tail = 0;
  const visit = (n: number, d: number): void => {
    if (seen[n] === g || blocked[n] === WALL || (avoidPath && path[n] === pathGen)) return;
    if (blocked[n] === TIGHT && d > TIGHT_NEAR_START) return;
    seen[n] = g;
    dist[n] = d;
    queue[tail++] = n;
  };
  for (const s of starts) {
    if (s < 0 || seen[s] === g) continue;
    seen[s] = g; // a start block counts even if a trail touches it (the car is in it)
    dist[s] = 0;
    queue[tail++] = s;
  }
  while (head < tail) {
    const i = queue[head++]!;
    const col = i % c.cols;
    const d = dist[i]! + 1;
    if (col > 0) visit(i - 1, d);
    if (col < c.cols - 1) visit(i + 1, d);
    if (i >= c.cols) visit(i - c.cols, d);
    if (i + c.cols < total) visit(i + c.cols, d);
  }
  return { gen: g, count: tail };
}

/** Starts a decision: walls are the trails plus everything outside `b`, and blocks touching a wall
 *  are TIGHT (a passage one block wide can't be turned in); rivals flood from `rivalStarts`. */
export function prepareSpace(c: SpaceMap, b: Bounds, rivalStarts: number[]): void {
  for (let r = 0; r < c.rows; r++) {
    const cy = (r + 0.5) * c.size;
    const outRow = cy < b.top || cy > b.bottom;
    for (let col = 0; col < c.cols; col++) {
      const i = r * c.cols + col;
      const cx = (col + 0.5) * c.size;
      blocked[i] = outRow || cx < b.left || cx > b.right || c.taken[i] === 1 ? WALL : FREE;
    }
  }
  for (let r = 0; r < c.rows; r++) {
    for (let col = 0; col < c.cols; col++) {
      const i = r * c.cols + col;
      if (blocked[i] !== FREE) continue;
      const nearWall = col === 0 || col === c.cols - 1 || r === 0 || r === c.rows - 1
        || blocked[i - 1] === WALL || blocked[i + 1] === WALL || blocked[i - c.cols] === WALL || blocked[i + c.cols] === WALL;
      if (nearWall) blocked[i] = TIGHT;
    }
  }
  rivalGen = flood(c, rivalStarts, rivalDist, false).gen;
  rivalSeen.set(seen);
}

/** Room left after a plan that ends in block `start` having driven over `pathCells`:
 *  `area` = blocks reachable at all, `mine` = blocks reached strictly before any rival. */
export function roomFrom(c: SpaceMap, start: number, pathCells: number[]): { area: number; mine: number } {
  pathGen = ++gen;
  for (const p of pathCells) if (p >= 0 && p !== start) path[p] = pathGen;
  const area = flood(c, [start], myDist, true).count;
  let mine = 0;
  for (let q = 0; q < area; q++) {
    const i = queue[q]!;
    if (rivalSeen[i] !== rivalGen || myDist[i]! < rivalDist[i]!) mine++;
  }
  return { area, mine };
}
