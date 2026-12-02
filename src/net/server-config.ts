// Address of the room server (server/node.ts on Render, see README), e.g.
// 'https://graze-rooms.onrender.com'. null: no room server, so every room is player-hosted, exactly
// as before. `?server=<url>` overrides it (local testing: `npm run server:node`, then
// `?server=http://localhost:10000`). Off until the Render service is live: the school Wi-Fi blocks
// the Cloudflare address (workers.dev).
export const ROOM_SERVER_URL: string | null = null;
