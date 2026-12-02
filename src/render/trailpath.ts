// Groups a batch of trail pieces into one path per run of the same car, so each trail pass is
// a single stroke. Pure (no canvas): the renderer passes Path2D, tests pass a recorder.
import type { SimEvent } from '../sim/types';

export interface PathLike {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
}

/** Builds a path per run of consecutive trail pieces of one car and hands it to `done`.
 *  Pieces that don't start where the previous one ended begin a new subpath. */
export function buildTrailPaths<P extends PathLike>(
  events: readonly SimEvent[], newPath: () => P, done: (car: number, path: P) => void,
): void {
  let path: P | null = null;
  let pathCar = -1;
  let px = NaN;
  let py = NaN;
  const flush = (): void => {
    if (path && pathCar >= 0) done(pathCar, path);
    path = null;
  };
  for (const e of events) {
    if (e.type !== 'trail') continue;
    if (e.car !== pathCar) { flush(); pathCar = e.car; }
    // A new path always starts with a moveTo: a lineTo on an empty path only moves the pen, so
    // the piece would not be drawn (that dropped the first piece of every batch on joiners).
    if (!path) {
      path = newPath();
      path.moveTo(e.x0, e.y0);
    } else if (Math.abs(e.x0 - px) > 1e-3 || Math.abs(e.y0 - py) > 1e-3) {
      path.moveTo(e.x0, e.y0);
    }
    path.lineTo(e.x1, e.y1);
    px = e.x1;
    py = e.y1;
  }
  flush();
}
