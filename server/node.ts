// The room server as one Node process (Render's free plan; the school Wi-Fi blocks workers.dev).
// Every room runs in RoomHub (src/net/server-hub.ts); this file is only HTTP, WebSockets and the clock.
// Same routes and handshake as server/worker.ts, so the browser side (src/net/ws.ts) is unchanged:
//   GET /                       a line saying the server is running (for people who open the address)
//   GET /health                 "ok" (Render's health check; the game page also calls it to wake us)
//   GET /public                 {code}: the fullest open public game, or a fresh code
//   GET /room/<CODE>[?create=1 | ?public=1]   WebSocket: {t:'ok', code} | {t:'taken'} | {t:'notfound'}
// Env: PORT (Render sets it; default 10000), ALLOWED_ORIGINS (comma-separated page origins; unset: any).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer } from 'ws';
import { DT, TUNING } from '../src/config';
import { normalizeCode } from '../src/net/code';
import { RoomHub } from '../src/net/server-hub';

const PORT = Number(process.env.PORT ?? 10000);
const ALLOWED = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
const STATUS_EVERY_S = 60;

const hub = new RoomHub();
const clock = (): number => performance.now() / 1000;

/** The origin to echo back, or null to refuse (a page we don't know). */
function allowedOrigin(origin: string | undefined): string | null {
  if (ALLOWED.length === 0) return origin ?? '*';
  return origin !== undefined && ALLOWED.includes(origin) ? origin : null;
}

function reply(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

function onRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://rooms');
  if (url.pathname === '/health') return reply(res, 200, 'ok', { 'Access-Control-Allow-Origin': '*' });
  if (url.pathname === '/') return reply(res, 200, 'Graze room server is running. Play at https://heelo1909.github.io/graze/');
  const origin = allowedOrigin(req.headers.origin);
  if (origin === null) return reply(res, 403, 'Forbidden');
  const cors = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  if (url.pathname === '/public') {
    return reply(res, 200, JSON.stringify({ code: hub.findPublic(clock()) }), { ...cors, 'Content-Type': 'application/json' });
  }
  if (/^\/room\/[A-Za-z]{4}$/.test(url.pathname)) return reply(res, 426, 'Expected a WebSocket', cors);
  return reply(res, 404, 'Not found', cors);
}

const http = createServer(onRequest);
const wss = new WebSocketServer({ noServer: true, maxPayload: TUNING.NET_SERVER_MAX_FRAME * 4 });

http.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://rooms');
  const m = /^\/room\/([A-Za-z]{4})$/.exec(url.pathname);
  const code = m ? normalizeCode(m[1]!) : null;
  const refuse = (status: string): void => {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  };
  if (allowedOrigin(req.headers.origin) === null) return refuse('403 Forbidden');
  if (code === null) return refuse('404 Not Found');
  const flags = { create: url.searchParams.has('create'), public: url.searchParams.has('public') };
  wss.handleUpgrade(req, socket, head, (ws) => {
    const joined = hub.connect(code, flags, {
      send: (d) => {
        if (ws.bufferedAmount > TUNING.NET_SERVER_MAX_BUFFER) ws.terminate(); // stalled: drop them
        else ws.send(d);
      },
      close: (c, r) => ws.close(c, r),
    });
    if (!joined) return;
    ws.on('message', (data, isBinary) => {
      if (!isBinary) joined.receive(data.toString());
    });
    ws.on('close', () => joined.closed());
    ws.on('error', () => joined.closed());
  });
});

// One clock for every room. Also tracks the slowest tick, logged once a minute while rooms are open.
let worstMs = 0;
setInterval(() => {
  const t0 = performance.now();
  hub.tick(clock());
  worstMs = Math.max(worstMs, performance.now() - t0);
}, DT * 1000);
setInterval(() => {
  if (hub.rooms > 0) console.log(`rooms ${hub.rooms}, people ${hub.people}, slowest tick ${worstMs.toFixed(1)} ms`);
  worstMs = 0;
}, STATUS_EVERY_S * 1000);

http.listen(PORT, '0.0.0.0', () => console.log(`graze room server on :${PORT}`));
process.on('SIGTERM', () => process.exit(0));
