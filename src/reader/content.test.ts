import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookMeta } from '@/epub/types';
import { inlineChapterImages } from './content';

const meta = {
  spine: [{ path: 'epub/text/imprint.xhtml' }],
  manifest: {
    logo: { path: 'epub/images/logo.png', mediaType: 'image/png' },
    logo2: { path: 'epub/images/logo-2x.png', mediaType: 'image/png' },
  },
} as unknown as BookMeta;
const files = {
  'epub/images/logo.png': new Uint8Array([1, 2, 3]),
  'epub/images/logo-2x.png': new Uint8Array([4, 5, 6]),
};

test('inlines src and every responsive srcset candidate', () => {
  const text = `<img srcset="../images/logo-2x.png 2x, ../images/logo.png 1x" src="../images/logo.png" alt="logo"/>`;
  const result = inlineChapterImages({ text, meta, files, spineIndex: 0 });
  assert.match(result, /src="data:image\/png;base64,AQID"/);
  assert.match(result, /srcset="data:image\/png;base64,BAUG 2x, data:image\/png;base64,AQID 1x"/);
  assert.match(result, /alt="logo"/);
});

test('leaves existing data srcset intact and does not rewrite data-src', () => {
  const text = `<img data-src="../images/logo.png" srcset="data:image/png;base64,AQID 1x" src="../images/logo.png"/>`;
  const result = inlineChapterImages({ text, meta, files, spineIndex: 0 });
  assert.match(result, /data-src="\.\.\/images\/logo.png"/);
  assert.match(result, /srcset="data:image\/png;base64,AQID 1x"/);
  assert.match(result, / src="data:image\/png;base64,AQID"/);
});
