import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readingRuntime } from '../src/reader/reading-runtime';

if (process.platform !== 'darwin') {
  throw new Error('The real-WebKit reader check requires macOS WKWebView.');
}

const paragraphs = Array.from({ length: 67 }, (_, index) => `<p>${String.fromCharCode(65 + index % 26)}</p>`).join('');
const runtime = readingRuntime({ readingMode: 'continuous', pageDirection: 'horizontal', pageTransition: 'instant' }, 'webkit-roundtrip');
const html = `<!doctype html>
<html data-reading-mode="continuous" data-page-direction="horizontal" data-page-transition="instant">
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; }
  body { padding: 12px 0 0; font: 20px/28px serif; }
  #reader-scroll, #reader-content, body { height: auto; overflow: visible; }
  #reader-content p { margin: 0; }
  #reader-content img { display: block; width: 160px; height: 400px; margin: 0 auto; }
</style>
<style id="reader-font"></style>
</head>
<body>
<div id="reader-scroll"><div id="reader-content"><section data-chapter="1">
${paragraphs}<p id="target">Z</p>
<img id="image" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22160%22 height=%22400%22/%3E">
</section></div></div>
<script>window.ReactNativeWebView={messages:[],postMessage(value){this.messages.push(JSON.parse(value))}};</script>
<script>${runtime}</script>
</body></html>`;

const directory = await mkdtemp(join(tmpdir(), 'antimony-reader-webkit-'));
try {
  const fixturePath = join(directory, 'reader.html');
  await writeFile(fixturePath, html);
  const harnessPath = fileURLToPath(new URL('./reader-webkit-harness.swift', import.meta.url));
  const result = spawnSync('swift', [harnessPath, fixturePath], {
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `WKWebView harness exited ${result.status}:\n${result.stderr}`);
  const report = JSON.parse(result.stdout) as {
    restore: {
      innerHeight: number;
      contentHeight: number;
      textFirst: number;
      textRepeat: number;
      textPadding: number;
      textPaddingRepeat: number;
      imageFirst: number;
      imageRepeat: number;
      imagePadding: number;
      imagePaddingRepeat: number;
    };
    location: {
      type: string;
      location?: { kind: string; imagePosition?: number };
      visibleEnd?: number;
      visibleEndChapter?: number;
    };
  };
  const { restore, location } = report;
  assert.equal(restore.innerHeight, 300, 'WKWebView uses the 300px visible frame');
  assert.ok(restore.contentHeight > restore.innerHeight * 5, 'reader-scroll is the whole tall book');
  assert.equal(restore.textRepeat, restore.textFirst, 'text restore is idempotent');
  assert.equal(restore.textPadding, restore.textFirst + 12, 'text follows a 12px padding change once');
  assert.equal(restore.textPaddingRepeat, restore.textPadding, 'text restore stays stable after padding changes');
  assert.equal(restore.imageRepeat, restore.imageFirst, 'image restore is idempotent');
  assert.equal(restore.imagePadding, restore.imageFirst + 12, 'image follows a 12px padding change once');
  assert.equal(restore.imagePaddingRepeat, restore.imagePadding, 'image restore stays stable after padding changes');
  assert.equal(location.type, 'location');
  assert.equal(location.location?.kind, 'image', 'logical reading progress remains image-based');
  assert.ok((location.location?.imagePosition ?? 0) > 0, 'WebKit reports the visible image fraction');
  assert.equal(location.visibleEndChapter, 1);
  assert.ok((location.visibleEnd ?? 0) > 0, 'AI visible text end reaches the preceding text insertion point');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await rm(directory, { recursive: true, force: true });
}
