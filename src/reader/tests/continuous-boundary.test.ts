import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ContinuousBoundaryController, type BoundaryTouch } from '../web-runtime/continuous-boundary';

const controller = (durationMs = 200, pauseMs = 120) => new ContinuousBoundaryController({ durationMs, pauseMs });
const input = (y: number, timeMs: number, scrollTop = 0, maxScroll = 100, extra: Partial<BoundaryTouch> = {}): BoundaryTouch => ({
  x: 10, y, scrollTop, maxScroll, timeMs, ...extra,
});

test('progress charges elapsed time during continuous outward dragging', () => {
  const c = controller();
  c.begin(input(0, 0));
  c.update(input(5, 40));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 0.2 });
  c.update(input(10, 2040));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 0.2 });
  c.update(input(15, 2080));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 0.4 });
});

test('completes at 200 milliseconds before release, once only', () => {
  const c = controller();
  c.begin(input(0, 0));
  for (let time = 40; time < 200; time += 40) c.update(input(time / 40, time));
  assert.equal(c.takeCompleted(), null);
  c.update(input(5, 200));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 1 });
  assert.equal(c.takeCompleted(), 'previous');
  assert.equal(c.takeCompleted(), null);
  c.update(input(4, 2200));
  assert.equal(c.takeCompleted(), null);
  c.end();
});

test('charges next direction at bottom', () => {
  const c = controller(200);
  c.begin(input(100, 0, 100, 100));
  c.update(input(90, 100, 100, 100));
  assert.deepEqual(c.progress(), { direction: 'next', fraction: 0.5 });
  c.update(input(80, 200, 100, 100));
  assert.equal(c.takeCompleted(), 'next');
});

test('reversal cancels the entire touch', () => {
  const c = controller(200);
  c.begin(input(0, 0)); c.update(input(1, 100));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 0.5 });
  c.update(input(-1, 150));
  assert.equal(c.progress(), null);
  c.update(input(0, 200));
  assert.equal(c.progress(), null, 'continuing the same touch cannot rearm the boundary');
  c.begin(input(0, 200)); c.update(input(1, 250));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 0.25 });
});

test('a completed gesture still cancels on immediate reversal in either direction', () => {
  for (const direction of [-1, 1] as const) {
    const c = controller(200);
    const edge = direction === 1 ? 0 : 100;
    c.begin(input(0, 0, edge));
    c.update(input(direction * 5, 100, edge));
    c.update(input(direction * 10, 200, edge));
    assert.equal(c.takeCompleted(), direction === 1 ? 'previous' : 'next');
    c.update(input(direction * 20, 250, edge));
    c.update(input(direction * 19, 260, edge));
    assert.equal(c.progress(), null, 'even a small reversal after further outward movement cancels');
    assert.equal(c.takeCompleted(), null);
  }
});

test('counts same-touch boundary arrival only by the resisted fraction', () => {
  const c = controller(100);
  c.begin(input(100, 0, 55));
  c.update(input(50, 100, 100)); // 50px finger travel; only 5px is beyond the 45px scroll.
  assert.deepEqual(c.progress(), { direction: 'next', fraction: 0.1 });
  c.update(input(40, 200, 100, 100));
  assert.deepEqual(c.progress(), { direction: 'next', fraction: 1 });
});

test('same coordinates do not charge time; a pause longer than pauseMs is excluded', () => {
  const c = controller(1000);
  c.begin(input(0, 0)); c.update(input(1, 100));
  c.update(input(1, 1000));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 0.1 });
  c.update(input(2, 1100));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 0.2 });
  assert.equal(c.takeCompleted(), null);
});

test('invalid and non-monotonic updates reset state without completion', () => {
  for (const extra of [{ touchCount: 2 }, { selecting: true }, { horizontal: true }, { programmatic: true }, { momentum: true }, { resized: true }]) {
    const c = controller(1);
    c.begin(input(0, 0)); c.update(input(1, 10, 0, 100, extra));
    assert.equal(c.progress(), null);
    assert.equal(c.takeCompleted(), null);
  }
  const c = controller(1);
  c.begin(input(0, 10)); c.update(input(1, 9));
  assert.equal(c.takeCompleted(), null);
});

test('identical updates preserve progress; end and cancel reset without emission', () => {
  const c = controller(200);
  c.begin(input(0, 0)); c.update(input(1, 100)); c.update(input(1, 100));
  assert.deepEqual(c.progress(), { direction: 'previous', fraction: 0.5 });
  c.end();
  assert.equal(c.progress(), null);
  c.begin(input(0, 200)); c.update(input(1, 300)); c.cancel();
  assert.equal(c.takeCompleted(), null);
});
