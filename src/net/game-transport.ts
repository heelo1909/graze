// The transport the game uses: direct PeerJS links, falling back to the Firebase relay when a
// direct link fails (if a Firebase project is configured). No DOM access in src/net/.
import { TUNING } from '../config';
import { withFallback } from './fallback';
import { openFirebase } from './firebase';
import { FIREBASE_CONFIG } from './firebase-config';
import { findPublicRoom, listPublicRoom, type PublicRooms } from './lobbies';
import { peerTransport } from './peer';
import { relayTransport } from './relay';
import { iceServerSource } from './turn';
import { TURN_ICE_URL } from './turn-config';
import { RoomError, type Transport } from './transport';

/** Stands in for a network that blocks direct links (the `?relay` test switch). */
const blockedDirect: Transport = {
  createRoom: () => Promise.reject(new RoomError('network', 'Direct links off (?relay)')),
  joinRoom: () => Promise.reject(new RoomError('network', 'Direct links off (?relay)')),
};

/** `relayOnly` (URL `?relay`, for testing) behaves as if every direct link were blocked. */
export function gameTransport(opts: { relayOnly?: boolean } = {}): Transport {
  const cfg = FIREBASE_CONFIG;
  const iceServers = iceServerSource(TURN_ICE_URL); // Cloudflare relay passwords, when set up
  if (!cfg) return peerTransport({ iceServers });
  // with a backup available, give up on the direct link sooner
  const direct = opts.relayOnly ? blockedDirect : peerTransport({ joinTimeoutMs: TUNING.NET_FALLBACK_AFTER_S * 1000, iceServers });
  return withFallback(direct, relayTransport(() => openFirebase(cfg)));
}

/** Public matchmaking ("Play Online"); null without a Firebase project. */
export function publicRooms(): PublicRooms | null {
  const cfg = FIREBASE_CONFIG;
  if (!cfg) return null;
  return {
    find: async () => findPublicRoom(await openFirebase(cfg)),
    list: async (code) => listPublicRoom(await openFirebase(cfg), code),
  };
}
