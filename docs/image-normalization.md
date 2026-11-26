# Image pipeline

Books embed images as SVG (Alice: 42 illustrations + cover, vector, ink-on-transparent) or raster (JPEG/PNG/GIF/BMP/WebP). The reading surface is a WebView whose engine (WebKit) renders **all** of these natively — so the pipeline is deliberately small:

```
unzip → buildImagePlan (dims + tintable flags)
      → extractImages (raw byte copy to <cache>/images/<bookId>/)
      → reading WebView loads them via <img src> + baseUrl = the cache dir
```

## What each piece does

- `src/images/plan.ts` (pure TS, Bun-testable): one plan item per manifest image — intrinsic dimensions (`viewBox` for SVG, header bytes for rasters via `dimensions.ts`), and the tintable flag.
- `src/images/import.ts`: `extractImages()` — byte-for-byte copy, idempotent (`status: 'cached'` skips existing files). SVG stays SVG; JPEG stays JPEG.
- `src/reader/content.ts`: rewrites chapter `<img src>` to the cache file names.

## Tint policy (unchanged from the approved plan)

Never baked at import. `tintable: true` requires either an explicit marker
(`epub:type="se:image.color-depth.black-on-transparent"` on an `<img>`) or a
conservative SVG scan (no `<image>`, no `<style>`, no gradients, has
`<path>`). Color art, covers with embedded JPEGs, and raster images are
never tintable. The flag is recorded per image in the extraction report and
is the hook for theme-ink recoloring later (CSS inside the WebView).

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
- On-device: the `/debug/epub` screen reuses the reader's exact pipeline
  (`useSampleBook`) and prints the extraction report + cover sample.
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
