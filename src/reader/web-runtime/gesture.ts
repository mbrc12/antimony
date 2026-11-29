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
  const crossAxis = Math.abs(gesture.cross) > Math.abs(gesture.delta) && Math.abs(gesture.cross) > touchSlop;
  const age = Math.max(0, now - gesture.lastAt);
  const momentum = clamp(-gesture.velocity * Math.max(0, 1 - age / 100) * gesture.width * 0.35,
    -gesture.width * 0.6, gesture.width * 0.6);
  const travel = -gesture.delta + momentum;
  const turns = !cancelled && !crossAxis && (Math.abs(travel) >= gesture.width * 0.2 || Math.abs(gesture.delta) >= gesture.width * 0.25);
  return {
    page: clamp(gesture.page + (turns ? (travel > 0 ? 1 : -1) : 0), 1, pageCount),
    suppressClick: gesture.dragged || turns || Math.hypot(gesture.delta, gesture.cross) > touchSlop,
  };
}
