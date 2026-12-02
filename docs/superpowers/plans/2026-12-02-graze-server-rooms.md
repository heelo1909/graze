# Graze Server-Hosted Rooms Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Online rooms (private and Play Online) run on a free Cloudflare server instead of one player's tab, with player-hosted rooms as an automatic backup.

**Architecture:** The existing `HostSession` / `FfaHost` gain a *headless* mode (no seat for the server, an owner who sends lobby commands). `ServerRoom` drives one of them on a fixed 60 Hz accumulator; `ServerLink` adapts WebSocket-like sockets to the `Link` interface. A Cloudflare Worker (`server/`) gives each room code a Durable Object that owns a `ServerRoom`, plus one lobby Durable Object for public matchmaking. Browsers use `wsTransport`, tried before the old transport.

**Tech Stack:** TypeScript 5 strict, Vitest 2, Cloudflare Workers + Durable Objects (SQLite class, free plan), `wrangler` (dev dependency) for local runs and deploys.

**Spec:** `docs/superpowers/specs/2026-12-02-server-rooms-design.md` (and `sections.md` §5, updated in Task 6).

## Global Constraints

- Free hosting only. Site stays on GitHub Pages.
- `src/sim/` untouched; handling numbers unchanged; new numbers as `NET_SERVER_*` in `TUNING`.
- `src/net/server-room.ts` and `src/net/server-link.ts`: no DOM, no Cloudflare types.
- `ROOM_SERVER_URL = null` keeps today's behaviour exactly.
- Every `tests/net-*.test.ts`, `npm test` and `npm run build` green before each commit.
- Never push, create a repo or deploy the Worker without the user's explicit go-ahead.

## Review Focus

1. Owner leaves the lobby → the next person is owner and sees Start. Test `owner leaves, next becomes owner` (Task 1).
2. A non-owner sends `start` / `set` → ignored. Test `non-owner commands are ignored` (Task 1).
3. Server unreachable on Create → room is player-hosted, no error shown. Test `create falls back when the server fails` (Task 3).
4. Joiner sends junk or oversized frames → dropped, room unaffected. Test `drops bad frames` (Task 2).
5. Last person leaves mid-match → room reports empty so the Durable Object stops ticking. Test `empty after everyone leaves mid-match` (Task 1).

---

### Task 1: Headless hosts and `ServerRoom`

**Files:** Modify `src/net/protocol.ts`, `src/net/host.ts`, `src/net/ffa-host.ts`, `src/config.ts` (NET_SERVER_* only). Create `src/net/server-room.ts`. Test `tests/net-server-room.test.ts`.

**Interfaces:**
- Protocol: `ToHost` adds `{t:'set'; bots?: boolean; difficulty?: Difficulty; mode?: Mode}`, `{t:'start'}`, `{t:'again'}`. Lobby message adds `owner?: number` (seat index).
- `new HostSession(link, hostName: string | null, opts?: { seed?: () => number })`: `null` = headless (no seat 0 for the server, owner = first seat with a peer).
- `new FfaHost(link, hostName: string | null, difficulty?, clock?)`: `null` = headless; first human into an empty game starts a fresh round at once.
- `class ServerRoom { constructor(link: Link, kind: 'private' | 'public', seed: () => number); tick(nowS: number): void; readonly people: number; readonly empty: boolean }`.

- [ ] Tests: `first joiner is owner`, `non-owner commands are ignored`, `owner starts, everyone gets start and snaps`, `owner leaves, next becomes owner`, `owner again returns everyone to lobby`, `empty after everyone leaves mid-match`, `public: first joiner plays at once`, `public: 9th person refused`.
- [ ] RED, implement, GREEN; existing `net-host`/`net-ffa` tests stay green.

### Task 2: `ServerLink`

**Files:** Create `src/net/server-link.ts`. Test `tests/net-server-link.test.ts`.

