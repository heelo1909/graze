// Game modes (user request 2026-11-30). Every mode keeps the same handling and ← → controls.
//   classic  everyone for themselves, gaps, shrinking arena
//   teams    2v2: seats 1+3 vs 2+4; a round ends when one team is left
//   nogaps   solid trails and an arena that never shrinks
//   ffa      public games: classic rules, endless rounds, people join any time (net/ffa-host.ts)
import type { Mode, Slot } from './types';

export const MODES: Record<Mode, { gaps: boolean; shrink: boolean; teams: boolean }> = {
  classic: { gaps: true, shrink: true, teams: false },
  teams: { gaps: true, shrink: true, teams: true },
  nogaps: { gaps: false, shrink: false, teams: false },
  ffa: { gaps: true, shrink: true, teams: false },
};

export const MODE_IDS: readonly Mode[] = ['classic', 'teams', 'nogaps', 'ffa'];

export function isMode(v: unknown): v is Mode {
  return typeof v === 'string' && (MODE_IDS as readonly string[]).includes(v);
}

export const TEAM_NAMES = ['Blue', 'Orange'] as const;
/** [team][member] colours: teammates share a hue family. */
const TEAM_COLORS = [['#4de3ff', '#6f7dff'], ['#ff9a3d', '#ff4d6a']] as const;

/** Team of car `id`: in Teams seats alternate 0,1,0,1; otherwise every car is its own team. */
export function teamOf(mode: Mode, id: number): number {
  return MODES[mode].teams ? id % 2 : id;
}

/** Slots as the mode needs them (Teams recolours cars by team). */
export function applyMode(slots: Slot[], mode: Mode): Slot[] {
  if (!MODES[mode].teams) return slots;
  return slots.map((s, i) => ({ ...s, color: TEAM_COLORS[i % 2]![Math.floor(i / 2) % 2]! }));
}
