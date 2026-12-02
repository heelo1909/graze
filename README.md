# Graze

A minimal neon browser game. Cars drift with only two keys, leave glowing trails and cut each other off.
Play solo against 3 bots, share one keyboard for 2 players, or play online with up to 4 players.

## Game modes

Pick one on the title screen (local play) or in the lobby (host):

- **Classic:** everyone for themselves; trails have gaps and the arena shrinks.
- **Teams 2v2:** seats 1+3 vs 2+4. +2 a round for the last team left, +1 per opponent cut off,
  first team to 10.
- **No Gaps:** solid trails and an arena that never shrinks.

## Controls

- Steer with `←` / `→` or `A` / `D`.
- Tap to turn; hold to slide harder. Skim past trails (without touching them) to build a boost.

## Play online

**Public game:** press **Play Online**. You join the fullest open game (up to 8 players), or a
new one starts at once with bots. Public games never end; join any time and you get a car from the
next round. Chat (Enter) works while you're not driving. The room code shows above the chat, so
friends can join the same game with Join Room.

**Private room with friends:**

1. Open https://heelo1909.github.io/graze/
2. One player picks Create Room and shares the 4-letter code.
3. Everyone else picks Join Room and types the code.
4. The host presses Start. Bots fill any empty seats.

Once the room server is set up (below), rooms run there: a player switching tabs doesn't freeze
the game for anyone, and everyone gets the same short delay. Whoever made the room (or the next
person, if they leave) presses Start. If the room server can't be reached, the room is hosted by
the player who made it, as before.

The game first tries a direct laptop-to-laptop link. Many school networks block those, so if a
direct link fails the game switches to the backup connection (Firebase) by itself. Players never
choose. The backup only works once a Firebase project is set up (below).

## Backup connection (Firebase) — one-time setup

About 5 minutes, free (Spark plan, no card), any Google account:

1. Go to https://console.firebase.google.com → **Create a project** (any name, e.g. `graze`).
   Google Analytics: off.
2. Left menu **Build → Realtime Database → Create database**. Location: United States.
   Start in **locked mode**.
3. On the database's **Rules** tab, replace everything with this and press **Publish**:

   ```json
   {
     "rules": {
       ".read": false,
       ".write": false,
       "rooms": {
         "$code": {
           ".read": "$code.matches(/^[A-HJ-NP-Z]{4}$/)",
           ".write": "$code.matches(/^[A-HJ-NP-Z]{4}$/)"
         }
       },
       "lobbies": {
         ".read": true,
         "$code": {
           ".write": "$code.matches(/^[A-HJ-NP-Z]{4}$/)"
         }
       }
     }
   }
   ```

   Only `rooms/<4-letter code>` and the public game list `lobbies/` can be used; both clean
   themselves up when the host leaves.
4. Copy the database URL shown at the top of the **Data** tab (it looks like
   `https://graze-xxxx-default-rtdb.firebaseio.com`) into `src/net/firebase-config.ts` as
   `databaseURL`. Nothing else is needed: the game uses no Firebase logins.

To test the backup on one laptop, add `?relay` to the URL of the joining tab: it acts as if
direct links were blocked.

The database URL is public by design (it ends up in every visitor's browser); the rules
above are what limit access. Free limits: 100 players connected at once and 10 GB of
downloads a month (roughly 30 hours of 4-player games over the backup).

## Fast relay (Cloudflare) — one-time setup

School Wi-Fi blocks laptop-to-laptop links, and the Firebase backup is slow (200-400 ms ping).
Cloudflare's relay has a server in Toronto, so links through it are much faster. The deploy
workflow asks Cloudflare for relay passwords (valid 24 h, refreshed every 8 h) and publishes them as
`ice.json` next to the game; the game loads them from its own site.

1. In the Cloudflare dashboard: **Realtime** → **TURN Server** → **Create**. Keep the **TURN Token
   ID** and **API Token** private.
2. On GitHub: repo **Settings** → **Secrets and variables** → **Actions** → **New repository
   secret**: `TURN_KEY_ID` = the TURN Token ID, and another: `TURN_KEY_API_TOKEN` = the API Token.
   (Or in a terminal: `gh secret set TURN_KEY_ID` and `gh secret set TURN_KEY_API_TOKEN`, then paste
   each value when asked.)
3. Run the deploy again (push, or **Actions** → **Deploy** → **Run workflow**).

Cloudflare's TURN service lists 1,000 GB a month free. The passwords in `ice.json` are public
(anyone can read them for up to 24 h); the TURN key itself stays in GitHub's secrets.

## Room server (Render) — one-time setup

The room server runs the real match for every online room. It's one Node process
(`server/node.ts`, settings in `render.yaml`) on Render's free plan. The school Wi-Fi blocks
Cloudflare's `workers.dev`, but `onrender.com` gets through. The site itself stays on GitHub Pages.

1. Sign up at render.com with the GitHub account that owns this repo.
2. **New** → **Blueprint** → pick this repo. Render reads `render.yaml` and creates `graze-rooms`
   (free plan, Virginia). The first build takes a few minutes.
3. Copy the service address, like `https://graze-rooms.onrender.com`, into
   `src/net/server-config.ts` (`ROOM_SERVER_URL`), then deploy the site as usual.

What the free plan means:
- **It sleeps** after 15 minutes with no players, and takes about a minute to wake. The game pings
  it when the page loads; rooms made before it is awake are player-hosted, as before.
- **It's small** (0.1 CPU), so server rooms offer Easy and Medium bots only. Impossible stays in solo,
  couch and player-hosted rooms.
- Pushing changes under `server/`, `src/net/`, `src/sim/`, `src/bots/` and a few shared files
  redeploys it, which ends the games running on it.

`ALLOWED_ORIGINS` in `render.yaml` lists the pages that may connect. Until step 3, every room is
player-hosted.

Try it locally: `npm run server:node` (port 10000; `PORT=…` to change), then open the game with
`?server=http://localhost:10000`.

The Cloudflare version (`server/worker.ts`, `wrangler.toml`, `npm run server:dev` / `server:deploy`)
still works the same way, for networks that don't block `workers.dev`.
`?server=` (empty) forces player-hosted rooms.

## Run locally

```
npm i
npm run dev          # add ?debug to the URL for the debug overlay
npm test             # unit, world and balance tests
npm run sim -- --rounds 100   # headless bot matches
```

## Deploy

Push to `main`. GitHub Actions runs the tests, builds, and publishes `dist` to GitHub Pages.
One-time setup: repo Settings → Pages → Source: GitHub Actions.
