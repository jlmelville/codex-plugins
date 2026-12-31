# Working on the editors

- Each plugin installs independently. Edit source in this checkout. Keep
  runtime code offline and self-contained. Follow the [vendor review](tools/codemirror/)
  before changing dependencies. Never edit generated bundles by hand.
- For UI and Node changes use $web-engineering when available. The R Markdown
  and Notebook templates list classic scripts in execution order. The R Markdown
  launcher needs a read grant for each new source file. Web Page Editor
  assembles a static registry of UI modules in `server/page.mjs`.
- Edit shared code in R Markdown Editor. Run `npm run sync:shared` to copy
  it to Notebook Editor and Web Page Editor using the list in
  `tools/check-ui.mjs`. Lint checks equality without changing the copies.
  Notebook Editor coordinates replacement undo across separate cell histories.
- Preserve the selected-file boundary. R Markdown and HTML use conditional
  desktop writes. Notebook saves may replace only editable Markdown sources.
  [Cell arrangements](plugins/notebook-editor/README.md#how-saving-works)
  must retain every original and take code, raw cells, metadata and outputs
  only from the selected notebook at the checked revision.
  Keep rendering offline. Never execute notebook cells or HTML page scripts.
- Follow [Development](README.md#development) for focused checks and run
  `npm run check` before merging. Exercise desktop routing and permissions in
  Codex when those change. Any push to the tracked branch can reinstall all
  installed editors at the next restart.