**Interfaces:** `interface ServerSocket { send(data: string): void; close(code?: number, reason?: string): void }`; `class ServerLink implements Link { constructor(code: string); add(sock: ServerSocket): PeerId; receive(peer: PeerId, data: string): void; drop(peer: PeerId): void; readonly size: number }`. Broadcast stringifies once. Frames over `NET_SERVER_MAX_FRAME` bytes or bad JSON are dropped.

- [ ] Tests: `join, message and leave reach the host`, `broadcast sends one string to all`, `kick closes the socket and skips onLeave`, `drops bad frames`.

### Task 3: Browser `wsTransport` and server-first fallback

**Files:** Create `src/net/ws.ts`, `src/net/server-config.ts`. Modify `src/net/transport.ts` (`via` adds `'server'`), `src/net/game-transport.ts`. Test `tests/net-ws.test.ts`.

**Interfaces:** `wsTransport(url: string, WS?: WebSocketCtor): Transport & { playPublic(onStatus?): Promise<Link> }`. Handshake: first server message `{t:'ok', code}` | `{t:'taken'}` | `{t:'notfound'}`; create retries `taken` up to 5 times. `serverFirst(server: Transport, backup: Transport): Transport`. `gameTransport({relayOnly, serverUrl})`.

- [ ] Tests: `create retries a taken code`, `join unknown code rejects not-found`, `create falls back when the server fails`, `join falls back when the server says not-found`.

### Task 4: Cloudflare Worker

**Files:** Create `server/worker.ts`, `server/cf.d.ts`, `server/tsconfig.json`, `wrangler.toml`. Modify `package.json` (`wrangler` dev dependency, scripts `server:dev`, `server:deploy`, build type-checks `server/`).

Routes: `GET /room/:code?create=1|public=1` (WebSocket upgrade → room DO `idFromName(code)`), `GET /public` (→ lobby DO: returns `{code}`), rooms POST head counts to the lobby DO. Tick with `setInterval(1000/60)` + `ServerRoom.tick(Date.now()/1000)`; stop when empty.

- [ ] `npm run build` type-checks `server/`; `npx wrangler dev` + `?server=ws://localhost:8787` plays a room in two tabs.

### Task 5: Client: owner controls and tab switching

**Files:** Modify `src/net/client.ts` (`isOwner`, `sendSet`, `sendStart`, `sendAgain`), `src/online.ts` (split so it stays under ~300 lines: connection opening into `src/online-connect.ts`), `src/game.ts`.

- [ ] Server room lobby shows owner controls to the owner; match end "Back to lobby" for the owner; hidden tab sends steer 0. Tests in `tests/online.test.ts` / `tests/net-client.test.ts` for `isOwner` and the commands sent.

### Task 6: Spec, README, progress

- [ ] `sections.md` §3/§5: record the server decision and the backup. README: server setup and deploy steps. `progress.md`.
- [ ] Full `npm test && npm run build`.

### Task 7: Render (Node) room server

**Files:** Create `src/net/server-hub.ts`, `server/node.ts`, `render.yaml`, `tests/net-server-hub.test.ts`.
Modify `src/net/host.ts` (allowed levels), `src/net/server-room.ts`, `src/net/protocol.ts`
(`levels?` on `lobby`), `src/ui/difficulty.ts`, `src/ui/lobby.ts`, `src/online-lobby.ts`,
`server/worker.ts` (use the shared matchmaker), `src/game.ts` (wake ping), `package.json`.

- `RoomHub(seed, now)`: `connect(code, {create, public}, sock) → {receive, close} | null` answers like
  the Worker; `findPublic() → code`; `tick(nowS)` steps every room; empty rooms are removed.
- Tests: create/join/notfound/taken; public room via `findPublic` fills the fullest first; empty room
  removed; a server private room refuses Impossible and its lobby message lists `levels`.
- `server/node.ts`: HTTP `/health` (200 "ok"), `/public`, WebSocket upgrade on `/room/<CODE>`, origin
  check from `ALLOWED_ORIGINS`, `setInterval(DT)` → `hub.tick`. Built with esbuild to
  `dist-server/rooms.cjs`. Check end to end with the scratch e2e script against `npm run server:node`.
