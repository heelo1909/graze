// Outgoing queue for one relay target: at most MAX_IN_FLIGHT database writes at once; whatever is
// sent meanwhile goes out together in the next write. A fast connection keeps streaming; a slow
// upload sends fewer, bigger writes instead of letting a backlog (and the joiner's lag) grow.
// No DOM access in src/net/.

const MAX_IN_FLIGHT = 3;

/** Decimal places kept for fractional numbers on the relay (0.01 arena units is invisible). */
const KEEP = 100;

/** A batch of messages as one compact string: fractional numbers rounded to 2 decimals. */
export function pack(batch: unknown[]): string {
  return JSON.stringify(batch, (_k, v: unknown) =>
    typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * KEEP) / KEEP : v);
}

/** The messages in a stored value: a packed batch, or (older format) a single message. */
export function unpack(m: unknown): unknown[] {
  if (typeof m !== 'string') return [];
  try {
    const v = JSON.parse(m) as unknown;
    return Array.isArray(v) ? v : [v];
  } catch {
    return [];
  }
}

export class Outbox {
  private queue: unknown[] = [];
  private inFlight = 0;
  private idleWaiters: Array<() => void> = [];

  constructor(
    private readonly write: (packed: string) => Promise<void>,
    private readonly maxInFlight = MAX_IN_FLIGHT,
  ) {}

  send(msg: unknown): void {
    this.queue.push(msg);
    this.pump();
  }

  /** Resolves once everything sent so far has been written. */
  idle(): Promise<void> {
    if (this.inFlight === 0 && this.queue.length === 0) return Promise.resolve();
    return new Promise((done) => this.idleWaiters.push(done));
  }

  private pump(): void {
    if (this.inFlight >= this.maxInFlight) return;
    if (this.queue.length === 0) {
      if (this.inFlight > 0) return;
      const w = this.idleWaiters;
      this.idleWaiters = [];
      for (const done of w) done();
      return;
    }
    const batch = this.queue;
    this.queue = [];
    this.inFlight++;
    void this.write(pack(batch)).catch(() => undefined).then(() => {
      this.inFlight--;
      this.pump();
    });
  }
}
