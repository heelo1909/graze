// Deadline for a network step, so a blocked room server or peer can never leave
// the player stuck on "Connecting…". No DOM access in src/net/.

/** Settles like `p`, or rejects with `onTimeout()` after `ms` (which also lets the caller tear down). */
export function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      reject(onTimeout());
    }, ms);
    p.then(
      (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); },
      (e: unknown) => { if (done) return; done = true; clearTimeout(timer); reject(e); },
    );
  });
}
