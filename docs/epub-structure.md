# EPUB structure — reference for the reader

Based on `sample_books/alice-in-wonderland.epub` (Standard Ebooks, EPUB 3.0, 77 zip entries, ~15 MB — almost all of it SVG artwork). Facts below are measured from this file; notes on variance in other books are marked.

## Physical layout: a ZIP with rules

- An EPUB is a ZIP. Two hard requirements:
  - First entry must be `mimetype`, stored **uncompressed**, content exactly `application/epub+zip` (verified: compress_type 0).
  - Everything else lives anywhere after it.
- Entry inventory for this book:

  ```
  mimetype                          (uncompressed, first)
  META-INF/container.xml             (the only mandatory file)
  epub/content.opf                  (the "package document" — manifest + spine + metadata)
  epub/toc.xhtml                    (EPUB 3 nav document)
  epub/css/{core,local,se}.css      (3 stylesheets)
  epub/text/*.xhtml                 (21 content files)
  epub/images/*.svg                  (46 vector images)
  ```

- Nothing is at a fixed path except `mimetype` and `META-INF/container.xml`. The root of the book (`epub/` here, often `OEBPS/` elsewhere) is arbitrary and can differ per book.

## Bootstrap: two hops to the manifest

1. Read `META-INF/container.xml`:

   ```xml
   <container>
     <rootfiles>
       <rootfile full-path="epub/content.opf" media-type="application/oebps-package+xml"/>
     </rootfiles>
   </container>
   ```

2. That `full-path` is the OPF. All hrefs inside the OPF and all content-file paths resolve **relative to the OPF's directory** (`epub/`). Paths inside content files resolve relative to that file (`text/chapter-1.xhtml` → `../images/…`).

## The OPF package document

`<package version="3.0" unique-identifier="uid">` with exactly three children:

### 1. `<metadata>` — Dublin Core + EPUB 3 refinements

- Plain DC elements: `title`, `creator`, `contributor`, `identifier`, `language` (`en-GB`), `date`, `publisher`, `description`, `rights`, `subject`, `source`.
- EPUB 3 adds `<meta property="…" refines="#someId">` for refinements: `title-type` (`main`/`short`), `file-as` (sort name), `role` (MARC relator: `aut` author, `ill` illustrator, `art` artist), `belongs-to-collection`.
- `identifier` whose `id` matches the package's `unique-identifier` is the book UID (here: the Standard Ebooks URL).
- Multiple titles exist here: main "Alice's Adventures in Wonderland" + short "Alice in Wonderland" — pick by `title-type`.
- Useful extras in this book: `schema:wordCount` 26738, `schema:abstract`, accessibility metadata (WCAG 2.2 AA, `schema:accessMode` textual+visual).

### 2. `<manifest>` — every file in the book, keyed by id

```xml
<item id="chapter-1.xhtml" href="text/chapter-1.xhtml"
      media-type="application/xhtml+xml" properties="svg"/>
<item id="cover.svg" href="images/cover.svg"
      media-type="image/svg+xml" properties="cover-image"/>
<item id="toc.xhtml" href="toc.xhtml"
      media-type="application/xhtml+xml" properties="nav"/>
```

- 69 items: 21 xhtml, 46 svg, 3 css.
- `properties` flags seen: `nav` (the TOC document), `cover-image` (the cover), `svg` (document contains SVG).
- **The manifest is the id → href map the spine refers to.** Not everything manifest'd is in the reading flow (CSS, the nav itself).

### 3. `<spine>` — the reading order

```xml
<itemref idref="titlepage.xhtml"/>
<itemref idref="imprint.xhtml"/>
...
<itemref idref="chapter-1.xhtml"/>
```

- 20 itemrefs, in order, each pointing at a manifest id. **Spine order ≠ filename order** (epigraph comes before halftitlepage).
- Reading a book = iterate the spine, fetch each item's href, resolve its internal links against the manifest.
- Optional attrs we should honor if present: `linear="no"` (skip by default, e.g. dictionaries), `id`. EPUB 2 books also have `<guide>` (deprecated landmark list) — absent here.

## The nav document (`toc.xhtml`)

- An XHTML file flagged `properties="nav"`; first `<nav epub:type="toc"` is the table of contents. Nested `<ol>/<li>/<a href>` — hrefs relative to the OPF dir, may contain `#fragment` anchors into a chapter:

  ```html
  <nav epub:type="toc">
    <ol>
      <li><a href="text/halftitlepage.xhtml">Alice's Adventures in Wonderland
        <ol>
          <li><a href="text/chapter-1.xhtml"><span epub:type="z3998:roman">I</span>: Down the Rabbit-Hole</a>
        </ol>
      </li>
    </ol>
  </nav>
  ```

- EPUB 2 instead uses `<navMap>` in a `.ncx` file (no nav document). Books may have **both**; prefer the EPUB 3 nav.

## Content file syntax

Each spine item is an XHTML file — XML-strict HTML5:

