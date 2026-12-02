// ServerLink: the room server's side of the Link interface, over WebSocket-like sockets.
import { describe, expect, test } from 'vitest';
import { TUNING } from '../src/config';
import { ServerLink, type ServerSocket } from '../src/net/server-link';

class FakeSock implements ServerSocket {
  sent: string[] = [];
  closed = false;
  send(data: string): void { this.sent.push(data); }
  close(): void { this.closed = true; }
}

function setup() {
  const link = new ServerLink('KQZT');
  const log: string[] = [];
  link.onJoin((p) => log.push(`join ${p}`));
  link.onLeave((p) => log.push(`leave ${p}`));
  link.onMessage((p, m) => log.push(`msg ${p} ${JSON.stringify(m)}`));
  return { link, log };
}

describe('ServerLink', () => {
  test('join, message and leave reach the host', () => {
    const { link, log } = setup();
    expect(link.isHost).toBe(true);
    expect(link.code).toBe('KQZT');
    const a = link.add(new FakeSock());
    link.receive(a, '{"t":"hello","name":"Ann"}');
    link.drop(a);
    link.drop(a); // twice is harmless
    expect(log).toEqual([`join ${a}`, `msg ${a} {"t":"hello","name":"Ann"}`, `leave ${a}`]);
    expect(link.size).toBe(0);
  });

  test('broadcast sends one string to all; send(to) reaches one', () => {
    const { link } = setup();
    const s1 = new FakeSock();
    const s2 = new FakeSock();
    const a = link.add(s1);
    link.add(s2);
    link.send({ t: 'pong', id: 1 });
    link.send({ t: 'pong', id: 2 }, a);
    expect(s1.sent).toEqual(['{"t":"pong","id":1}', '{"t":"pong","id":2}']);
    expect(s2.sent).toEqual(['{"t":"pong","id":1}']);
    expect(link.size).toBe(2);
  });

  test('kick closes the socket and skips onLeave', () => {
    const { link, log } = setup();
    const s = new FakeSock();
    const a = link.add(s);
    link.kick(a);
    link.drop(a); // the socket's close event arrives later
    expect(s.closed).toBe(true);
    expect(log).toEqual([`join ${a}`]);
    expect(link.size).toBe(0);
  });

  test('drops bad frames', () => {
    const { link, log } = setup();
    const a = link.add(new FakeSock());
    link.receive(a, 'not json');
    link.receive(a, JSON.stringify({ t: 'chat', text: 'x'.repeat(TUNING.NET_SERVER_MAX_FRAME) }));
    link.receive('nobody', '{"t":"ping","id":1}');
    expect(log).toEqual([`join ${a}`]);
  });

  test('close closes every socket', () => {
    const { link } = setup();
    const s1 = new FakeSock();
    const s2 = new FakeSock();
    link.add(s1);
    link.add(s2);
    link.close();
    expect([s1.closed, s2.closed]).toEqual([true, true]);
    expect(link.size).toBe(0);
  });
});
