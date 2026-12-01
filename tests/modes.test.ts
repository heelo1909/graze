import { describe, expect, test } from 'vitest';
import { TUNING } from '../src/config';
import { createMatch, matchWinnerOf, stepMatch } from '../src/sim/match';
import { applyMode, teamOf } from '../src/sim/modes';
import { teamRoundPoints } from '../src/sim/scoring';
import { createWorld, stepWorld } from '../src/sim/world';
import { matchHeading } from '../src/ui/heading';
import type { Car, Slot, Steer } from '../src/sim/types';

const slots: Slot[] = [0, 1, 2, 3].map((i) => ({ name: `C${i}`, color: '#fff', isBot: true }));

function place(c: Car, x: number, y: number, heading: number): void {
  c.x = x; c.y = y; c.lastX = x; c.lastY = y; c.heading = heading;
  c.vx = Math.cos(heading) * TUNING.BASE_SPEED; c.vy = Math.sin(heading) * TUNING.BASE_SPEED;
}

describe('No Gaps mode', () => {
  test('trails never open a gap and the arena never shrinks', () => {
    const w = createWorld(slots.slice(0, 2), 1, 'nogaps');
    place(w.cars[0]!, 100, 380, 0);
    place(w.cars[1]!, 100, 100, 0);
    let gaps = 0;
    for (let i = 0; i < 60 * 5; i++) {
      stepWorld(w, [0, 0] as Steer[]);
      if (w.cars.some((c) => c.gapOn)) gaps++;
      for (const c of w.cars) { if (c.x > 1000) { c.x = 100; c.lastX = 100; } }
    }
    expect(gaps).toBe(0);
    w.time = TUNING.SHRINK_START_S + TUNING.SHRINK_DURATION_S;
    stepWorld(w, [0, 0] as Steer[]);
    expect(w.bounds).toEqual({ left: 0, top: 0, right: TUNING.ARENA_W, bottom: TUNING.ARENA_H });
  });
});

describe('Teams 2v2 mode', () => {
  test('seats 1+3 and 2+4 are teams, coloured by team', () => {
    expect([0, 1, 2, 3].map((i) => teamOf('teams', i))).toEqual([0, 1, 0, 1]);
    expect([0, 1, 2, 3].map((i) => teamOf('classic', i))).toEqual([0, 1, 2, 3]);
    const s = applyMode(slots, 'teams');
    expect(s[0]!.color).not.toBe(s[1]!.color);
    expect(s.map((x) => x.name)).toEqual(slots.map((x) => x.name));
  });

  test('the round ends when one team is left, and both survivors are safe during the pause', () => {
    const w = createWorld(slots, 2, 'teams');
    place(w.cars[0]!, 600, 200, 0);
    place(w.cars[2]!, 1150, 600, 0); // heading straight into the right wall
    place(w.cars[1]!, 300, 380, Math.PI / 2);
    place(w.cars[3]!, 300, 600, Math.PI / 2);
    w.cars[1]!.alive = false;
    w.cars[3]!.alive = false;
    stepWorld(w, [0, 0, 0, 0] as Steer[]);
    expect(w.winner).not.toBeUndefined();
    expect(teamOf('teams', w.winner!)).toBe(0);
    for (let i = 0; i < 60 && !w.over; i++) stepWorld(w, [0, 0, 0, 0] as Steer[]);
    expect(w.cars[0]!.alive && w.cars[2]!.alive).toBe(true);
  });

  test('scoring: +2 each for the surviving team, +1 to a team per opponent cut off', () => {
    const team = [0, 1, 0, 1];
    expect(teamRoundPoints(team, 2, [0, 3])).toEqual([3, 1, 3, 1]);
    expect(teamRoundPoints(team, null, [])).toEqual([0, 0, 0, 0]);
  });

  test('a teammate hitting your trail is no cut-off', () => {
    const w = createWorld(slots, 3, 'teams');
    place(w.cars[0]!, 300, 600, -Math.PI / 2);
    for (let x = 200; x <= 420; x += 2) w.grid.stamp(x, 590, 2, 0); // teammate's trail
    place(w.cars[1]!, 900, 100, 0); place(w.cars[2]!, 900, 300, 0); place(w.cars[3]!, 900, 500, 0);
    for (let i = 0; i < 10; i++) stepWorld(w, [0, 0, 0, 0] as Steer[]);
    expect(w.cars[0]!.alive).toBe(false);
    expect(w.cutoffs).toEqual([]);
  });

  test('a team match ends when a team reaches the target alone; the heading names the team', () => {
    const m = createMatch(applyMode(slots, 'teams'), 1, 'teams');
    m.totals = [10, 8, 10, 8];
    expect(matchWinnerOf(m)).toBe(0);
    m.totals = [10, 10, 10, 10];
    expect(matchWinnerOf(m)).toBeNull();
    expect(matchHeading(m.slots, 0, [1], 'teams')).toBe('Blue team wins');
    expect(matchHeading(m.slots, 1, [1], 'teams')).toBe('Your team wins');
  });

  test('a whole team match plays to the end', async () => {
    const { botSteer, newBotMemory } = await import('../src/bots/bot');
    const m = createMatch(applyMode(slots, 'teams'), 5, 'teams');
    const mem = slots.map(() => newBotMemory());
    let ticks = 0;
    while (m.phase !== 'matchEnd' && ticks++ < 60 * 60 * 30) {
      stepMatch(m, m.world.cars.map((c, i) => (m.phase === 'play' && c.alive ? botSteer(m.world, i, mem[i]!, 'medium') : 0)));
    }
    expect(m.phase).toBe('matchEnd');
    const w = matchWinnerOf(m)!;
    expect(m.totals[w]).toBe(m.totals[w + 2 > 3 ? w - 2 : w + 2]);
  }, 60_000);
});
