# Working on the editors

- Both plugins install independently. Edit source in this checkout. Keep
  runtime code offline and self-contained. Follow the [vendor review](tools/codemirror/)
  before changing dependencies. Never edit generated bundles by hand.
- For UI and Node changes use $web-engineering when available. The template
  in each editor lists its classic scripts in execution order. The R Markdown
  launcher also needs an explicit read grant for each new source file.
- Edit shared host and review behavior in the R Markdown copy, then copy
  the file into Notebook Editor. The checks enforce identical copies.
  Find and navigation differ because notebooks have independent cell histories.
- Preserve the selected-file boundary. R Markdown uses conditional desktop
  writes. Notebook saves may replace only editable Markdown sources. Keep
  rendering isolated from the network and never execute notebook cells.
- Follow [Development](README.md#development) for focused checks and run
  `npm run check` before merging. Exercise desktop routing and permissions in
  Codex when those change. Any push to the tracked branch can reinstall both
  editors at the next restart.
