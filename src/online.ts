// Online play: connects the host/join sessions (src/net) to the game screen.
// game.ts owns the canvas, input and audio; this file runs the lobby → match → match-end flow.
import type { Audio } from './audio';
import { DT, TUNING } from './config';
import type { Input } from './input';
import { matchWinJingle, roundWinJingle, stepsFor } from './loop';
import { filterBurst, hostTimedOut, refusedMessage } from './online-util';
import { ClientSession } from './net/client';
import { FfaHost } from './net/ffa-host';
import { HostSession } from './net/host';
import type { PublicListing, PublicRooms } from './net/lobbies';
import { RoomError, type Link, type Transport } from './net/transport';
import { CarInterp, renderAlpha } from './render/interp';
import type { Renderer } from './render/renderer';
import { matchWinnerOf, type Match } from './sim/match';
import type { SimEvent } from './sim/types';
import { ChatPanel } from './ui/chat-panel';
import { el } from './ui/dom';
import { showLobby } from './ui/lobby';
import { clearScreen, showMatchEnd } from './ui/screens';

export interface OnlineDeps {
  ui: HTMLElement; renderer: Renderer; input: Input; audio: Audio; transport: Transport;
  /** Public matchmaking; null when there is no Firebase project. */
  publicRooms: PublicRooms | null;
  toTitle(error?: string): void;
}
export interface OnlineGame {
  /** `now` and `frameDt` are in seconds. */
  frame(now: number, frameDt: number): void;
  leave(): void;
  /** Short status for the ?debug hook. */
  describe(): string;
}
export type OnlineMode =
  | { kind: 'host'; name: string }
  | { kind: 'join'; name: string; code: string }
  /** "Play Online": join the fullest open public game, or start one. */
  | { kind: 'public'; name: string };

export { BURST_MAX, filterBurst, hostTimedOut, refusedMessage } from './online-util';

const FEED_MAX = 4;
const FEED_COLOR = 'rgba(255,255,255,0.8)';

type Screen = 'connecting' | 'lobby' | 'match' | 'end';

