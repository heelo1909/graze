// Where the game gets relay (TURN) passwords: ice.json, written next to the game by the deploy
// workflow (tools/turn-ice.mjs, refreshed every 8 h). It's on the game's own site, so a network that
// can load the game can load it. Missing (e.g. local dev) = STUN + Firebase only. null = never ask.
export const TURN_ICE_URL: string | null = './ice.json';
