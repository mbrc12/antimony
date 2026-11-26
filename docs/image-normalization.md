# Image normalization (approved plan)

Books embed images as SVG (Alice: 42 illustrations + cover, vector, ink-on-transparent) or raster (JPEG/PNG/GIF/BMP/WebP). The reader sees exactly one thing: **a cached PNG-or-original file with known intrinsic dimensions and a tintable flag**. All normalization happens at book import, never at render time.

## Approved decisions

- **Raster sources pass through untouched** (JPEG stays JPEG). Only SVG is rasterized, and BMP/WebP are converted (no fixtures yet; code path exists). Uniformity comes from the cache abstraction, not the byte format — re-encoding JPEG→PNG doubles size for no benefit.
- **Rasterization cap: longest edge 2048 px.** Covers phone screens at 3×; re-rasterize from source if a future device needs more.
- **No color baked at import.** SVG art renders as-is (ink-black-on-transparent stays that way); theme ink is applied at display time via `expo-image` `tintColor` — which recolors black-on-transparent art exactly. One PNG serves light and dark themes.
- **Tinting is opt-in, never a guess that can corrupt art.** `tintable: true` requires either an explicit marker (`epub:type="se:image.color-depth.black-on-transparent"` on the `<img>` in a chapter) or a conservative scan of the SVG itself (no gradients, no non-black fill/stroke/color values, has `<path>`). Color art and raster images are never tintable.

## Pipeline (import time)

1. Unzip the book; collect every manifest item with an `image/*` media type.
2. Plan each item (`src/images/plan.ts`, pure TS, testable in Bun):
   - `rasterize-svg`: parse `viewBox` (fallback `width`/`height` attrs) → intrinsic dims; scale to the 2048 cap.
   - `pass-through`: PNG/JPEG/GIF — read intrinsic dims from headers (`src/images/dimensions.ts`, pure TS, no deps).
   - `convert`: BMP/WebP → canvas → PNG.
3. Write to `<app cache>/images/<bookId>/<name>` (`src/images/import.ts`), skipping files that already exist (`status: 'cached'`, so re-open is instant).
4. Rasterize SVG via a hidden WebView (`src/images/rasterizer.tsx`): inline SVG → `<img>` → `<canvas>` → `toDataURL('image/png')` → `postMessage` → base64 decode (`src/images/base64.ts`, pure TS) → write. Serialized, one image at a time. `react-native-webview` is bundled in Expo Go — this is the only rasterizer available there (Skia isn't).
5. Layout always knows image heights *before* render: intrinsic dims are recorded in the import report, which the future content model will consume for pagination math.

## Failure policy

A single bad image never kills an import: `status: 'failed'` + error in the report; the reader shows a placeholder with the correct aspect ratio (from `viewBox` when known). All warnings are surfaced like `BookMeta.warnings`.

## Book cache identity

`bookId` = djb2 hash of the EPUB identifier (falls back to OPF path). Cache lives under `Paths.cache`, so the OS may reclaim it — import is idempotent and re-runs cheaply for pass-through items.

## Verification

- `bun run scripts/plan-images.ts sample_books/alice-in-wonderland.epub` — planner + dimension parser against the fixture (Alice is all-SVG, so raster dims are computed; a synthetic-header unit test covers the raster parsers).
- On-device: the debug screen runs `materializeImages` after parsing and prints the report (written/cached/failed counts, tintable count, failures).
- Typecheck: `bunx tsc --noEmit`.

## Known risks (watch on first device run)

- 1–2 MB SVG payloads through `injectJavaScript` — may be slow per image; if it hurts, switch to per-batch HTML replacement instead of per-image injection.
- WebKit canvas SVG quirks (rare, EPUB forbids external refs so images are self-contained).
