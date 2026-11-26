# Reader settings

- Edit `src/theme/config.json` to review or change the reader settings.
  - `uiThemes` controls the gallery and general app controls.
  - `pageThemes` controls the reader and its drawer. Edit `pressed` for tap feedback and `border` for outlines. The switches use `switchOff` and `switchThumb`.
  - `readerAccent` sets one green for active controls and selections across all page themes.
  - `fonts` lists the dropdown choices in display order. Each name uses its own font. Reorder or remove entries to curate the picker.
  - `reader` contains the defaults and steps for typography. Set `pagePaddingTop` and `pagePaddingBottom` to change the gaps above and below the reading text.
  - `readerControls` contains control sizes and drawer snap points.
- Bundled font paths are relative to `assets/fonts/`. Each of the ten Google Fonts has a regular face, an italic face, and its license. Palatino is an iOS system font. It is not bundled or downloaded.
- `src/components/reader-settings-sheet.tsx` owns the drawer layout. The gallery uses the same drawer with separate preview state.
- `src/reader/reader-html.tsx` applies changes without reloading the chapter. The reader keeps the current page number when it can.
- The line spacing and side margin sliders snap to the values in the configuration. The paragraph switch uses either first-line indents or gaps between paragraphs.
- Hyphenation uses the book language and the WebView's dictionaries. The reader does not download fonts from Google at runtime.
