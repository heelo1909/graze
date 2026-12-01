// Relay (TURN) passwords for direct links, from ice.json (made at deploy time by tools/turn-ice.mjs
// with the repo's Cloudflare TURN key). With them,
// a "direct" link can travel through Cloudflare's nearby relay when the network blocks laptop-to-
// laptop connections. Any problem (no file, error, slow answer) means STUN only, as before.
// No DOM access in src/net/ (fetch is passed in).
import { TUNING } from '../config';
import { ICE_SERVERS, type IceServer } from './ice';
import { withTimeout } from './timeout';

type Fetch = (url: string) => Promise<Response>;

function isIceServer(v: unknown): v is IceServer {
  if (typeof v !== 'object' || v === null) return false;
  const u = (v as { urls?: unknown }).urls;
  return typeof u === 'string' || (Array.isArray(u) && u.every((x) => typeof x === 'string'));
}

/** The relay entries in an answer: `{iceServers: [...]}` or `{iceServers: {...}}`. */
function parse(body: unknown): IceServer[] {
  const raw = (body as { iceServers?: unknown } | null)?.iceServers;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.filter(isIceServer);
}

/** A function returning the ICE servers to use: fetched once per page, then reused. */
export function iceServerSource(url: string | null, fetchFn: Fetch = (u) => fetch(u)): () => Promise<IceServer[]> {
  let cached: Promise<IceServer[]> | null = null;
  return () => {
    if (!url) return Promise.resolve(ICE_SERVERS);
    cached ??= withTimeout(
      fetchFn(url).then(async (r) => {
        if (!r.ok) throw new Error(`relay passwords: ${r.status}`);
        const relays = parse(await r.json());
        if (relays.length === 0) throw new Error('relay passwords: none');
        return [...ICE_SERVERS, ...relays];
      }),
      TUNING.NET_TURN_TIMEOUT_S * 1000,
      () => new Error('relay passwords: timeout'),
    ).catch(() => {
      cached = null; // try again next time
      return ICE_SERVERS;
    });
    return cached;
  };
}
