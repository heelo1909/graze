import { describe, expect, test } from 'vitest';
import { buildTrailPaths, type PathLike } from '../src/render/trailpath';
import type { SimEvent } from '../src/sim/types';

class Rec implements PathLike {
  cmds: string[] = [];
  moveTo(x: number, y: number): void { this.cmds.push(`M${x},${y}`); }
  lineTo(x: number, y: number): void { this.cmds.push(`L${x},${y}`); }
}

const piece = (car: number, x0: number, y0: number, x1: number, y1: number): SimEvent =>
  ({ type: 'trail', car, x0, y0, x1, y1 });

function build(events: SimEvent[]): Array<{ car: number; cmds: string[] }> {
  const out: Array<{ car: number; cmds: string[] }> = [];
  buildTrailPaths(events, () => new Rec(), (car, p) => out.push({ car, cmds: p.cmds }));
  return out;
}

describe('buildTrailPaths', () => {
  test('a batch of one piece draws that piece (starts with a moveTo)', () => {
    expect(build([piece(0, 10, 20, 13, 20)])).toEqual([{ car: 0, cmds: ['M10,20', 'L13,20'] }]);
  });

  test('every path starts with a moveTo, even when it begins where the last car ended', () => {
    const paths = build([piece(0, 0, 0, 3, 0), piece(1, 3, 0, 6, 0), piece(0, 6, 0, 9, 0)]);
    expect(paths.map((p) => p.cmds[0])).toEqual(['M0,0', 'M3,0', 'M6,0']);
  });

  test('connected pieces of one car form one subpath; a jump starts a new one', () => {
    const paths = build([piece(2, 0, 0, 2, 0), piece(2, 2, 0, 4, 1), piece(2, 50, 50, 52, 50)]);
    expect(paths).toEqual([{ car: 2, cmds: ['M0,0', 'L2,0', 'L4,1', 'M50,50', 'L52,50'] }]);
  });

  test('non-trail events are skipped without splitting a run', () => {
    const graze: SimEvent = { type: 'graze', car: 0, source: 1, x: 0, y: 0 } as SimEvent;
    const paths = build([piece(0, 0, 0, 2, 0), graze, piece(0, 2, 0, 4, 0)]);
    expect(paths).toEqual([{ car: 0, cmds: ['M0,0', 'L2,0', 'L4,0'] }]);
  });
});
