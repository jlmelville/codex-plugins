# Working on the editors

- Each plugin installs independently. Edit source in this checkout. Keep
  runtime code offline and self-contained. Follow the [vendor review](tools/codemirror/)
  before changing dependencies. Never edit generated bundles by hand.
- For UI and Node changes use $web-engineering when available. The R Markdown
  and Notebook templates list classic scripts in execution order. The R Markdown
  launcher needs a read grant for each new source file. Web Page Editor
  assembles a static registry of UI modules in `server/page.mjs`.
- Edit shared code in R Markdown Editor. Copy `host.js`, `locations.js` and
  `review.js` into Notebook Editor. Copy `disk.js`, `find.js`, `locations.js`,
  `outline.js` and `review.js` into Web Page Editor's `shared/`.
  Checks enforce equality. Notebook search uses separate cell histories.
- Preserve the selected-file boundary. R Markdown and HTML use conditional
  desktop writes. Notebook saves may replace only editable Markdown sources.
  Keep rendering offline. Never execute notebook cells or HTML page scripts.
- Follow [Development](README.md#development) for focused checks and run
  `npm run check` before merging. Exercise desktop routing and permissions in
  Codex when those change. Any push to the tracked branch can reinstall all
  installed editors at the next restart.
