import { DT, TUNING } from '../config';
import { MODES } from './modes';
import { matchWinner, roundPoints, targetFor, teamRoundPoints } from './scoring';
import type { Mode, SimEvent, Slot, Steer, World } from './types';
import { createWorld, stepWorld } from './world';

export type Phase = 'countdown' | 'play' | 'roundEnd' | 'matchEnd';

export interface Match {
  phase: Phase;
  phaseTime: number;
  round: number;
  totals: number[];
  lastRound: number[];
  /** Cut-offs scored per slot over the whole match (shown on the match-end screen). */
  cutoffTotals: number[];
  world: World;
  slots: Slot[];
  seed: number;
  mode: Mode;
}

const EPS = 1e-9;

export function createMatch(slots: Slot[], seed: number, mode: Mode = 'classic'): Match {
  return {
    phase: 'countdown', phaseTime: 0, round: 1,
    totals: slots.map(() => 0), lastRound: slots.map(() => 0),
    cutoffTotals: slots.map(() => 0),
    world: createWorld(slots, seed + 1, mode), slots, seed, mode,
  };
}

/** Points the match is played to (Infinity: public FFA games never end). */
export function matchTarget(m: Match): number {
  if (m.mode === 'ffa') return Infinity;
  return targetFor(m.slots.length, MODES[m.mode].teams);
}

/** The match winner's slot (in Teams, the team's first seat), or null while undecided. */
export function matchWinnerOf(m: Match): number | null {
  const team = m.world.team;
  const teamTotals: number[] = [];
  m.totals.forEach((t, i) => { const k = team[i] ?? i; teamTotals[k] = Math.max(teamTotals[k] ?? 0, t); });
  const w = matchWinner(teamTotals.map((t) => t ?? -Infinity), matchTarget(m));
  return w === null ? null : team.indexOf(w);
}

export function stepMatch(m: Match, steers: Steer[]): SimEvent[] {
  switch (m.phase) {
    case 'countdown':
      m.phaseTime += DT;
      if (m.phaseTime >= TUNING.COUNTDOWN_S - EPS) { m.phase = 'play'; m.phaseTime = 0; }
      return [];
    case 'play': {
      m.phaseTime += DT;
      const ev = stepWorld(m.world, steers);
      for (const e of ev) {
        if (e.type !== 'roundOver') continue;
        m.lastRound = MODES[m.mode].teams
          ? teamRoundPoints(m.world.team, e.winner, e.cutoffs)
          : roundPoints(m.slots.length, e.outOrder, e.winner, e.cutoffs);
        m.totals = m.totals.map((t, i) => t + (m.lastRound[i] ?? 0));
        for (const o of e.cutoffs) if (o >= 0 && o < m.cutoffTotals.length) m.cutoffTotals[o]!++;
        m.phase = 'roundEnd';
        m.phaseTime = 0;
      }
      return ev;
    }
    case 'roundEnd':
      m.phaseTime += DT;
      if (m.phaseTime >= TUNING.ROUND_END_PAUSE_S - EPS) {
        if (matchWinnerOf(m) !== null) {
          m.phase = 'matchEnd';
        } else {
          m.round++;
          m.world = createWorld(m.slots, m.seed + m.round, m.mode);
          m.phase = 'countdown';
        }
        m.phaseTime = 0;
      }
      return [];
    case 'matchEnd':
      return [];
  }
}