```xml
<html xmlns="http://www.w3.org/1999/xhtml"
      xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>I: Down the Rabbit-Hole</title><link href="../css/core.css" …/></head>
  <body epub:type="bodymatter z3998:fiction">
    <section id="chapter-1" epub:type="chapter">
      <hgroup>
        <h2 epub:type="z3998:ordinal z3998:roman">I</h2>
        <p epub:type="title">Down the Rabbit-Hole</p>
      </hgroup>
      <p>Alice was beginning to get very tired…</p>
      <figure class="half-page" id="illustration-2">
        <img alt="A white rabbit wearing a waistcoat stands upright…"
             src="../images/illustration-2.svg"/>
      </figure>
    </section>
  </body>
</html>
```

### `epub:type` — semantic annotations (EPUB 3's key feature)

- Standard values here: `bodymatter`, `frontmatter`, `chapter`, `title`, `toc`, `epigraph`.
- Vendor vocabularies via `epub:prefix` on `<html>`:
  - `z3998:` (DAISY structural vocab): `z3998:fiction`, `z3998:poem`, `z3998:roman` (roman-numeral ordinals), `z3998:illustration`, `z3998:dramatic-personae`…
  - `se:` (Standard Ebooks' own vocab): image style tags like `se:image.color-depth.black-on-transparent`.
- Value: lets a renderer know *what* a block is (chapter header vs. poem vs. epigraph) without parsing CSS.

### Figures

- `<figure class="half-page">` wrapping `<img src="../images/illustration-N.svg">`, with real `alt` text (this book is WCAG AA — every image has a description).
- Images are **pure vector SVG** (uncompressed 37.5 MB → 15 MB in zip): `<svg viewBox="0 0 489 764">` full of `<path>`; ink is black-on-transparent, meant to be recolored by CSS in dark mode.
- Implication: our renderer needs an SVG-capable image view, and the artwork's color should follow the reading theme. Expo: `expo-image` renders SVG natively on Android; **iOS needs `react-native-svg`** for raw SVG files. Since Expo Go can't add native modules mid-session, our parser must be ready to rasterize or the SVGs must be served via a WebView — decision pending, test first.

### Poems and indented verse

Poems are semantic + class-based, no CSS parsing required for structure:

```html
<blockquote epub:type="z3998:poem">
  <p>
    <span>All in the golden afternoon</span>
    <br/>
    <span class="i1">Full leisurely we glide;</span>
    ...
```

- Line breaks are `<br/>`; stanza = `<p>`; indent depth is `class="i1|i2|i3"` (Standard Ebooks convention). A renderer can implement poem layout as: span-per-line, `i1` → one indent unit.

### Element census across all 20 content files (what a renderer must actually handle)

| Element | Count | Role |
|---|---|---|
| `p` | 867 | paragraphs; also poem stanzas |
| `span` | 237 | inline em, poem lines, roman numerals |
| `br` | 216 | hard line breaks (poem lines, title lines) |
| `em` | 181 | italic (emphasis or citation terms) |
| `a` | 58 | internal `#fragment` or `file.xhtml#frag` links, few external |
| `img` | 45 | all figures, all SVG |
| `figure` | 42 | image container, class `half-page` etc. |
| `li/ol` | 43 | TOC and a couple of lists |
| `blockquote` | 22 | poems and epigraphs |
| `section` | 19 | one per file, the chapter root |
| `h2/hgroup` | 29 | chapter headers |
| `b`, `i`, `q`, `time`, `abbr`, `header`, `nav` | <10 each | small |

- Not present but common in other books: `table`, `footnote` (SE uses `<a epub:type="noteref">` + endnotes files), `aside`, `svg` inline. Alice has none.

## Stylesheets

- `core.css` (SE house style), `se.css`, `local.css` (per-book tweaks). They control print-style typography — page margins, drop caps, poem indents.
- **We will not parse them.** Our reader re-typesets every book with its own engine (that's the point of the app), and uses the semantic markup above for structure. `local.css` classes we do read, as documented conventions (`i1–i3` indent, `half-page` figure class).

## Variance to expect in other EPUBs

- EPUB 2: `.ncx` TOC instead of nav, `<guide>` element, `opf:`-prefixed metadata in `<metadata>`. Same spine/manifest mechanics.
- Root dir name arbitrary (`OEBPS/`, `OPS/`, or none).
- Content may be split mid-sentence across files; the spine handles order, not semantic boundaries.
- Images often JPEG/PNG; covers often raster.
- Non-SE books: flatter structure, worse semantics — expect decorative-only markup and CSS-dependent layout. Parse defensively.

## Parsing pipeline (agreed minimal path)

1. Unzip in memory (`fflate`), check `mimetype`.
2. Parse `container.xml` → OPF path (`fast-xml-parser`, preserving attrs).
3. Parse OPF → metadata, manifest (id→href), spine (ordered idrefs).
4. Parse nav → TOC tree (title + href per node).
5. Per spine item: fetch href, parse XHTML → normalized block list (parse5 or fast-xml-parser), keeping `epub:type`, `class`, image refs with resolved hrefs, text with inline formatting runs.
6. Images: resolved against the OPF dir; SVGs handled per the pending decision above.
