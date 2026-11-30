import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { browserRuntime } from '../reading-runtime';
import { resolveGesture } from '../web-runtime/gesture';

const options = { pageDirection: 'horizontal' as const, documentId: '</script><!--', slideMs: 240, crossfadeMs: 220, boundaryDurationMs: 2000, boundaryIndicatorDelayFraction: 0.3, boundaryPauseMs: 120 };

test('browser module graph executes dependencies and escapes inline script terminators', () => {
  const dependency = { code: 'exports.value = 7;', dependencies: [] };
  const entry = {
    code: 'const dependency = require("./dependency"); exports.installReader = options => globalThis.result = [dependency.value, options.documentId];',
    dependencies: [['./dependency', dependency] as const],
  };
  const source = browserRuntime(entry)(options);
  assert.doesNotMatch(source, /<\/script|<!--/i);
  const context = { result: [] as unknown[] };
  runInNewContext(source, context);
  assert.deepEqual(Array.from(context.result), [7, options.documentId]);
});

test('a missing Metro transform produces an actionable error', () => {
  assert.throws(() => browserRuntime(undefined as never), /Restart the Expo server/);
});

test('gesture resolution distinguishes movement, direction, and cancellation', () => {
  const gesture = { page: 2, width: 400, delta: -100, cross: 0, velocity: -0.4, lastAt: 100, dragged: false };
  assert.equal(resolveGesture(gesture, false, 110, 4, 12).page, 3);
  assert.equal(resolveGesture(gesture, true, 110, 4, 12).page, 2);
  assert.equal(resolveGesture({ ...gesture, cross: 150 }, false, 110, 4, 12).page, 2);
});
