// Online screens and helpers kept apart so online.ts stays small: the Connecting screen, the lobby
// for whoever runs the room (the host player of a player-hosted room, the owner of a server room,
// whose commands go to the server) or anyone else (view only), and the sound reactions.
import type { Audio } from './audio';
import { TUNING } from './config';
import { roundWinJingle } from './loop';
import type { ClientSession } from './net/client';
import { HostSession } from './net/host';
import type { FfaHost } from './net/ffa-host';
import { matchWinnerOf, type Match } from './sim/match';
import type { SimEvent } from './sim/types';
import { el } from './ui/dom';
import { showLobby } from './ui/lobby';
import { clearScreen } from './ui/screens';

/** "Connecting…" with the live status line and Cancel. */
export function showConnecting(ui: HTMLElement, status: HTMLElement, onCancel: () => void): void {
  clearScreen(ui);
  const wrap = el('div', 'screen');
  const cancel = el('button', 'ghost', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', onCancel);
  wrap.append(status, cancel);
  ui.append(wrap);
}

/** Sounds for this tick's events, for the local player(s) `mine`. */
export function reactAudio(audio: Audio, events: SimEvent[], m: Match, mine: number[]): void {
  const decided = matchWinnerOf(m) !== null;
  for (const e of events) {
    if (e.type === 'graze' && mine.includes(e.car)) audio.graze(m.world.cars[e.car]?.boost ?? 0);
    else if (e.type === 'crash') audio.crash();
    else if (e.type === 'roundOver' && roundWinJingle(e.winner, mine, decided)) audio.win();
  }
}

export interface LobbyActions {
  /** The host player pressed Start: the match it just started. */
  begin(m: Match): void;
  leave(): void;
}

export function showOnlineLobby(
  ui: HTMLElement, code: string, host: HostSession | FfaHost | null, client: ClientSession | null, act: LobbyActions,
): void {
  if (host instanceof HostSession) {
    const h = host;
    showLobby(ui, {
      code, seats: h.seats, isHost: true, you: 0, bots: h.bots, difficulty: h.difficulty, canStart: h.canStart(), mode: h.mode,
    }, {
      onStart: () => { if (h.canStart() && !h.started) act.begin(h.start(Date.now() % 100000)); },
      onLeave: act.leave, onBots: (on) => h.setBots(on), onDifficulty: (d) => h.setDifficulty(d), onMode: (md) => h.setMode(md),
    });
  } else if (client?.lobby) {
    const c = client;
    const l = c.lobby!;
    const owner = c.isOwner && !l.waiting;
    const canStart = (l.bots ? TUNING.NET_MAX_CARS : l.seats.length) >= 2;
    showLobby(ui, {
      code, seats: l.seats, isHost: owner, you: c.you, bots: l.bots, difficulty: l.difficulty, canStart, mode: l.mode, waiting: l.waiting, levels: l.levels,
    }, owner ? {
      onStart: () => c.sendStart(), onLeave: act.leave,
      onBots: (bots) => c.sendSet({ bots }), onDifficulty: (difficulty) => c.sendSet({ difficulty }), onMode: (mode) => c.sendSet({ mode }),
    } : { onStart: () => {}, onLeave: act.leave, onBots: () => {}, onDifficulty: () => {} });
  }
}

/** "Back to lobby" at match end, for whoever runs the room; null for everyone else. */
export function againAction(host: HostSession | FfaHost | null, client: ClientSession | null, toLobby: () => void): (() => void) | null {
  if (host instanceof HostSession) {
    const h = host;
    return () => { h.toLobby(); toLobby(); };
  }
  if (client?.isOwner) {
    const c = client;
    return () => c.sendAgain(); // the server's lobby message brings everyone back
  }
  return null;
}
