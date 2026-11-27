/**
 * Database writes run one at a time: SQLite rejects a transaction that starts
 * inside another, and progress saves arrive continuously while reading.
 */
let queue: Promise<unknown> = Promise.resolve();

export function serializeWrite<T>(work: () => Promise<T>): Promise<T> {
  const run = () => work();
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}
