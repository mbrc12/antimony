import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareDocumentFont } from '../font-snapshot';

test('replacement document waits for the pending selected font snapshot', async () => {
  let resolveFont!: (value: { stack: string; faces: string }) => void;
  let builtWith: string | null = null;
  const pendingFont = new Promise<{ stack: string; faces: string }>((resolve) => { resolveFont = resolve; });
  const building = prepareDocumentFont('B', () => pendingFont, (font) => {
    builtWith = font.id;
    return font;
  });

  await Promise.resolve();
  assert.equal(builtWith, null, 'the replacement is not constructed while font B is pending');
  resolveFont({ stack: 'Reader-B, serif', faces: 'face B' });
  const prepared = await building;
  assert.ok(prepared);
  assert.equal(builtWith, 'B');
  assert.equal(prepared.id, 'B');
  assert.match(prepared.value.stack, /Reader-B/);
});
