// The few Cloudflare Workers types server/worker.ts uses, declared here instead of adding
// @cloudflare/workers-types. Wrangler bundles the Worker; `tsc -p server` only type-checks it.

interface CfWebSocket {
  accept(): void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'message', cb: (ev: { data: unknown }) => void): void;
  addEventListener(type: 'close' | 'error', cb: () => void): void;
}

declare class WebSocketPair {
  0: CfWebSocket;
  1: CfWebSocket;
}

interface ResponseInit {
  webSocket?: CfWebSocket;
}

interface DurableObjectId {}

interface DurableObjectStub {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  fetch(input: Request): Promise<Response>;
}

interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
}

interface DurableObjectState {}
