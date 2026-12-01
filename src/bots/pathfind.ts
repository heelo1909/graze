// Impossible bots: plan ahead with the real handling, then judge each plan by the free space it
// leaves (space.ts). Same rules as every car: stepCar handling, the world's own nose checks and
// boost rule, map-only knowledge, no cheating.
//
// Every few ticks the bot tries every steer plan made of SEGS (3^3 = 27 plans), plus the rest of
// its previous best plan, so an escape it already found never drops out of the candidates. Walls
// (including the shrink), trails and where a rival will be in the next moment are certain death.
// Where a rival might be later (it could turn left, go straight or turn right) is a risk. A plan
// must also leave a way out: hard left, straight or hard right must survive ESCAPE_TICKS after it.
// Surviving plans are scored by the room reachable where they end, then by how much of that room
// the bot reaches before any rival, minus the risk.
import { DT, TUNING } from '../config';
import { worldBoundsAt } from '../sim/arena';
import { stepCar } from '../sim/car';
import type { Bounds, Car, Steer, World } from '../sim/types';
import { CERTAIN_RIVAL, RISK_RIVAL, rivalArcs, rivalPath } from './rivals';
import { cellOf, prepareSpace, roomFrom, spaceOf, type SpaceMap } from './space';

/** Plan segment lengths in ticks: a short first step so the bot can correct quickly. */
const SEGS: readonly number[] = [6, 15, 24];
const PLAN_TICKS = SEGS.reduce((a, b) => a + b, 0);
const PLAN_S = PLAN_TICKS * DT;
const REPLAN_TICKS = 2;
/** After a plan, one constant steer must survive this long, or the plan ends somewhere it cannot turn out of. */
const ESCAPE_TICKS = 42;
/** Reachable blocks beyond this all count as "plenty of room". */
const AREA_CAP = 1400;
/** Extra seconds of shrink the space check plans for beyond the end of a plan. */
const SHRINK_AHEAD_S = 1.5;
const NOSE = 9;
const PLAN_NOSES: readonly number[] = [...TUNING.NOSE_OFFSETS, NOSE];
const WALL_PAD = 3;
const SWEEP_STEP = 1;
const RAY_LOOK = 160;
const RAY_STEP = 4;
const STEERS: readonly Steer[] = [0, -1, 1];
/** Plans that survive score SAFE + room - risk; certain crashes only their crash time (ms).
 *  Room is up to ~155k (area * 100 + territory * 10 + open road); a rival who might turn across
 *  the plan right away costs RISK, later less. Lots more room still beats a small risk. */
const SAFE = 1e6;
const RISK = 60000;
const MINE_W = 10;

/** A plan as runs of [steer, ticks]. */
export type Plan = Array<[Steer, number]>;
/** `ran` = ticks the current steer is held before the next re-plan (never past the end of the plan's first run). */
export interface PlanMemory { timer: number; steer: Steer; plan?: Plan; ran?: number }

interface Ctx {
  w: World;
  me: Car;
  c: SpaceMap;
  rivals: Car[];
  /** Per rival: where it could be on each tick of the plan (rivals.ts). */
  arcs: Float32Array[];
  /** Earliest time on the current plan where it crosses a rival's possible path (Infinity = never). */
  hazard: number;
}

/** Boost charge/drain for one tick, by the same rule as stepWorld (grazing a trail speeds the car
 *  up, which widens its turns, so the plan must know). Walls charge WALL_GRAZE_FACTOR. */
function applyGraze(w: World, sc: Car, t: number, b: Bounds): void {
  const R = TUNING.GRAZE_RADIUS;
  const fresh = Math.max(0, TUNING.GRAZE_OWN_FRESH_S - t);
  let charge = 0;
  for (let k = 0; k < TUNING.GRAZE_SAMPLES && charge < 1; k++) {
    const a = (k / TUNING.GRAZE_SAMPLES) * Math.PI * 2;
    const x = sc.x + Math.cos(a) * R;
    const y = sc.y + Math.sin(a) * R;
    if (x < b.left || x > b.right || y < b.top || y > b.bottom) charge = Math.max(charge, TUNING.WALL_GRAZE_FACTOR);
    else if (w.grid.hitAt(x, y, sc.id, w.time, fresh) !== -1) charge = 1;
  }
  sc.boost = charge > 0
    ? Math.min(1, sc.boost + TUNING.GRAZE_CHARGE_PER_S * charge * DT)
    : Math.max(0, sc.boost - TUNING.BOOST_DRAIN_PER_S * DT);
}

