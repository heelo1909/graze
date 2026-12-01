// The transport the game uses: direct PeerJS links, falling back to the Firebase relay when a
// direct link fails (if a Firebase project is configured). No DOM access in src/net/.
import { TUNING } from '../config';
import { withFallback } from './fallback';
import { openFirebase } from './firebase';
import { FIREBASE_CONFIG } from './firebase-config';
import { peerTransport } from './peer';
import { relayTransport } from './relay';
import type { Transport } from './transport';

export function gameTransport(): Transport {
  const cfg = FIREBASE_CONFIG;
  if (!cfg) return peerTransport();
  // with a backup available, give up on the direct link sooner
  return withFallback(
    peerTransport({ joinTimeoutMs: TUNING.NET_FALLBACK_AFTER_S * 1000 }),
    relayTransport(() => openFirebase(cfg)),
  );
}
