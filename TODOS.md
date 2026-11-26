1. [answered] Line spacing is a unitless multiple of the font size (1.2× = line box 1.2 × font size). 1.2 is the floor because lower values overlap ascenders and descenders.
2. [answered] Paragraph gap mode is 0.9 × the font size (`paragraphGapEm` in config), independent of line spacing.
3. [done] Page theme is now a dropdown, same pattern as Reading mode/Font.
4. [done] RAM: the loader now unzips only text entries up front (235 KB) and inflates illustrations one entry at a time on first visit, so the archive is no longer held expanded (was 37.5 MB). Remaining usage is Expo Go and WebView overhead.
5. [testing] Continuous mode now culls offscreen blocks (`content-visibility: auto` + remembered block heights). Needs an on-device scroll check; unsupported WebViews ignore it.
6. [done] Side margin steps now go up to 48 px (`marginSteps` in config).
7. [done] Reader header title uses single-line tail ellipsis.
8. [done] Contents drawer with Contents and Bookmarks tabs; multi-chapter reading via page turns, continuous scroll, and TOC jumps. Bookmarks tab is an empty placeholder.
9. [partial] Chapter text (styles + hyphenation) is prepared once at load and reused; chapter images are embedded on first visit and cached for the session. Disk caching of parsed data across launches is the remaining step.
11. [done] UI animations: switches ease thumb and track (150 ms, respects Reduce Motion); the reader page eases background and ink on theme change (180 ms). Dropdown menus already fade; button press feedback stays instant by platform convention.
12. [done] Theme changes wipe the content top-to-bottom over 360 ms (`themeWipeMs` in config), using the same view-transition snapshots as the page turn. First apply, tint-only changes, Reduce Motion, and WebViews without view transitions fall back to the 180 ms color fade.
13. Weird lag at chapter boundaries -- not good.
14. Links not working at all -- not outside, not internal
15. It is impossible to go back to previous chapter in continuous mode??
