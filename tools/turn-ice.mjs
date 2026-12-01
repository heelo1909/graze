// Run by the deploy workflow: asks Cloudflare for relay (TURN) passwords that last TTL_S and writes
// them to the given file (public/ice.json, served next to the game). The TURN key comes from the
// repo's GitHub Actions secrets TURN_KEY_ID and TURN_KEY_API_TOKEN and never leaves the workflow.
// Never prints the passwords. Never fails the deploy: without them the game uses STUN/Firebase.
// API: https://developers.cloudflare.com/realtime/turn/generate-credentials/
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** 24 h; the workflow refreshes every 8 h, so a loaded page always has at least 16 h left. */
const TTL_S = 24 * 60 * 60;
const out = process.argv[2] ?? 'public/ice.json';
const id = process.env.TURN_KEY_ID;
const token = process.env.TURN_KEY_API_TOKEN;

if (!id || !token) {
  console.log('turn-ice: TURN_KEY_ID / TURN_KEY_API_TOKEN not set, skipping (STUN + Firebase only)');
  process.exit(0);
}
try {
  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: TTL_S }),
  });
  if (!r.ok) {
    console.log(`turn-ice: Cloudflare answered ${r.status}, skipping`);
    process.exit(0);
  }
  const body = await r.json();
  const servers = Array.isArray(body.iceServers) ? body.iceServers : body.iceServers ? [body.iceServers] : [];
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ iceServers: servers, expires: Date.now() + TTL_S * 1000 }));
  console.log(`turn-ice: wrote ${out} (${servers.length} entries, valid ${TTL_S / 3600} h)`);
} catch (e) {
  console.log(`turn-ice: ${e instanceof Error ? e.message : 'failed'}, skipping`);
}
