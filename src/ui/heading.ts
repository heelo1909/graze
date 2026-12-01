import { MODES, TEAM_NAMES, teamOf } from '../sim/modes';
import type { Mode, Slot } from '../sim/types';

/** Match-end heading: "You win" when the sole local player won, otherwise "<Name> wins".
 *  Teams: "Your team wins" when every local player is on it, otherwise "<Colour> team wins". */
export function matchHeading(slots: Slot[], winner: number | null, local: number[], mode: Mode = 'classic'): string {
  const s = winner === null ? undefined : slots[winner];
  if (!s || winner === null) return 'Match over';
  if (MODES[mode].teams) {
    const t = teamOf(mode, winner);
    return local.length > 0 && local.every((i) => teamOf(mode, i) === t) ? 'Your team wins' : `${TEAM_NAMES[t] ?? ''} team wins`;
  }
  return local.length === 1 && local[0] === winner ? 'You win' : `${s.name} wins`;
}
