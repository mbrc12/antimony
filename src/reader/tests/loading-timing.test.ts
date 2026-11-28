import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadingWaitMs } from '../loading-timing';

test('keeps the cover visible for the minimum after it is shown', () => {
  assert.equal(loadingWaitMs(0, 700, 900, 450), 250);
});

test('honors both total loading time and minimum cover display time', () => {
  assert.equal(loadingWaitMs(0, 200, 300, 450), 350);
});

test('uses total loading time when no cover exists', () => {
  assert.equal(loadingWaitMs(0, undefined, 300, 450), 150);
});

test('does not delay after both minimums have elapsed', () => {
  assert.equal(loadingWaitMs(0, 100, 700, 450), 0);
});
