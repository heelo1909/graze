// Address of the room server (server/node.ts on Render, see README). null: no room server, so every
// room is player-hosted, exactly as before. `?server=<url>` overrides it (local testing:
// `npm run server:node`, then `?server=http://localhost:10000`; `?server=` alone: player-hosted only).
export const ROOM_SERVER_URL: string | null = 'https://graze-rooms.onrender.com';
