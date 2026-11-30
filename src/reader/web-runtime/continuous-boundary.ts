export type BoundaryDirection = 'previous' | 'next';

export interface BoundaryTouch {
  x: number;
  y: number;
  scrollTop: number;
  maxScroll: number;
  timeMs: number;
  touchCount?: number;
  selecting?: boolean;
  horizontal?: boolean;
  programmatic?: boolean;
  momentum?: boolean;
  resized?: boolean;
}

export interface BoundaryOptions {
  durationMs: number;
  pauseMs?: number;
  edgeTolerance?: number;
}

export interface BoundaryProgress {
  direction: BoundaryDirection;
  fraction: number;
}

interface ActiveTouch {
  x: number;
  y: number;
  scrollTop: number;
  timeMs: number;
  direction: BoundaryDirection | null;
  elapsedMs: number;
  completed: BoundaryDirection | null;
  completionTaken: boolean;
}

/** Tracks outward dragging time at a chapter edge without DOM dependencies. */
export class ContinuousBoundaryController {
  private active: ActiveTouch | null = null;
  private readonly durationMs: number;
  private readonly pauseMs: number;
  private readonly edgeTolerance: number;

  constructor(options: BoundaryOptions) {
    this.durationMs = options.durationMs;
    this.pauseMs = options.pauseMs ?? 120;
    this.edgeTolerance = options.edgeTolerance ?? 1;
  }

  begin(input: BoundaryTouch): void {
    this.active = this.valid(input) ? {
      x: input.x, y: input.y, scrollTop: input.scrollTop, timeMs: input.timeMs,
      direction: null, elapsedMs: 0, completed: null, completionTaken: false,
    } : null;
  }

  update(input: BoundaryTouch): void {
    const touch = this.active;
    if (!touch) return;
    if (!this.valid(input) || input.timeMs < touch.timeMs) { this.active = null; return; }
    const dx = input.x - touch.x;
    const dy = input.y - touch.y;
    if ((touch.direction === 'previous' && dy < 0) || (touch.direction === 'next' && dy > 0)) {
      this.active = null;
      return;
    }
    if (touch.completed || touch.completionTaken) {
      touch.x = input.x;
      touch.y = input.y;
      touch.scrollTop = input.scrollTop;
      touch.timeMs = input.timeMs;
      return;
    }
    if (dx === 0 && dy === 0) {
      touch.timeMs = input.timeMs;
      touch.scrollTop = input.scrollTop;
      return;
    }

    const boundary = this.boundary(input.scrollTop, input.maxScroll);
    const reachedBoundary = this.crossedBoundary(touch.scrollTop, input.scrollTop, input.maxScroll);
    if (Math.abs(dx) > Math.abs(dy)) {
      this.active = null;
      return;
    }

    let direction: BoundaryDirection | null = null;
    if (input.maxScroll <= this.edgeTolerance) {
      direction = dy > 0 ? 'previous' : dy < 0 ? 'next' : null;
    } else {
      if (boundary === 'top' || reachedBoundary === 'top') direction = 'previous';
      if (boundary === 'bottom' || reachedBoundary === 'bottom') direction = 'next';
    }
    const outward = direction === 'previous' ? dy > 0 : direction === 'next' ? dy < 0 : false;
    if (!direction || !outward || (touch.direction && touch.direction !== direction)) {
      touch.direction = null;
      touch.elapsedMs = 0;
    } else {
      touch.direction = direction;
      let movementFraction = 1;
      if (reachedBoundary) {
        const consumed = reachedBoundary === 'bottom'
          ? Math.max(0, input.scrollTop - touch.scrollTop)
          : Math.max(0, touch.scrollTop - input.scrollTop);
        movementFraction = Math.min(1, Math.max(0, (Math.abs(dy) - consumed) / Math.abs(dy)));
      }
      if (movementFraction > 0) {
        const interval = input.timeMs - touch.timeMs;
        const gap = interval <= this.pauseMs ? interval : 0;
        touch.elapsedMs += gap * movementFraction;
      }
    }

    touch.x = input.x;
    touch.y = input.y;
    touch.scrollTop = input.scrollTop;
    touch.timeMs = input.timeMs;
    if (touch.direction && touch.elapsedMs >= this.durationMs) touch.completed = touch.direction;
  }

  progress(): BoundaryProgress | null {
    const touch = this.active;
    if (!touch?.direction || touch.elapsedMs <= 0) return null;
    return { direction: touch.direction, fraction: Math.min(1, touch.elapsedMs / this.durationMs) };
  }

  /** Takes a completed direction once; later updates cannot complete this touch again. */
  takeCompleted(): BoundaryDirection | null {
    const touch = this.active;
    if (!touch) return null;
    const completed = touch.completed;
    if (completed) touch.completionTaken = true;
    touch.completed = null;
    return completed;
  }

  /** Ends the touch and resets state without emitting a transition. */
  end(): void { this.active = null; }
  cancel(): void { this.active = null; }

  private valid(input: BoundaryTouch): boolean {
    return Number.isFinite(input.x) && Number.isFinite(input.y)
      && Number.isFinite(input.scrollTop) && Number.isFinite(input.maxScroll)
      && Number.isFinite(input.timeMs) && input.maxScroll >= 0
      && (input.touchCount ?? 1) === 1 && !input.selecting && !input.horizontal
      && !input.programmatic && !input.momentum && !input.resized;
  }

  private boundary(top: number, max: number): 'top' | 'bottom' | null {
    if (max <= this.edgeTolerance) return 'top';
    if (top <= this.edgeTolerance) return 'top';
    if (top >= max - this.edgeTolerance) return 'bottom';
    return null;
  }

  private crossedBoundary(from: number, to: number, max: number): 'top' | 'bottom' | null {
    if (max <= this.edgeTolerance) return null;
    if (from > this.edgeTolerance && to <= this.edgeTolerance) return 'top';
    if (from < max - this.edgeTolerance && to >= max - this.edgeTolerance) return 'bottom';
    return null;
  }
}
