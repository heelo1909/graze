import { expect, test } from 'vitest';
import { mergeTrails } from '../src/net/compact';
import type { SimEvent } from '../src/sim/types';

const tr = (car: number, x0: number, y0: number, x1: number, y1: number): SimEvent => ({ type: 'trail', car, x0, y0, x1, y1 });

test('straight runs of one car merge into one segment', () => {
  const out = mergeTrails([tr(0, 0, 0, 2, 0), tr(0, 2, 0, 4, 0), tr(0, 4, 0, 6, 0)]);
  expect(out).toEqual([tr(0, 0, 0, 6, 0)]);
});

test('a bend, a gap or another car starts a new segment; other events stay in place', () => {
  const crash: SimEvent = { type: 'crash', car: 1, cause: 'wall', by: null, x: 0, y: 0, tick: 3 };
  const evs = [tr(0, 0, 0, 2, 0), tr(0, 2, 0, 4, 1), tr(1, 9, 9, 10, 9), crash, tr(0, 5, 1, 6, 1)];
  expect(mergeTrails(evs)).toEqual(evs);
});
