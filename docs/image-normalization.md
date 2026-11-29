# Image pipeline

- The reader reserves image space in the book HTML without embedding image bytes.
- The reading WebView reports visible pending images immediately after placement and when visibility changes. The delivery queue prioritizes them, then prefetches the current or pending chapter and its neighbors in bounded batches.
- A spinner occupies each reserved image box until the image loads, fails, or is unavailable. A batch acknowledgment alone does not indicate that the image has loaded.
- At startup, the loading screen gives the initial chapter's images a bounded time to decode.
- For SVG illustrations, the reader uses cached PNGs when available and converts uncached SVGs before opening the book. Books without uncached SVGs do not wait for the conversion WebView.

## What each piece does

- `src/images/plan.ts` (pure TS, Bun-testable): one plan item per manifest image — intrinsic dimensions (`viewBox` for SVG, header bytes for rasters via `dimensions.ts`), and the tintable flag.
- `src/images/import.ts`: `extractImages()` — byte-for-byte copy, idempotent (`status: 'cached'` skips existing files). SVG stays SVG; JPEG stays JPEG.
- `src/reader/book-html.ts` reserves image dimensions. `src/reader/image-batch.ts` sends images as data URLs, so the WebView does not need permission to open local image files.
- In paginated mode, the reader scales tall illustrations to fit inside a page without stretching them.

## Tinting

- The reader's **Tint images** switch recolors images on display. It leaves the original files unchanged.
- White maps to the page background and black maps to the theme's `artTint` color. This reverses light and dark tones in dark themes.
- The filter applies to color and monochrome images. Transparency stays unchanged. The image planner's separate `tintable` flag still describes monochrome art for native previews.

## History

The reader originally loaded raw SVGs into WebKit directly. It now uses a hidden WebView and a persistent PNG cache to avoid drawing complex vectors during reading. If conversion fails, the reader can still use the original SVG.

## Verification

- `bun run scripts/plan-images.ts sample_books/alice-in-wonderland.epub` —
  planner + dimension-parser self-tests (synthetic headers).
- On-device: `/debug/epub` prints the extraction report and renders a cover from the native cache. Use the reader to check illustrations in both reading modes.
- Typecheck: `bunx tsc --noEmit`.

**Testing rule (absolute): only books in `sample_books/` are ever run through the pipeline.**

## Known gaps

- Raster `convert` (BMP/WebP → canvas) never shipped — WebKit renders BMP;
  WebP support depends on the OS version. No fixture exercises either.
- Stale entries from the old rasterized cache (`<stem>.png`) coexist with
  raw names in the same cache dir; harmless (OS-purgeable), sweep at import
  if it ever matters.
- Fixed-layout EPUBs, `aside`/endnotes, inline SVG in content files: open
  items from the reader plan, none affect this pipeline.