/** Steps `sc` for `ticks` under `s` from plan tick `tick0`. Returns the crash time (s) into a wall or
 *  trail, or -1 if it survived; pushes coarse path blocks and lowers ctx.hazard at rival risks. */
function runSegment(ctx: Ctx, sc: Car, s: Steer, tick0: number, ticks: number, path: number[]): number {
  const { w, me, c, rivals, arcs } = ctx;
  for (let k = 1; k <= ticks; k++) {
    const tick = tick0 + k;
    const t = tick * DT;
    const lx = sc.x;
    const ly = sc.y;
    stepCar(sc, s, DT);
    // own trail laid less than OWN_FRESH_S before the moment the nose gets there is harmless
    const fresh = Math.max(0, TUNING.OWN_FRESH_S - t);
    const m = Math.hypot(sc.vx, sc.vy) || 1;
    const dx = sc.vx / m;
    const dy = sc.vy / m;
    const b = worldBoundsAt(w, w.time + t);
    // the world's own nose samples and sweep (stepWorld), plus a longer one as a safety margin
    for (const off of PLAN_NOSES) {
      const nx = sc.x + dx * off;
      const ny = sc.y + dy * off;
      if (nx < b.left + WALL_PAD || nx > b.right - WALL_PAD || ny < b.top + WALL_PAD || ny > b.bottom - WALL_PAD) return t;
      const px = lx + dx * off;
      const py = ly + dy * off;
      const n = Math.max(1, Math.ceil(Math.hypot(nx - px, ny - py) / SWEEP_STEP));
      for (let j = 1; j <= n; j++) {
        if (w.grid.hitAt(px + ((nx - px) * j) / n, py + ((ny - py) * j) / n, me.id, w.time, fresh) !== -1) return t;
      }
    }
    const rx = sc.x + dx * NOSE;
    const ry = sc.y + dy * NOSE;
    for (let ri = 0; ri < rivals.length; ri++) {
      const near = rivalPath(rivals[ri]!, arcs[ri]!, PLAN_TICKS, rx, ry, tick, t);
      if (near === CERTAIN_RIVAL) return t;
      if (near === RISK_RIVAL && t < ctx.hazard) ctx.hazard = t;
    }
    applyGraze(w, sc, t, b);
    const cell = cellOf(c, sc.x, sc.y);
    if (cell !== path[path.length - 1]) path.push(cell);
  }
  return -1;
}

/** Distance ahead (up to RAY_LOOK) before a wall or trail. */
function openAhead(w: World, car: Car, b: Bounds): number {
  const ang = Math.atan2(car.vy, car.vx);
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  for (let d = RAY_STEP; d <= RAY_LOOK; d += RAY_STEP) {
    const px = car.x + dx * d;
    const py = car.y + dy * d;
    if (px < b.left || px > b.right || py < b.top || py > b.bottom) return d;
    if (w.grid.hitAt(px, py, car.id, w.time, 0) !== -1) return d;
  }
  return RAY_LOOK;
}

/** Longest survival (s) of hard left, straight or hard right from the end of a plan; -1 = all of them make it. */
function escape(ctx: Ctx, end: Car, path: number[]): number {
  const hazard = ctx.hazard;
  const mark = path.length;
  let longest = 0;
  for (const s of STEERS) {
    const sc = { ...end };
    const crashT = runSegment(ctx, sc, s, PLAN_TICKS, ESCAPE_TICKS, path);
    path.length = mark;
    if (crashT < 0) { longest = -1; break; }
    longest = Math.max(longest, crashT);
  }
  ctx.hazard = hazard; // rival risk only counts inside the plan itself
  return longest;
}

/** Score for a plan that survived to its end at `sc`. */
function scoreEnd(ctx: Ctx, sc: Car, path: number[]): number {
  const start = cellOf(ctx.c, sc.x, sc.y);
  if (start < 0) return 0;
  const out = escape(ctx, sc, path);
  if (out >= 0) return out * 1000; // a dead end: it crashes later, but it still crashes
  const { area, mine } = roomFrom(ctx.c, start, path);
  const room = Math.min(area, AREA_CAP) * 100 + Math.min(mine, AREA_CAP) * MINE_W
    + openAhead(ctx.w, sc, worldBoundsAt(ctx.w, ctx.w.time + PLAN_S));
  const risk = ctx.hazard === Infinity ? 0 : RISK * (1 - ctx.hazard / PLAN_S);
  return SAFE + room - risk;
}

