// ICE servers for WebRTC. PeerJS 1.5.5's built-in list points at
// eu-0/us-0.turn.peerjs.com, which no longer resolve (checked 2026-11-27), so
// we pass our own. STUN only: it finds a direct route between laptops but
// cannot relay. If a network blocks direct routes (e.g. Wi-Fi client
// isolation), a TURN relay entry has to be added here (needs a free account
// with a TURN provider), or the Firebase fallback from sections.md §5.1.
// No DOM access in src/net/.

export interface IceServer { urls: string | string[]; username?: string; credential?: string }

export const ICE_SERVERS: IceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
