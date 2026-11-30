import type { ImageBatchEntry } from './image-batch';

const CHUNK_CHARS = 48_000;
export const IMAGE_BATCH_TIMEOUT_MS = 15_000;

/** Split image data into scripts small enough for the WebView injection bridge. */
export function imageBatchScripts(
  batchId: string,
  documentId: string,
  entries: readonly ImageBatchEntry[],
): string[] {
  const payload = JSON.stringify(entries);
  const expiresAt = Date.now() + IMAGE_BATCH_TIMEOUT_MS;
  const key = JSON.stringify(batchId);
  const document = JSON.stringify(documentId);
  const paths = JSON.stringify(entries.map(({ path }) => path));
  const scripts = [
    `window.__readerImageChunks=window.__readerImageChunks||{};window.__readerImageChunks[${key}]=[];true;`,
  ];
  for (let offset = 0; offset < payload.length; offset += CHUNK_CHARS) {
    const chunk = JSON.stringify(payload.slice(offset, offset + CHUNK_CHARS));
    scripts.push(`window.__readerImageChunks[${key}].push(${chunk});true;`);
  }
  scripts.push(`
    (function() {
      var paths = ${paths};
      try {
        var chunks = window.__readerImageChunks && window.__readerImageChunks[${key}];
        if (!chunks) throw new Error('Reader image batch is unavailable');
        delete window.__readerImageChunks[${key}];
        if (Date.now() > ${expiresAt}) throw new Error('Reader image batch expired');
        var entries = JSON.parse(chunks.join(''));
        if (!window.__reader || typeof window.__reader.setImages !== 'function') throw new Error('Reader image API is unavailable');
        var timer;
        var deadline = new Promise(function(resolve) { timer = setTimeout(resolve, 750); });
        Promise.race([window.__reader.setImages(entries), deadline]).then(function() {
          clearTimeout(timer);
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'imagesApplied', batchId: ${key}, paths: paths, documentId: ${document} }));
        }, function(error) {
          clearTimeout(timer);
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'imagesFailed', batchId: ${key}, paths: paths, error: String(error), documentId: ${document} }));
        });
      } catch (error) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'imagesFailed', batchId: ${key}, paths: paths, error: String(error), documentId: ${document} }));
      }
    })(); true;
  `);
  return scripts;
}
