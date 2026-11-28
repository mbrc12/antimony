# Logical reading locations

- A logical location is chapter-local and independent of continuous or paged presentation.
- Text locations use the chapter's digest character offset.
- Image locations identify an image element in its chapter, not an asset path. Use its usable element `id`; otherwise use its zero-based image-element ordinal. Store position within the image as a normalized value from `0` to `1`.
- `src/library/reading-progress.ts` defines the shared `LogicalLocation` union and validation.
- `reading_progress` is the sole canonical row per book. `location_kind` discriminates text and image values; image-only columns hold the image element identity and within-image position.
- On database open, legacy rows are migrated in place inside Expo SQLite's `withTransactionAsync`: add the discriminator/image columns with `text` as the default, then rebuild the table if its old `char_offset NOT NULL` constraint would prevent image rows. Chapter and character values are copied unchanged, so existing text locations remain text locations. A failed migration rolls back all schema and data changes, and the rejected database-open promise is cleared so a later open can retry.
- The migration preserves the existing book ID and unique row. No second progress table or parallel saved location remains.
- `loadReadingPosition` continues to read text locations for legacy consumers; `loadLogicalLocation` reads either discriminator variant.
- `saveReadingPosition` and text `saveLogicalLocation` write the canonical text form and clear image-only fields. Image saves write the same row with a null digest offset.
- Save and load validate the discriminated shape. A text row with a null digest offset is invalid and returns `null`; it is never coerced to offset zero. Saves reject malformed locations.
- AI digest offsets remain text offsets; they are not converted to or stored as image locations.
- Zustand stores one canonical `LogicalLocation`. The WebView reports the location at the visible viewport midpoint; image locations use a chapter-scoped element ID or ordinal and normalized vertical position.
- Paginated navigation and image identity lookup use one `LayoutSnapshot`. The WebView supplies measured page and chapter-scoped anchor geometry; Zustand is the lookup authority and does not retain a parallel page map.
- Continuous layout measurements place absolute chapter starts, chapter-scoped ID/name anchors, chapter digest lengths, current scroll position, and scroll limit in the same `LayoutSnapshot`. Contents and fragment navigation use those coordinates to issue native scroll commands; the WebView does not resolve those targets on demand.
- A continuous reflow replaces the snapshot, then restores the current logical location or latest explicit target before the layout spinner is dismissed. Digest lengths are available even when the session has no paginated map.
- The WebView sends raw paginated gesture displacement, cross-axis movement, and velocity to React Native. Zustand computes preview progress and the committed page; the WebView only tracks the finger transiently and renders page commands from the store. Gesture settlement is never reported back as a page choice.
- The viewport's trailing text position is reported separately from the midpoint. The library computes book percentage from that end position, including when it belongs to a later chapter. AI spoiler visibility follows the same reported end.
