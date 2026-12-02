// Address of the room server (server/worker.ts on Cloudflare), e.g.
// 'https://graze-rooms.<your-subdomain>.workers.dev'. null: no room server, so every room is
// player-hosted, exactly as before. `?server=<url>` overrides it (local testing with wrangler dev).
export const ROOM_SERVER_URL: string | null = 'https://graze-rooms.coaster-golf.workers.dev';
