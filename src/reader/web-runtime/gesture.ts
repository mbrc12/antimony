export interface GestureOutcome {
  page: number;
  suppressClick: boolean;
}

/** Resolve a completed touch independently of any browser or host bridge. */
export function resolveGesture(
  gesture: { page: number; width: number; delta: number; cross: number; velocity: number; lastAt: number; dragged: boolean },
  cancelled: boolean,
  now: number,
  pageCount: number,
  touchSlop: number,
): GestureOutcome {
  const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
  const primaryDistance = Math.abs(gesture.delta);
  const crossDistance = Math.abs(gesture.cross);
  const crossAxis = crossDistance > primaryDistance && crossDistance > touchSlop;
  const age = Math.max(0, now - gesture.lastAt);
  const momentumDecay = Math.max(0, 1 - age / 100);
  const momentum = clamp(
    -gesture.velocity * momentumDecay * gesture.width * 0.35,
    -gesture.width * 0.6,
    gesture.width * 0.6,
  );
  const travel = -gesture.delta + momentum;
  const crossesTurnThreshold = Math.abs(travel) >= gesture.width * 0.2
    || primaryDistance >= gesture.width * 0.25;
  const turns = !cancelled && !crossAxis && crossesTurnThreshold;
  const nextPage = gesture.page + (turns ? (travel > 0 ? 1 : -1) : 0);

  return {
    page: clamp(nextPage, 1, pageCount),
    suppressClick: gesture.dragged || turns || Math.hypot(gesture.delta, gesture.cross) > touchSlop,
  };
}
