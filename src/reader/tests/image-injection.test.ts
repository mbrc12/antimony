import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { IMAGE_BATCH_TIMEOUT_MS, imageBatchScripts } from '../image-injection';

test('large image batches cross the bridge in bounded chunks and retain their bytes', async () => {
  const entries = [{ path: 'image.svg', dataUrl: 'data:image/svg+xml;base64,' + 'A'.repeat(200_000) }];
  const scripts = imageBatchScripts('doc:1', 'doc', entries);
  assert.ok(scripts.length > 3);
  assert.ok(scripts.every((script) => script.length < 50_000));
  const messages: unknown[] = [];
  let delivered: unknown;
  const context = {
    window: {
      __reader: { setImages: (value: unknown) => { delivered = value; return Promise.resolve(); } },
      ReactNativeWebView: { postMessage: (message: string) => messages.push(JSON.parse(message)) },
    },
    setTimeout,
    clearTimeout,
  };
  for (const script of scripts) runInNewContext(script, context);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(JSON.stringify(delivered), JSON.stringify(entries));
  assert.deepEqual(messages, [{ type: 'imagesApplied', batchId: 'doc:1', paths: ['image.svg'], documentId: 'doc' }]);
});

test('an expired batch cannot apply images after the host deadline', () => {
  const scripts = imageBatchScripts('doc:expired', 'doc', [{ path: 'image.png', dataUrl: 'data:image/png;base64,AA==' }]);
  const messages: { type: string }[] = [];
  let applied = false;
  const context = {
    window: {
      __reader: { setImages: () => { applied = true; return Promise.resolve(); } },
      ReactNativeWebView: { postMessage: (message: string) => messages.push(JSON.parse(message)) },
    },
    Date: { now: () => Date.now() + IMAGE_BATCH_TIMEOUT_MS + 1 },
    setTimeout,
    clearTimeout,
  };
  for (const script of scripts) runInNewContext(script, context);
  assert.equal(applied, false);
  assert.equal(messages[0]?.type, 'imagesFailed');
});

test('a missing batch buffer reports failure instead of acknowledging images', () => {
  const scripts = imageBatchScripts('doc:2', 'doc', [{ path: 'image.png', dataUrl: 'data:image/png;base64,AA==' }]);
  const messages: { type: string; batchId: string }[] = [];
  const context = {
    window: { ReactNativeWebView: { postMessage: (message: string) => messages.push(JSON.parse(message)) } },
    setTimeout,
    clearTimeout,
  };
  runInNewContext(scripts.at(-1)!, context);
  assert.equal(messages[0]?.type, 'imagesFailed');
  assert.equal(messages[0]?.batchId, 'doc:2');
});
