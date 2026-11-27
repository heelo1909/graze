// The three bot levels must actually differ. Car 0 plays the level under test; cars 1-3 are Medium.
// A fair level would win 25% of these rounds.
import { describe, expect, test } from 'vitest';
import { playMixedRound } from '../src/sim/harness';
import type { Difficulty } from '../src/bots/bot';

function stats(diff: Difficulty, n: number): { win: number; died: number; life: number; mediumLife: number } {
  let win = 0, died = 0, life = 0, mediumLife = 0;
  for (let s = 1; s <= n; s++) {
    const r = playMixedRound(s, diff);
    if (r.winner === 0) win++;
    if (r.outAt[0] !== null) died++;
    life += r.outAt[0] ?? r.time;
    mediumLife += [1, 2, 3].reduce((a, i) => a + (r.outAt[i] ?? r.time), 0) / 3;
  }
  return { win: win / n, died: died / n, life: life / n, mediumLife: mediumLife / n };
}

describe('bot difficulty levels (headless)', () => {
  test('Easy loses to Medium bots and goes out early', () => {
    const s = stats('easy', 60);
    console.log(`easy: win ${(s.win * 100).toFixed(0)}%, life ${s.life.toFixed(1)}s vs medium ${s.mediumLife.toFixed(1)}s`);
    expect(s.win).toBeLessThanOrEqual(0.1);
    expect(s.life).toBeLessThan(s.mediumLife * 0.7);
  }, 120_000);

  // Target relaxed with the user's OK (2026-11-27: "the difficulty doesn't have to be perfect").
  // Measured vs Medium (reactions 0.07-0.12 s): out in ~35% of rounds, wins ~65%; a Medium bot goes out in ~75%.
  test('Impossible outlasts Medium bots by a wide margin', () => {
    const s = stats('impossible', 60);
    console.log(`impossible: win ${(s.win * 100).toFixed(0)}%, went out in ${(s.died * 100).toFixed(0)}% of rounds`);
    expect(s.died).toBeLessThanOrEqual(0.45);
    expect(s.win).toBeGreaterThanOrEqual(0.55);
  }, 120_000);
});
