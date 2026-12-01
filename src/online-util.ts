// Small pure helpers for the online flow (online.ts), kept apart so that file stays small.
import { TUNING } from './config';
import type { SimEvent } from './sim/types';

/** More events than this in one batch means the tab was in the background. */
export const BURST_MAX = 120;
/** After a background burst only trail pieces are kept (they build the trail layer); the rest is stale. */
export function filterBurst(events: SimEvent[]): { events: SimEvent[]; burst: boolean } {
  if (events.length <= BURST_MAX) return { events, burst: false };
  return { events: events.filter((e) => e.type === 'trail'), burst: true };
}

/** True when no snap has arrived for longer than NET_HOST_TIMEOUT_S (the host dropped silently). */
export function hostTimedOut(lastSnapAt: number | null, now: number): boolean {
  return lastSnapAt !== null && now - lastSnapAt > TUNING.NET_HOST_TIMEOUT_S;
}

export function refusedMessage(reason: 'full' | 'started' | null): string {
  return reason === 'full' ? 'That room is full' : 'That game already started';
}
