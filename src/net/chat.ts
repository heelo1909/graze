// Room chat, run by the host: cleans each message, limits each person to one per CHAT_GAP_S,
// and sends it to every joiner. No filter (the user's call). Shown via textContent only.
// No DOM access in src/net/.
import { TUNING } from '../config';
import type { ToJoiner } from './protocol';
import type { Link } from './transport';

export interface ChatLine { name: string; color: string; text: string }

/** Trimmed, single-line, at most CHAT_MAX characters; null if nothing is left. */
export function cleanChat(raw: string): string | null {
  const t = raw.replace(/\s+/g, ' ').trim().slice(0, TUNING.CHAT_MAX);
  return t === '' ? null : t;
}

export class ChatHub {
  private readonly cbs: Array<(c: ChatLine) => void> = [];
  private readonly lastAt = new Map<string, number>();

  constructor(
    private readonly link: Link,
    private readonly clock: () => number = () => Date.now() / 1000,
  ) {}

  onChat(cb: (c: ChatLine) => void): void {
    this.cbs.push(cb);
  }

  /** A message from `key` (a peer id, or 'host'); dropped if empty or too soon after their last. */
  post(key: string, name: string, color: string, raw: string): void {
    const text = cleanChat(raw);
    if (text === null) return;
    const now = this.clock();
    const last = this.lastAt.get(key);
    if (last !== undefined && now - last < TUNING.CHAT_GAP_S) return;
    this.lastAt.set(key, now);
    const line: ChatLine = { name, color, text };
    this.link.send({ t: 'chat', ...line } satisfies ToJoiner);
    for (const cb of this.cbs) cb(line);
  }
}
