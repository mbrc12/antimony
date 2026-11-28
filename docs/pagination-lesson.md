# How Antimony turns a book into pages

**Objective.** Reconstruct how Antimony turns one EPUB into a navigable sequence of pages, and identify when that sequence must be measured again.

**Starting point.** You know that an EPUB contains ordered chapter files, and that a browser lays out HTML using CSS.

## 1. How can one document represent a whole book?

**Problem.** A reader needs book-wide page numbers, chapter links, and a saved position. If every chapter is a separate document, crossing a chapter boundary also requires replacing the document and reconciling two sets of page numbers.

**Try.** Choose between making each chapter a separate WebView and placing the chapters in one document. What information would the reader need to keep chapter navigation working in the second design?

1. Antimony reads the EPUB's spine, the ordered list of content files. It prepares each readable chapter as HTML.
2. It wraps each chapter in a section with a chapter index. These indices preserve the relationship between rendered content and the EPUB's reading order.
3. It combines the sections into a single HTML document. The WebView can therefore lay out and measure the book as a whole.
4. Image references are retained as paths for later delivery. Where dimensions are known, the document also reserves an image box before the image arrives. This helps keep page boundaries stable.
5. The selected reader font and layout settings determine how the document should be rendered. A different font or viewport can change the page boundaries without changing the book's text.

**Test.** Consider a chapter that begins with an illustration and has no text until the following page. A page map based only on text would miss the chapter's visual start. Chapter section geometry is also needed.

**Verdict.** A single document provides one book-wide layout. Chapter indices and section boundaries retain the information needed to navigate within it.

**Carry.** Keep content identity separate from its page number. A chapter and text position can remain meaningful when a change in layout gives them a different page number.

**Open.** The combined document is still just content. How does it become a sequence of screen-sized pages?

## 2. How does the browser form the pages?

**Problem.** The reader needs each page to fit the viewport, but line breaks depend on font metrics, available width, styles, and image sizes. Counting characters cannot reliably predict where a page ends.

**Try.** Suppose two paragraphs have the same number of characters, but one contains wide letters and the other narrow letters. Would a fixed character count give both paragraphs the same number of lines on screen?

1. Antimony gives the WebView's content container the available reading height.
2. CSS multi-column layout flows the content into columns. Each column is one viewport wide, with no gap between columns.
3. The browser performs the typesetting: it places lines and images, and continues overflowing content into the next column. Each chapter starts in a new column.
4. The columns form a horizontal strip. The reader viewport clips that strip so that one page-width is visible at a time.
5. The runtime measures the viewport width and the strip's total scrollable width. It divides the latter by the former and rounds up, with a one-pixel tolerance for rounding. The result is the book-wide page count.

**Test.** In a hypothetical layout with a 400-pixel viewport and a 4,000-pixel content strip, the division gives 10 pages. If a font change increases the strip width, the count can change even though the EPUB has not.

**Verdict.** Equal character counts do not guarantee equal line counts. Browser geometry, not a character quota, determines the pages. The numerical example illustrates the count; it does not prove that every possible EPUB lays out correctly.

**Carry.** A page is a region of a particular layout, not a permanent piece of the book. A page count is valid only for the geometry that produced it.

**Open.** A count tells us how many pages exist. It does not tell us which page contains a saved text position.

## 3. How does a page number become a book position?

**Problem.** Saving only “page 42” is fragile: a larger font can move the same passage to another page. Antimony needs a mapping between rendered pages and positions in the book.

**Try.** If one long text node spans three columns, how could you find the first character on each page without asking the browser to measure every character?

1. The runtime walks the chapter sections and their text nodes. For each node, it asks the browser for its rendered rectangles. Their horizontal positions show which columns the node touches.
2. For each touched page, it searches the node for the first character on that page. It probes character geometry and uses binary search to narrow the boundary rather than measuring every character in sequence.
3. It records the chapter and a chapter-local *digest offset* for that first character. A digest offset is a position in Antimony's normalized representation of the chapter text, shared with saved positions and AI features. It is not a byte offset into the EPUB file.
4. The runtime also measures chapter section rectangles. These identify chapter starts and help associate pages containing illustrations or other non-text content with a chapter.
5. For a page without text, the map uses a neighboring text offset in the same chapter when available. It separately records whether the page contains text, so an illustration page is not mistaken for a text page.
6. The WebView sends the count, page-to-chapter and page-to-offset arrays, chapter starts, and chapter lengths to React Native.

**Test.** A saved position at a chapter and digest offset can be looked up in a newly measured map after a font change. The resulting page number can differ while the saved text position remains the same. Image-only pages require the additional text-presence and chapter-start information because their inherited offsets need not be unique.

**Verdict.** Measuring the node's occupied columns and searching for each boundary avoids a measurement for every character. The map makes text-based restoration possible, subject to the browser geometry and the normalization rules used to build the digest.

**Carry.** Use stable content coordinates to preserve a place across layouts. Use a separately measured map to translate between those coordinates and the current pages.

**Open.** The map lives in the WebView, while the app owns navigation. How do the two sides agree on the page to show?

## 4. When is the reader ready, and when must it measure again?

**Problem.** A page map made with a fallback font or old viewport describes the wrong layout. A loader that finishes before the map and saved position are applied can expose changing page counts or positions.

**Try.** The selected font is known before the WebView starts, but its bytes may still need to be loaded. Which event must precede the authoritative measurement: choosing the font, or the browser having the font available for layout?

1. Book preparation produces the combined HTML and image information. It does not itself establish the browser's page count.
2. The initial document receives the chosen font and layout. The browser must have the relevant font available before its geometry is treated as authoritative.
3. The WebView measures the layout and sends its page map. React Native's reader store resolves the requested chapter or saved text position against that map.
4. React Native sends the chosen page to the WebView. The WebView moves the strip and reports the applied page. Startup should complete only after the intended position has been applied.
5. A normal page turn changes the visible column and progress; it does not inherently require rebuilding the whole map.
6. A genuine geometry change, such as a viewport resize or a change in font size, invalidates the old map. The reader must measure again and resolve the content position against the new map. An image without a correctly reserved size can also alter geometry when it loads.

**Test.** If a browser measures before the selected font loads, then loads a font with different metrics, the first map can disagree with the final layout. Waiting only until the font is selected is insufficient. Conversely, turning from one already measured column to the next changes the visible page but does not itself change the column geometry.

**Verdict.** The browser must have the font available for layout before the initial map is authoritative. Position application is a separate step after measurement. Later remeasurement is warranted by geometry changes, not merely by a change in the current page.

**Carry.** Treat startup as a sequence: prepare content and layout inputs, establish browser geometry, measure, resolve the target, then apply it. Keep navigation changes distinct from layout invalidation.

**Scope.** This describes paginated mode and the intended startup boundary. Continuous mode uses scroll positions rather than a page map. Browser font loading, image layout, and the timing of visual presentation require device verification; a bridge acknowledgment alone does not prove that a frame has appeared on screen. Startup changes are under development, so the current implementation may not yet satisfy every step described here.

## Appendix — skippable

- A map with the same page count can still need reapplication after a resize: each page may now have a different pixel width.
- Loading an image does not necessarily change layout if its correct dimensions were reserved, but the current runtime can still schedule a measurement on image load or error.
- A table-of-contents jump selects a location; it need not use the animation selected for ordinary page turns.

**Check.** A reader saves a position in the middle of a chapter. The device rotates, changing the viewport width, but the new layout happens to have the same number of pages. Explain why the old page number and pixel position alone are insufficient. Describe which information must be retained, what must be measured again, and how the reader can return to the saved passage.