/** Best score over every way to finish the plan from segment `seg`; `out` receives its runs. */
function search(ctx: Ctx, car: Car, seg: number, tick: number, path: number[], out: Plan): number {
  let best = -Infinity;
  const ticks = SEGS[seg]!;
  const tail: Plan = [];
  for (const s of STEERS) {
    const sc = { ...car };
    const mark = path.length;
    const hazard = ctx.hazard;
    const sub: Plan = [];
    const crashT = runSegment(ctx, sc, s, tick, ticks, path);
    let score: number;
    if (crashT >= 0) score = crashT * 1000; // certain crashes rank by how long they last
    else if (seg === SEGS.length - 1) score = scoreEnd(ctx, sc, path);
    else score = search(ctx, sc, seg + 1, tick + ticks, path, sub);
    path.length = mark;
    ctx.hazard = hazard;
    if (score > best) { best = score; tail.length = 0; tail.push([s, ticks], ...sub); }
  }
  out.push(...tail);
  return best;
}

/** Scores one fixed plan (the carried-over previous best). */
function scorePlan(ctx: Ctx, plan: Plan, start: number): number {
  const sc = { ...ctx.me };
  const path = [start];
  ctx.hazard = Infinity;
  let tick = 0;
  for (const [s, ticks] of plan) {
    const crashT = runSegment(ctx, sc, s, tick, ticks, path);
    if (crashT >= 0) return crashT * 1000;
    tick += ticks;
  }
  return scoreEnd(ctx, sc, path);
}

/** The previous plan with the `driven` ticks removed and its last steer held to full length. */
function carryOver(plan: Plan | undefined, driven: number): Plan | null {
  if (!plan || plan.length === 0) return null;
  const out: Plan = [];
  let drop = driven;
  for (const [s, n] of plan) {
    const keep = n - drop;
    drop = Math.max(0, -keep);
    if (keep <= 0) continue;
    const prev = out[out.length - 1];
    if (prev && prev[0] === s) prev[1] += keep;
    else out.push([s, keep]);
  }
  const last = plan[plan.length - 1]![0];
  const total = out.reduce((a, r) => a + r[1], 0);
  const tailRun = out[out.length - 1];
  if (total < PLAN_TICKS) {
    if (tailRun && tailRun[0] === last) tailRun[1] += PLAN_TICKS - total;
    else out.push([last, PLAN_TICKS - total]);
  }
  return out;
}

/** Impossible-level steering. `mem.timer` is in seconds, like the other levels. */
export function planSteer(w: World, id: number, mem: PlanMemory): Steer {
  const me = w.cars[id];
  if (!me || !me.alive) return 0;
  mem.timer -= DT;
  if (mem.timer > 1e-9) return mem.steer;

  const c = spaceOf(w);
  const rivals = w.cars.filter((r) => r.alive && r.id !== id);
  const ctx: Ctx = { w, me, c, rivals, arcs: rivals.map((r) => rivalArcs(r, PLAN_TICKS)), hazard: Infinity };
  // rival territory: one flood from where every rival will be when the plans end
  prepareSpace(c, worldBoundsAt(w, w.time + PLAN_S + SHRINK_AHEAD_S),
    rivals.map((r) => cellOf(c, r.x + r.vx * PLAN_S, r.y + r.vy * PLAN_S)));

  const start = cellOf(c, me.x, me.y);
  const fresh: Plan = [];
  ctx.hazard = Infinity;
  let bestScore = search(ctx, me, 0, 0, [start], fresh);
  let best = fresh;
  const kept = carryOver(mem.plan, mem.ran ?? 0);
  if (kept) {
    const sc = scorePlan(ctx, kept, start);
    if (sc >= bestScore) { bestScore = sc; best = kept; }
  }
  mem.plan = best;
  mem.steer = best[0]?.[0] ?? 0;
  // hold this steer exactly as long as the plan says (so the bot drives the plan it checked)
  mem.ran = Math.max(1, Math.min(REPLAN_TICKS, best[0]?.[1] ?? REPLAN_TICKS));
  mem.timer = mem.ran * DT;
  return mem.steer;
}
