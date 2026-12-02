// Wire messages for online play. Every message has a `t` tag.
// Joiners are untrusted: the guards check the fields the host actually reads.
// No DOM access in src/net/.
import type { Difficulty } from '../bots/bot';
import type { Phase } from '../sim/match';
import { isMode } from '../sim/modes';
import type { Bounds, Mode, SimEvent, Slot, Steer } from '../sim/types';

export const SEAT_COLORS = ['#4de3ff', '#ff9a3d', '#ff4d8d', '#7dff6a', '#b06aff', '#ffe14d', '#4dffc4', '#ff6ad5'] as const;
export const BOT_NAMES = ['Pixel', 'Rook', 'Moss'] as const;

export interface LobbySeat {
  name: string;
  color: string;
}

/** Lobby settings the room owner can change (server rooms; see server-room.ts). */
export interface RoomSettings { bots?: boolean; difficulty?: Difficulty; mode?: Mode }

export type ToHost =
  | { t: 'hello'; name: string } | { t: 'steer'; s: Steer } | { t: 'chat'; text: string } | { t: 'ping'; id: number }
  /** Server rooms only, and only from the owner: lobby settings, Start, and Back to lobby. */
  | ({ t: 'set' } & RoomSettings) | { t: 'start' } | { t: 'again' };

export type ToJoiner =
  /** `owner`: the seat that runs the lobby (the host's own seat 0 in a player-hosted room). */
  | { t: 'lobby'; seats: LobbySeat[]; bots: boolean; difficulty: Difficulty; you: number; mode?: Mode; waiting?: boolean; owner?: number; levels?: Difficulty[] }
  | { t: 'refused'; reason: 'full' | 'started' }
  /** `round`/`totals`: public games start each round as a new match carrying the scores. */
  | { t: 'start'; slots: Slot[]; seed: number; you: number; mode?: Mode; round?: number; totals?: number[]; cutoffTotals?: number[]; owner?: number }
  | { t: 'chat'; name: string; color: string; text: string }
  | { t: 'pong'; id: number }
  | { t: 'snap'; snap: NetSnap }
  /** `owner`: the owner's seat now (server rooms: it moves on when the owner leaves). */
  | { t: 'left'; seat: number; owner?: number };

export interface NetCar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  hold: number;
  boost: number;
  alive: boolean;
}

export interface NetSnap {
  tick: number;
  phase: Phase;
  phaseTime: number;
  round: number;
  totals: number[];
  lastRound: number[];
  cutoffTotals: number[];
  time: number;
  bounds: Bounds;
  cars: NetCar[];
  events: SimEvent[];
}

const TO_HOST_TAGS: readonly string[] = ['hello', 'steer', 'chat', 'ping', 'set', 'start', 'again'];
const DIFFICULTIES: readonly unknown[] = ['easy', 'medium', 'impossible'];
const TO_JOINER_TAGS: readonly string[] = ['lobby', 'refused', 'start', 'snap', 'left', 'chat', 'pong'];

function tag(m: unknown): string | null {
  if (typeof m !== 'object' || m === null) return null;
  const t = (m as { t?: unknown }).t;
  return typeof t === 'string' ? t : null;
}

export function isToHost(m: unknown): m is ToHost {
  const t = tag(m);
  if (t === null || !TO_HOST_TAGS.includes(t)) return false;
  const o = m as Record<string, unknown>;
  if (t === 'hello') return typeof o.name === 'string';
  if (t === 'chat') return typeof o.text === 'string';
  if (t === 'ping') return typeof o.id === 'number';
  if (t === 'start' || t === 'again') return true;
  if (t === 'set') {
    return (o.bots === undefined || typeof o.bots === 'boolean')
      && (o.difficulty === undefined || DIFFICULTIES.includes(o.difficulty))
      && (o.mode === undefined || (isMode(o.mode) && o.mode !== 'ffa'));
  }
  return o.s === -1 || o.s === 0 || o.s === 1;
}

export function isToJoiner(m: unknown): m is ToJoiner {
  const t = tag(m);
  return t !== null && TO_JOINER_TAGS.includes(t);
}
