# Server-hosted rooms: design

Status: approved by the user on 2026-12-02 ("ok build it, then push it", relayed from the parent
session). Pushing and deploying need a separate go-ahead (CLAUDE.md).

## Intent and why

Today one player's browser tab runs the real match. The user named three problems:

1. **Tab switching:** when the host switches tabs, the browser nearly stops the game loop, so the
   game freezes and everyone disconnects.
2. **Lag:** joiners wait on the host's laptop. Through the Firebase backup that's 200–400 ms round trip.
3. **Fairness:** the host has zero delay and everyone else has some.

A server runs the match instead. Every player, including whoever made the room, connects to it the
same way.

## Decisions (the user's)

- **Free.** No paid hosting.
- **Player-hosted rooms stay as an automatic backup.** If the room server can't be reached, rooms
  run the old way (direct link, then Firebase). Players never pick.

## Decisions (my calls; the user can change them)

- **Where:** Cloudflare Workers + Durable Objects, free plan. The user already has a Cloudflare
  account (TURN relay). One Durable Object per room code; it's placed near the first player, so
  near the school. The site stays on GitHub Pages.
- **Busy day (not answered, so assumed):** at most about 10 games at once at lunch, roughly
  10 room-hours a day. The free plan covers about 29 room-hours a day of duration (13,000 GB-s ÷
  128 MB) and 100,000 requests a day (incoming WebSocket messages count 1/20 each). If the daily
  limit runs out, the server refuses new rooms and the backup takes over.
- **Same game code on the server.** The server runs the existing `HostSession` (private rooms)
  and `FfaHost` (Play Online) in a new *headless* mode: no seat belongs to the server.
- **Room owner:** in a server room, the first person in seat order is the owner. The owner gets
  Start, bots, difficulty and mode in the lobby, and "Back to lobby" at match end. These travel as
  messages (`set`, `start`, `again`). If the owner leaves, the next person becomes the owner.
  The room closes when the last person leaves.
- **Public games on the server:** a small "lobby" Durable Object keeps the open public rooms and
  their head counts, and hands out the fullest one with space (or a new code). In a server public
  game with no humans yet, the first joiner starts a fresh round at once instead of waiting for a
  bots-only round.
- **Tab switching on a joiner:** when your tab hides, your car's steering is set to straight
  (input already releases keys; the client now also sends it). The room keeps running for everyone
  else. Your car keeps driving and can crash, like any car with no input.
- **Room codes:** server rooms use the same 4-letter codes. "Create" picks a random code and the
  server refuses it if it's in use (retry up to 5 times). "Join" asks the server first and, if the
  server says "not found" or can't be reached, tries the player-hosted way.
- **Server address:** `ROOM_SERVER_URL` in `src/net/server-config.ts`, `null` until deployed (then
  the site behaves exactly as today). `?server=<url>` overrides it for local testing with
  `wrangler dev`.

## Goals, non-goals

- Goals: the three problems above, with free hosting and the backup kept.
- Non-goals: accounts, reconnecting after a dropped connection, rewinding, raising the car caps.
- Anti-goals: steering that feels laggier than today; a site that breaks when the server is down.

## Approaches considered

| Approach | Trade-off | Picked? |
|---|---|---|
| Cloudflare Durable Objects (free) | Free, no card, near the school, the user already has the account. Free-plan CPU limit per step is unclear in the docs (10 ms vs 30 s): Impossible bots measured p99 8.4 ms, max 42 ms per step on an M-series Mac. | **Yes** |
| Small always-on VM (Fly, Railway, Oracle) running Node | Runs the code unchanged with no CPU caps, but costs money or needs a card. | No (must be free) |
| Free host that sleeps (Render) | Free, but a sleeping server takes about a minute to wake. | No |
| Keep player hosting, run the host loop in a Web Worker | Free and small; may fix tab switching, but not lag or fairness. | No |

## Constraints

- `src/sim/` untouched. Net numbers in `TUNING` (`NET_SERVER_*`). Handling numbers unchanged.
- The server-side room logic (`src/net/server-room.ts`, `src/net/server-link.ts`) has no DOM and no
  Cloudflare types, so it runs in Vitest over `LoopbackHub`.
- `tests/net-*.test.ts`, `npm test` and `npm run build` stay green.

## Left to the builder / risks

- **CPU limit:** if the free plan caps a step at 10 ms, Impossible bots can exceed it. Check with
  `wrangler dev` locally and on the deployed Worker. Fix if needed by spreading Impossible planning
  over ticks; until measured, it's a known risk.
- Wire format between server and browser: the existing `ToHost` / `ToJoiner` messages over
  WebSocket, plus a one-message handshake (`ok`, `taken`, `notfound`).
