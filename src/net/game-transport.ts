// The transport the game uses: direct PeerJS links, falling back to the Firebase relay when a
// direct link fails (if a Firebase project is configured). No DOM access in src/net/.
import { TUNING } from '../config';
import { withFallback } from './fallback';
import { openFirebase } from './firebase';
import { FIREBASE_CONFIG } from './firebase-config';
import { peerTransport } from './peer';
import { relayTransport } from './relay';
import { RoomError, type Transport } from './transport';

/** Stands in for a network that blocks direct links (the `?relay` test switch). */
const blockedDirect: Transport = {
  createRoom: () => Promise.reject(new RoomError('network', 'Direct links off (?relay)')),
  joinRoom: () => Promise.reject(new RoomError('network', 'Direct links off (?relay)')),
};

/** `relayOnly` (URL `?relay`, for testing) behaves as if every direct link were blocked. */
export function gameTransport(opts: { relayOnly?: boolean } = {}): Transport {
  const cfg = FIREBASE_CONFIG;
  if (!cfg) return peerTransport();
  // with a backup available, give up on the direct link sooner
  const direct = opts.relayOnly ? blockedDirect : peerTransport({ joinTimeoutMs: TUNING.NET_FALLBACK_AFTER_S * 1000 });
  return withFallback(direct, relayTransport(() => openFirebase(cfg)));
}
