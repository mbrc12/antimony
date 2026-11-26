/**
 * Headless image-plan check.
 *
 * Usage: bun run scripts/plan-images.ts sample_books/<book>.epub
 *
 * ABSOLUTE RULE: only books in sample_books/.
 */
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { parseEpub } from '../src/epub/index';
import { buildImagePlan } from '../src/images/plan';
import { imageDimensions } from '../src/images/dimensions';
import { base64ToBytes, bytesToBase64 } from '../src/images/base64';

const file = process.argv[2];
if (!file || !file.endsWith('.epub')) {
  console.error('usage: bun run scripts/plan-images.ts sample_books/<book>.epub');
  process.exit(1);
}

const data = new Uint8Array(readFileSync(file));
const meta = parseEpub(data);
const files = unzipSync(data);
const plan = buildImagePlan(meta, files);

const byAction = { 'rasterize-svg': 0, 'pass-through': 0, convert: 0 } as Record<string, number>;
let tintable = 0;
for (const it of plan.items) {
  byAction[it.action] += 1;
  if (it.tintable) tintable += 1;
}

console.log(`book            : ${meta.titles[0]?.value ?? file}`);
console.log(`images planned  : ${plan.items.length}`);
console.log(
  `  rasterize-svg : ${byAction['rasterize-svg']}\n  pass-through  : ${byAction['pass-through']}\n  convert       : ${byAction['convert']}`,
);
console.log(`tintable        : ${tintable}`);
console.log(`warnings        : ${plan.warnings.length}`);
for (const w of plan.warnings) console.log(`  ! ${w}`);

console.log('\nitems:');
for (const it of plan.items.slice(0, 12)) {
  const dims = it.intrinsic ? `${it.intrinsic.width}×${it.intrinsic.height}` : '??';
  const raster = it.rasterWidth ? ` → raster ${it.rasterWidth}×${it.rasterHeight}` : '';
  console.log(
    `  ${it.id.padEnd(22)} ${it.action.padEnd(13)} ${dims.padEnd(11)}${raster}${it.tintable ? `  tintable(${it.tintSource})` : ''}`,
  );
}
if (plan.items.length > 12) console.log(`  … +${plan.items.length - 12} more`);

// cover detail — the one image every screen will show
const coverItem = meta.cover ? plan.items.find((i) => i.id === meta.cover?.id) : undefined;
if (coverItem) {
  console.log(`\ncover           : ${coverItem.zipPath}`);
  console.log(`  action        : ${coverItem.action}`);
  console.log(`  intrinsic     : ${coverItem.intrinsic?.width}×${coverItem.intrinsic?.height}`);
  if (coverItem.rasterWidth) console.log(`  raster target : ${coverItem.rasterWidth}×${coverItem.rasterHeight}`);
  console.log(`  tintable      : ${coverItem.tintable} (${coverItem.tintSource})`);
}

// ---- unit check: dimension parsers with synthetic headers
console.log('\n— dimension parser self-test —');
const png = new Uint8Array(24);
png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
png.set([0, 0, 0, 13], 8); // IHDR len
png.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
png.set([0, 0, 3, 32], 16); // width 800
png.set([0, 0, 2, 88], 20); // height 600
console.log('png 800x600      :', JSON.stringify(imageDimensions(png)));

const gif = new Uint8Array(10);
gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // "GIF89a"
gif.set([0x20, 0x01], 6); // 288
gif.set([0x10, 0x01], 8); // 272
console.log('gif 288x272      :', JSON.stringify(imageDimensions(gif)));

const jpg = new Uint8Array([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03,
]);
console.log('jpeg 800x600    :', JSON.stringify(imageDimensions(jpg)));

const bmp = new Uint8Array(26);
bmp.set([0x42, 0x4d]);
bmp.set([0x20, 0x01, 0, 0], 18); // 288
bmp.set([0x10, 0x01, 0, 0], 22); // 272
console.log('bmp 288x272     :', JSON.stringify(imageDimensions(bmp)));

// ---- base64 round-trip with binary data
const blob = new Uint8Array(300);
for (let i = 0; i < blob.length; i++) blob[i] = (i * 7 + 13) & 0xff;
const rt = base64ToBytes(bytesToBase64(blob));
let same = rt.length === blob.length;
for (let i = 0; same && i < blob.length; i++) same = rt[i] === blob[i];
console.log(`base64 round-trip: ${same ? 'ok' : 'FAILED'} (${blob.length} bytes)`);
