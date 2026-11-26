# Internal metadata format (`BookMeta`)

The parser (`src/epub/parse.ts`) converts any EPUB into a single `BookMeta` object (`src/epub/types.ts`). This doc is the sync point for that format: what each field holds, where it comes from, and the policies the parser follows.

## Design policies

- **No information loss.** Every EPUB 3 `<meta property="...">` is captured verbatim in `metadataExtras`, including ones with hoisted fields. Anything we don't model is still there.
- **Resolved paths everywhere.** Each reference carries both `href` (as written, fidelity) and `path` (resolved zip entry path, e.g. `epub/text/chapter-1.xhtml`). Consumers never resolve paths themselves.
- **Never throw on recoverable weirdness.** Missing mimetype, unresolved spine idrefs, absent cover, no nav — all recorded in `warnings[]` and the book still parses. Only a missing `container.xml` or unreadable OPF throws.
- **Wild books assumed.** EPUB 2 and 3 both handled: namespaced tags (`dc:title`, `opf:event`), NCX fallback TOC, `<guide>` landmarks, cover detection by 4 strategies, non-linear spine items.
- **Pure TS.** The parser has no React Native or Node imports in `src/` — it runs identically under Bun (scripts) and in the app.

## Fields

### Book-level

- `format`, `epubVersion` (2 | 3), `packageVersion` (raw attr) — identity of the source format.
- `identifier` — the value of the DC identifier whose id matches `unique-identifier`; falls back to the first identifier; `null` when none.
- `identifiers[]` — all of them, with `scheme` (EPUB 2 `opf:scheme`) and `id`.
- `titles[]` — every DC title with `type` (`main` / `short` / `subtitle` / ...), `sortAs` (`file-as` refinement), `lang`. Pick display title as: first `type === 'main'`, else first title.
- `languages[]` — DC language values, in declaration order.
- `creators[]` / `contributors[]` — name, `sortAs`, `role` (MARC relator: `aut`, `ill`, `edt`, ...), `displaySeq`, `alternateScripts`. The split is by element (`dc:creator` vs `dc:contributor`), not by role.
- `publisher`, `rights`, `description` (may contain HTML, kept raw), `sources[]`.
- `dates[]` — `kind`: `publication` (DC date; EPUB 2 `opf:event` respected as `creation`/`publication`), `modified` (EPUB 3 `dcterms:modified`), `other`.
- `subjects[]` — value + `authority`/`term` refinements + `genre` (`schema:genre`).
- `collections[]` — `belongs-to-collection` with `type` and `position` (`group-position`).
- `cover` — a `ResourceRef` plus `source`: `properties` (EPUB 3 manifest flag) → `meta` (EPUB 2 `<meta name="cover">`) → `guide` (`type="cover"`) → `heuristic` (an image whose id/path mentions "cover"; flagged as a warning).
- `wordCount` — `schema:wordCount`, when declared.
- `metadataExtras[]` — every property meta, hoisted or not, with `refines` (id, no `#`) and `scheme`.
- `pageDirection` — spine `page-progression-direction` (`rtl` matters for vertical/RTL books).

### Reading structure

- `manifest` — `Record<id, ResourceRef>`: `href`, resolved `path`, `mediaType`, `properties[]` (e.g. `nav`, `cover-image`, `svg`).
- `spine[]` — ordered `SpineItem`s: everything from the manifest entry plus `index`, `linear` (false when `linear="no"`), `resolved` (false when the idref is missing — keep the slot, don't crash).
- `toc[]` — `TocNode` tree: `label` (plain text, whitespace collapsed), `href`, resolved `path`, `fragment`, `children[]`. Source: EPUB 3 nav (`properties="nav"`, first `epub:type="toc"` nav, else the first untyped nav) with NCX fallback when the nav is absent or empty.
- `landmarks[]` — nav landmarks; when absent, converted from EPUB 2 `<guide>`.
- `guide[]` — EPUB 2 guide references as declared (`null` for pure EPUB 3 books).
- `pageList[]` — nav `page-list`, when declared (empty otherwise).

### Provenance

- `navPath`, `ncxPath`, `opfPath`, `rootDir`, `zipBytes`, `warnings[]`.

## Verification

```bash
bun run scripts/parse-epub.ts sample_books/alice-in-wonderland.epub         # summary
bun run scripts/parse-epub.ts sample_books/alice-in-wonderland.epub --full  # full JSON
bunx tsc --noEmit
```

Current state on the Alice fixture: 0 warnings, 69 manifest items, 20 spine items, 20 toc entries, landmarks extracted (`bodymatter`, `loi backmatter`), cover via manifest properties, all 65 property metas preserved.

**Testing rule (absolute): only books in `sample_books/` are ever run through the parser or any app code.**

## Open items for wilder books (none present in fixtures yet)

- `<aside epub:type="footnote|endnote">` and `epub:type="noteref"` links — model when we design footnote rendering.
- Fixed-layout EPUBs (`rendition:layout-pre-paginated` spine properties) — a different reading mode, not just metadata.
- `dc:format`, `dc:relation`, `dc:coverage` — currently ignored (not in extras); add to extras if ever needed.
- MOBI/AZW3, PDF, CBZ — separate parsers feeding the same `BookMeta` (format field already reserved).
