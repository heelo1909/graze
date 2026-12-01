# Graze

A minimal neon browser game. Cars drift with only two keys, leave glowing trails and cut each other off.
Play solo against 3 bots, share one keyboard for 2 players, or play online with up to 4 players.

## Controls

- Steer with `←` / `→` or `A` / `D`.
- Tap to turn; hold to slide harder. Skim past trails (without touching them) to build a boost.

## Play online

1. Open https://heelo1909.github.io/graze/
2. One player picks Create Room and shares the 4-letter code.
3. Everyone else picks Join Room and types the code.
4. The host presses Start. Bots fill any empty seats.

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
       }
     }
   }
   ```

   Only `rooms/<4-letter code>` can be used; rooms delete themselves when the host leaves.
4. Project overview (⚙ next to it) → **Project settings** → **Your apps** → the **`</>`** (Web)
   button → any nickname → **Register app**. Don't enable Hosting.
5. Copy the `firebaseConfig` object it shows (apiKey, authDomain, **databaseURL**, projectId, …)
   into `src/net/firebase-config.ts` as `FIREBASE_CONFIG`. If `databaseURL` is missing, copy the
   database URL from the Realtime Database page (it looks like
   `https://graze-xxxx-default-rtdb.firebaseio.com`).

These config values are public by design (they end up in every visitor's browser); the rules
above are what limit access. Free limits: 100 players connected at once and 10 GB of
downloads a month (roughly 30 hours of 4-player games over the backup).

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
