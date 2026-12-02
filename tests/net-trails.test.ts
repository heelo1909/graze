// Joiners must receive every trail piece the host laid: missing pieces show up as small holes
// (dotted lines) in the joiner's trail layer.
import { describe, expect, test } from 'vitest';
import { LoopbackHub } from '../src/net/loopback';
import { HostSession } from '../src/net/host';
import { ClientSession } from '../src/net/client';
import { DT } from '../src/config';
import type { SimEvent } from '../src/sim/types';

type Trail = Extract<SimEvent, { type: 'trail' }>;
const isTrail = (e: SimEvent): e is Trail => e.type === 'trail';

/** Total trail length per car. */
function lengths(events: Trail[], cars: number): number[] {
  const out = new Array<number>(cars).fill(0);
  for (const e of events) out[e.car]! += Math.hypot(e.x1 - e.x0, e.y1 - e.y0);
  return out;
}

describe('joiner trails', () => {
  test('a joiner draws as much trail as the host laid, for every car', async () => {
    const hub = new LoopbackHub();
    const hostLink = await hub.transport().createRoom();
    const host = new HostSession(hostLink, 'host');
    let now = 0;
    const client = new ClientSession(await hub.transport().joinRoom(hostLink.code), 'j', () => now);
    hub.flush();
    host.start(11);
    hub.flush();
    const hostTrail: Trail[] = [];
    const joinTrail: Trail[] = [];
    const round = host.match!.round;
    for (let i = 0; i < 60 * 8 && host.match!.round === round && host.match!.phase !== 'roundEnd'; i++) {
      now = (i + 1) * DT;
      hostTrail.push(...host.step(i % 90 < 30 ? 1 : 0).filter(isTrail));
      hub.flush();
      client.stepLocal(0);
      joinTrail.push(...client.takeEvents(now).filter(isTrail));
    }
    hub.flush();
    joinTrail.push(...client.takeEvents(Infinity).filter(isTrail));
    const n = host.match!.world.cars.length;
    const h = lengths(hostTrail, n);
    const j = lengths(joinTrail, n);
    for (let c = 0; c < n; c++) expect(j[c]).toBeCloseTo(h[c]!, 0);
  });
});
