import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { parseEpub } from '../parse';

test('a truncated EPUB reports an actionable error', () => {
  const archive = zipSync({ mimetype: strToU8('application/epub+zip') });
  const truncated = archive.subarray(0, archive.length - 22);
  assert.throws(() => parseEpub(truncated), /EPUB may be incomplete or damaged.*Download it again/);
});
