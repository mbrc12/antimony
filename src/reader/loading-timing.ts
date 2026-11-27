/** Minimum time to keep the cover visible after it has had a chance to render. */
export function loadingWaitMs(
  startedAt: number,
  coverShownAt: number | undefined,
  now: number,
  minimumMs: number,
): number {
  const elapsed = now - startedAt;
  const coverElapsed = coverShownAt === undefined ? minimumMs : now - coverShownAt;
  return Math.max(0, minimumMs - elapsed, minimumMs - coverElapsed);
}
