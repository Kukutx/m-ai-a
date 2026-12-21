### Changed

- **The widget's styles are in one file per area.** `packages/widget/src/styles/` holds the start screen, the messages, the message box with its notices, the panel with its views, and the button's unread badge, beside the shared tokens and the rules that span areas; `styles.ts` joins them in their old order, so the cascade, and what visitors see, stay as they were (every element's computed style compared in 33 states). A rule that a later one always overrode, the privacy acknowledgement button's bold, is gone.
- **`scripts/widget-style-diff.mjs` compares how the widget looks in two versions.** For each preset it drives the widget of both versions into the same states (start, answer, a person's reply, the wait, the menu, history, right to left, dark, forced colours, three window sizes), on one local server with invented data, and lists every element whose computed style or box differs, the elements only one version has, the CSS rules that changed, and the pixels that differ on the main screens: `node scripts/widget-style-diff.mjs --before v1.0.53 --preset institutional`.

## Per i clienti
