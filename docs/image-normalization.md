# Image pipeline

Books embed images as SVG (Alice: 42 illustrations + cover, vector, ink-on-transparent) or raster (JPEG/PNG/GIF/BMP/WebP). The reading surface is a WebView whose engine (WebKit) renders **all** of these natively — so the pipeline is deliberately small:

```
unzip → chapterBody embeds the chapter's image bytes as data URLs
      → the reading WebView decodes and lays out the images
      → separate raw cache files serve native previews such as covers
```

## What each piece does

- `src/images/plan.ts` (pure TS, Bun-testable): one plan item per manifest image — intrinsic dimensions (`viewBox` for SVG, header bytes for rasters via `dimensions.ts`), and the tintable flag.
- `src/images/import.ts`: `extractImages()` — byte-for-byte copy, idempotent (`status: 'cached'` skips existing files). SVG stays SVG; JPEG stays JPEG.
- `src/reader/content.ts`: embeds each chapter image in its original format. The WebView does not need permission to open local image files.
- In paginated mode, the reader scales tall illustrations to fit inside a page without stretching them.

## Tinting

- The reader's **Tint images** switch recolors images on display. It leaves the original files unchanged.
- White maps to the page background and black maps to the theme's `artTint` color. This reverses light and dark tones in dark themes.
- The filter applies to color and monochrome images. Transparency stays unchanged. The image planner's separate `tintable` flag still describes monochrome art for native previews.

## History

The first implementation rasterized SVG→PNG (2048 px cap) via a hidden
WebView because the reading path was going to be native React Native. The
WebView-rendering pivot made rasterization redundant for reading: raw
extraction is faster (file writes, no rasterization pass) and sharper
(vector at any size). The rasterizer code lives in git history — commit
`e8de002` — for the day a non-WebView surface needs it (library covers,
thumbnails, AI image inputs).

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