export function startOnline(deps: OnlineDeps, mode: OnlineMode): OnlineGame {
  const { ui, renderer, input, audio, transport, toTitle } = deps;
  let link: Link | null = null;
  let host: HostSession | FfaHost | null = null;
  let listing: PublicListing | null = null;
  /** The match on screen (public games replace it every round). */
  let shown: Match | null = null;
  let client: ClientSession | null = null;
  let closed = false;
  let screen: Screen = 'connecting';
  let acc = 0;
  let prevPhase = '';
  let tickShown = -1;
  const interp = new CarInterp();
  let prevBot: boolean[] = [];

  const match = (): Match | null => host?.match ?? client?.match ?? null;
  const local = (): number[] => [client ? client.you : 0];

  const chat = new ChatPanel((text) => { if (host) host.chat(text); else client?.sendChat(text); });
  chat.mount();

  function close(): void {
    if (closed) return;
    closed = true;
    removeEventListener('pagehide', leave);
    renderer.setNotice(null);
    chat.remove();
    listing?.close();
    link?.close();
  }
  function leave(): void { close(); toTitle(); }
  function fail(msg: string): void { close(); toTitle(msg); }
  addEventListener('pagehide', leave);

  const status = el('p', 'keys', 'Connecting…');
  const setStatus = (t: string): void => { status.textContent = t; };

  function connecting(): void {
    clearScreen(ui);
    const wrap = el('div', 'screen');
    const cancel = el('button', 'ghost', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', leave);
    wrap.append(status, cancel);
    ui.append(wrap);
  }


  function lobby(): void {
    screen = 'lobby';
    renderer.setNotice(null);
    input.releaseAll();
    chat.setCanType(true);
    if (host instanceof HostSession) {
      const h = host;
      showLobby(ui, {
        code: link!.code, seats: h.seats, isHost: true, you: 0, bots: h.bots, difficulty: h.difficulty, canStart: h.canStart(), mode: h.mode,
      }, {
        onStart: () => { if (h.canStart() && !h.started) beginMatch(h.start(Date.now() % 100000)); },
        onLeave: leave, onBots: (on) => h.setBots(on), onDifficulty: (d) => h.setDifficulty(d), onMode: (md) => h.setMode(md),
      });
    } else if (client?.lobby) {
      const l = client.lobby;
      showLobby(ui, {
        code: link!.code, seats: l.seats, isHost: false, you: client.you, bots: l.bots, difficulty: l.difficulty, canStart: false, mode: l.mode, waiting: l.waiting,
      }, { onStart: () => {}, onLeave: leave, onBots: () => {}, onDifficulty: () => {} });
    }
  }

  function beginMatch(m: Match): void {
    shown = m;
    screen = 'match';
    renderer.setLocal(local());
    renderer.hud.clear();
    input.releaseAll();
    clearScreen(ui);
    acc = DT / 2;
    prevPhase = '';
    tickShown = -1;
    prevBot = m.slots.map((s) => s.isBot);
  }

  function react(events: SimEvent[], m: Match): void {
    const mine = local();
    const decided = matchWinnerOf(m) !== null;
    for (const e of events) {
      if (e.type === 'graze' && mine.includes(e.car)) audio.graze(m.world.cars[e.car]?.boost ?? 0);
      else if (e.type === 'crash') audio.crash();
      else if (e.type === 'roundOver' && roundWinJingle(e.winner, mine, decided)) audio.win();
    }
  }

  function phaseAudio(m: Match): void {
    if (m.phase === 'countdown') {
      const n = Math.ceil(TUNING.COUNTDOWN_S - m.phaseTime - 1e-6);
      if (n !== tickShown) { tickShown = n; if (n > 0) audio.tick(); }
    } else {
      tickShown = -1;
      if (prevPhase === 'countdown' && m.phase === 'play') audio.go();
    }
    prevPhase = m.phase;
    if (m.phase === 'matchEnd' && screen === 'match') matchEnd(m);
  }

  function matchEnd(m: Match): void {
    screen = 'end';
    input.releaseAll();
    if (matchWinJingle(matchWinnerOf(m), local())) audio.win();
    const h = host instanceof HostSession ? host : null;
    const again = h ? () => { h.toLobby(); lobby(); } : null;
    showMatchEnd(ui, m, local(), again ?? (() => undefined), leave, { onAgain: again });
  }

  function feed(lines: string[]): void {
    for (const t of lines.slice(-FEED_MAX)) renderer.hud.feed([{ text: t, color: FEED_COLOR }]);
  }

  /** Typing is allowed whenever this player isn't driving. */
  function updateChat(m: Match): void {
    const me = local()[0] ?? -1;
    chat.setCanType(!(m.phase === 'play' && m.world.cars[me]?.alive === true));
  }

  function hostFrame(now: number, frameDt: number, h: HostSession | FfaHost, m0: Match): void {
    const r = stepsFor(acc, frameDt);
    acc = r.rest;
    let m = m0;
    for (let i = 0; i < r.steps; i++) {
      interp.snapshot(m.world);
      const events = h.step(input.steer());
      renderer.onEvents(events, m);
      react(events, m);
      phaseAudio(m);
      if (h.match && h.match !== m) { m = h.match; beginMatch(m); } // public game: next round
    }
    updateChat(m);
    m.slots.forEach((s, i) => { // a joiner who left is a bot from now on
      if (s.isBot && prevBot[i] === false) feed([`${s.name} left`]);
      prevBot[i] = s.isBot;
    });
    renderer.draw(m, now, interp.cars(m.world, renderAlpha(acc)));
  }

  function clientFrame(now: number, frameDt: number, c: ClientSession, m: Match): void {
    const r = stepsFor(acc, frameDt);
    acc = r.rest;
    for (let i = 0; i < r.steps; i++) {
      const s = input.steer();
      c.stepLocal(s);
      c.sendSteer(s);
    }
    const { events, burst } = filterBurst(c.takeEvents(now));
    renderer.onEvents(events, m);
    if (!burst) react(events, m);
    feed(c.takeFeed());
    phaseAudio(m);
    if (m.phase !== 'matchEnd' && hostTimedOut(c.lastSnapAt, now)) {
      fail('Lost connection to the host');
      return;
    }
    renderer.setNotice(m.phase !== 'matchEnd' && c.stale(now) ? 'Waiting for host…' : null);
    updateChat(m);
    c.pingTick();
    const p = c.ping;
    chat.setRoom(link!.code, `${p === null ? 'ping …' : `ping ${Math.round(p)} ms`}${link?.via ? ` · ${link.via}` : ''}`);
    renderer.draw(m, now, c.cars(now));
  }

  function connected(l: Link): void {
    link = l;
    chat.setRoom(l.code, mode.kind === 'host' ? "you're the host" : '');
    if (mode.kind === 'host') {
      const h = new HostSession(l, mode.name);
      host = h;
      h.onChat((line) => chat.add(line));
      h.onChange(() => { if (!closed && screen === 'lobby') lobby(); });
      lobby();
      return;
    }
    joined(l);
  }

  function joined(l: Link): void {
    link = l;
    chat.setRoom(l.code);
    const c = new ClientSession(l, mode.name);
    client = c;
    c.onChange(() => {
      if (closed) return;
      for (const line of c.takeChat()) chat.add(line);
      if (c.state === 'refused') fail(refusedMessage(c.refusedReason));
      else if (c.state === 'hostLeft') fail('The host left');
      else if (c.state === 'lobby') lobby();
      else if (c.state === 'playing' && c.match && c.match !== shown && screen !== 'end') beginMatch(c.match);
    });
  }

  /** "Play Online": the fullest open public game, else a new one that starts straight away. */
  async function playPublic(rooms: PublicRooms): Promise<void> {
    setStatus('Looking for a game…');
    const code = await rooms.find().catch(() => null);
    if (closed) return;
    if (code) {
      try {
        const l = await transport.joinRoom(code, setStatus);
        if (closed) { l.close(); return; }
        joined(l);
        return;
      } catch { /* that game just ended or can't be reached: start our own */ }
    }
    setStatus('Starting a new game…');
    const l = await transport.createRoom(setStatus);
    if (closed) { l.close(); return; }
    link = l;
    chat.setRoom(l.code, "you're the host");
    const h = new FfaHost(l, mode.name);
    host = h;
    h.onChat((line) => chat.add(line));
    listing = await rooms.list(l.code).catch(() => null);
    if (closed) { listing?.close(); return; }
    h.onChange(() => listing?.update(h.people));
    beginMatch(h.begin(Date.now() % 100000));
  }

  connecting();
  chat.setCanType(true);
  const fails = (err: unknown): void => {
    if (closed) return;
    fail(err instanceof RoomError ? err.message : 'Could not connect');
  };
  if (mode.kind === 'public') {
    if (deps.publicRooms) playPublic(deps.publicRooms).catch(fails);
    else fail('Online games need the backup server (see README)');
  } else {
    const opening = mode.kind === 'host' ? transport.createRoom(setStatus) : transport.joinRoom(mode.code, setStatus);
    opening.then((l) => {
      if (closed) l.close();
      else connected(l);
    }, fails);
  }

  return {
    frame(now, frameDt) {
      const m = match();
      if (closed || !m || (screen !== 'match' && screen !== 'end')) return;
      if (host) hostFrame(now, frameDt, host, m);
      else if (client) clientFrame(now, frameDt, client, m);
    },
    leave,
    describe: () => `${mode.kind} ${client ? client.state : host ? (host.started ? 'playing' : 'lobby') : 'connecting'} seats ${host?.seats.length ?? client?.lobby?.seats.length ?? 0} round ${match()?.round ?? 0} code ${link?.code ?? '-'}${client ? ` smoothing ${Math.round(client.smoothing * 1000)}ms ping ${Math.round(client.ping ?? -1)}ms via ${link?.via ?? '-'}` : ''}`,
  };
}
