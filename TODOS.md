1. [answered] Line spacing is a unitless multiple of the font size (1.2× = line box 1.2 × font size). 1.2 is the floor because lower values overlap ascenders and descenders.
2. [answered] Paragraph gap mode is 0.9 × the font size (`paragraphGapEm` in config), independent of line spacing.
3. [done] Page theme is now a dropdown, same pattern as Reading mode/Font.
4. [done] RAM: the loader now unzips only text entries up front (235 KB) and inflates illustrations one entry at a time on first visit, so the archive is no longer held expanded (was 37.5 MB). Remaining usage is Expo Go and WebView overhead.
5. [testing] Continuous mode now culls offscreen blocks (`content-visibility: auto` + remembered block heights). Needs an on-device scroll check; unsupported WebViews ignore it.
6. [done] Side margin steps now go up to 64 px (`marginSteps` in config).
7. [superseded] The floating toolbar replaced the header and its book title.
8. [done] Contents drawer with Contents and Bookmarks tabs; multi-chapter reading via page turns, continuous scroll, and TOC jumps. Bookmarks tab is an empty placeholder.
9. [partial] Chapter text (styles + hyphenation) is prepared once at load and reused; chapter images are embedded on first visit and cached for the session. Disk caching of parsed data across launches is the remaining step.
11. [done] UI animations: switches ease thumb and track (150 ms, respects Reduce Motion); the reader page eases background and ink on theme change (180 ms). Dropdown menus already fade; button press feedback stays instant by platform convention.
12. [done] Theme changes wipe the content top-to-bottom over 360 ms (`themeWipeMs` in config), using the same view-transition snapshots as the page turn. First apply, tint-only changes, Reduce Motion, and WebViews without view transitions fall back to the 180 ms color fade.
13. [partial] Neighbouring chapters are prepared in advance to reduce boundary lag. Check chapter-turn latency on the phone.
14. [partial] External and cross-chapter links have routing. Same-chapter links call `setAnchor`, but the WebView runtime does not expose that method. Implement it and verify all link types on the phone.
15. [done] Continuous-mode backward navigation no longer bounces into the next chapter. The fix was confirmed on the phone.
16. [done] Paginated mode has a shared top and bottom margin slider and a configurable `contentTopYOffset`.
17. [done] The reading fonts load at the app root, so the AI page no longer starts in the system sans font.
18. [bug] Jumping to a link from the AI page lands on the right page but the toolbar progress reads empty until the reader is touched.
19. Reading statistics: track reading speed, sessions, and per-book history so the app can show, as a function of position, the percentage of the book read, time left in the chapter, and time left in the book. The toolbar progress label and the AI boundary should both read from it.

20. [testing] WebKit handles swipes and drags without per-frame React Native messages. Swipes commit the target before motion and settle the prior page afterward; drags commit both pages on settlement. Confirm gesture feel and interruption in Expo Go.
21. [partial] All 40 `magic.epub` contents destinations resolve in macOS WKWebView. Reflow no longer dismisses the contents drawer. Books without uncached SVGs no longer wait for the SVG renderer. Verify the drawer and reported slowdown on the phone.
22. [testing] Continuous fragment jumps center the target when scroll bounds allow. Runtime and macOS WKWebView checks pass; confirm in Expo Go.
23a. [testing] Settings shows **Model configuration**, an empty state, and a right-aligned add button. Check the layout in Expo Go.
23b. [testing] Model configuration uses a section divider and a provider dropdown. App dropdowns share one configured width, and dialogs share a viewport-based width. Check menus and error/configuration dialogs in Expo Go.
24. [testing] Image delivery prioritizes the current or pending chapter. Startup briefly waits for its images to decode. Check for visible late loads during opening and navigation in Expo Go.
25. [testing] Trash now comes before add in the library header. Check the layout in Expo Go.
26. Keep disable ai above the bar, with app appearance.
