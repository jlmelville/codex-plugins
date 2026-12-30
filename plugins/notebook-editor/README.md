# Notebook Editor

[Install in Codex on macOS or WSL2](../../README.md#install) and
[try the spiral notebook](../../README.md#try-it).

Open a local Jupyter v4 notebook, choose **Notebook Editor** and grant
access to the file. Click in any Markdown cell to edit its source.

Toggle **Outline** (F8) to search headings, opening lines or a Markdown cell
number. Numbers count all notebook cells starting at 1. Click a result or use
the arrow keys and Enter. The outline stays open so you can try another
section. Choose **Jump back** (Shift+F8) to return to your previous selection,
even after closing the outline. Navigation leaves your edits and undo history
intact. Press Escape in the search field to close the outline.

**Show code** reveals expandable code and raw cells as read-only text.
The editor highlights Python and R when the notebook declares the language.
**Ctrl+Home** and **Ctrl+End** move between the ends of the notebook.
The editor never runs cells or fetches remote assets.

Choose **Preview** for a live view beside your Markdown. Narrow tabs stack
the panes. Scroll the source or move the caret to follow along. You can also
scroll the preview on its own. Edits appear after a short pause, even before
you save. Inline and display math use native MathML. Click a stored PNG plot
to enlarge it, scroll through tall figures and press Escape to close.
Expand **Text output** to read consecutive messages and stored error
summaries from the same cell.
Plots and results reflect the last notebook run. HTML outputs,
interactive widgets, SVG and linked images are omitted. Links are inert.

Double-click a word in the preview to put the caret at the same word in
the Markdown source. This uses the last render's source positions. During
edits or around unusual formatting the position can be approximate. Equations,
output text, code blocks and plots stay in the preview. **Refresh** renders
the draft again. **Auto**, **Light** and **Dark** affect the preview only.

Choose **Save** or press **⌘S** or **Ctrl+S**. Wait for **Saved** before closing.
Save writes all edited Markdown cells. Unsaved changes live only in the
open tab. A [replacement across cells](../../README.md#find-and-replace)
can be undone as a single edit.

## Working alongside another editor

Save your own edits, then choose **Review** and **Set checkpoint** before
asking someone else to edit the notebook. Use **Compare with** to switch
between the checkpoint and Git or the text at open. **Replace checkpoint**
sets a new starting point. Closing or refreshing the tab clears it.

Choose **Reload & review** to read the file again. With a clean draft, the
editor loads the new text and shows changes against your comparison. With
unsaved edits, it keeps your draft and compares it with disk, cell by cell.
Review each difference with **Keep my text**, **Use disk text** or **Rewrite**.
Choose **Save** to finish. If the file changes again, even just a stored
plot, repeat **Reload & review** before saving.

To reload a changed notebook in place, every cell needs a unique ID and
the same position, type and editing permissions as before. If the editor
cannot match the cells safely, saving stays blocked. Use **Copy edits** to
select and copy each edited Markdown cell before reopening the notebook.

## Find

Click **Find** to search the current Markdown across all cells, including
unsaved changes, locked cells and folded sections. A short selection fills
the field. The query is literal, so TeX commands work as typed. Check **Match case**
for an exact case match. Use the arrows or **Enter** and **Shift+Enter** to wrap between
matches. **Escape** returns to the selected text. Search skips code cells,
stored results and deletions shown for review.

[Replace…](../../README.md#find-and-replace) skips locked cells. **Review all…**
shows the cell and line of each proposed replacement. Undo or redo the
whole batch from any affected cell. If a later edit in another affected
cell blocks that action, resolve the newer edit first. The editor leaves
all cells alone if their histories no longer agree.

## Review

Choose **Review** to compare the current draft with the local Git commit
at the start of review. Staged and unstaged edits are both visible. If
the notebook has no readable Git version or lacks unique cell IDs, the
label says **Text at open · No Git version**. Hover over it for the reason.
The same comparison stays available after saving and toggling Review.

**Changes only** folds unchanged cells and long unchanged passages. Use
**Previous** and **Next** or **Shift+F7** and **F7** to move through the
remaining groups. The [Change list](../../README.md#review-a-round-of-edits)
filters passages across Markdown cells and shows their cell and line numbers.
Click a fold, jump to a cell or use Find to reveal text.

- **Keep** accepts the displayed wording or deletion for this tab.
- **Rewrite** opens inside the cell with the draft or deleted passage. It
  highlights Markdown, TeX and fenced Python or R using the surrounding
  cell for context. **Keep rewrite** or **⌘/Ctrl+Enter** accepts the edit.
  **Cancel** or **Escape** leaves it alone.
- **Restore original** or **Remove addition** changes the draft.
- **Undo** in the review bar reverses the latest edit or decision across
  cells. The regular undo shortcut works within the focused cell,
  except for replacements spanning several cells.

Use **Save** to write changed Markdown. Nothing in Review stages, commits
or runs code. Whole cells added or removed since the commit appear in a
separate list for inspection. A new cell uses the text at open for its
own review. The editor preserves cell order, types, IDs and outputs.

The read-only Git helper uses the path supplied by the desktop and reads
the local HEAD blob without fetching or applying text filters. It compares
Markdown by ID, including moved cells, and returns only prose. Git blobs
above 128 MiB or review replies above 12 MiB use the text at open instead.

## How saving works

The desktop file tab supplies the absolute path to app-only local tools.
The interface gets cell IDs, sources, types, positions, editability and a
file revision. Opening Preview requests the stored PNGs and plain text.
Large results travel in parts so even a single PNG can exceed the
desktop's 16 MiB reply limit. The helper checks the same file revision
for every part. Markdown is rendered in separate batches. If a batch
expands beyond the reply limit, the editor retries with fewer cells. A
single oversized cell pauses preview without blocking edits or saves.
Subsequent edits send just changed Markdown cells for rendering.

On save the interface submits only the edited Markdown sources and the
last revision. The local helper
rejects stale revisions, non-Markdown cells, locked cells, duplicate
indices and paths supplied in arguments. It preserves the original file
bytes outside the changed source values. It does not reserialize the
notebook. Within a changed source it keeps the string or list form and
may rewrap list entries at line boundaries.

This helper writes directly to the selected file. It requires an owned,
writable, regular UTF-8 notebook in a writable folder. Avoid symlinks and
hard links. It uses a temporary file in that folder, preserves ordinary
permission bits, rechecks the original and replaces it atomically. It
does not lock other editors or copy extended attributes. Avoid concurrent
writers. Saved results have not been recomputed.

## Requirements

Codex starts `/usr/bin/python3` (3.9 or newer) in isolated mode without
site packages. No kernel, Jupyter, npm or pip installation is needed.
Git review uses `/usr/bin/git`. Editing and saving work without Pandoc.

- **macOS** uses `sandbox-exec` to deny networking. For preview the
  editor looks for RStudio's bundled Quarto in `/Applications`, then
  Quarto or Pandoc in `/opt/homebrew/bin` and `/usr/local/bin`.
- **Windows with WSL2** uses Linux Python and `unshare` from util-linux
  to start the editor in a separate network namespace. For preview
  install Linux Quarto or Pandoc in the same distribution as the agent.
  The editor looks in `/opt/quarto/bin`, `/usr/local/bin` and `/usr/bin`.
  It checks for Quarto's bundled Pandoc in each location first.

If the editor fails to open on WSL2, run this command in that distribution.
It should exit successfully with no output. If user or network namespaces
are unavailable the editor will not start.

```sh
/usr/bin/unshare --user --map-current-user --net -- /bin/true
```

If the editor opens but **Preview** fails, check that Pandoc supports
`--sandbox`, the CommonMark reader with `sourcepos` and Lua filters.
Restart the desktop app after installing Pandoc.

## Preview and dependencies

The helper passes Markdown on standard input with Pandoc's sandbox enabled.
The plugin's own `literal.lua` filter treats raw HTML as text. The UI keeps
only selected prose and MathML elements and attributes. Only stored PNGs
can supply images. No browser libraries or fonts are downloaded. Opening
Preview can take longer on notebooks with many Markdown cells or large
results. The helper renders up to four Markdown cells concurrently and
rereads the notebook for each additional part so it can detect changes
without keeping a file cache.

The template lists the scripts in load order. The session holds the cells
and file revision. The application connects Find, Review and Preview to one
navigation function so every route can reveal a folded match.

The editor shares Find, Replace, host, navigation and review code with
[R Markdown Editor](../rmd-editor/). Each plugin ships its own copy.
See the [dependency review and build instructions](../../tools/codemirror/)
for the Python highlighter, locked packages and MIT notices, and the
[development guide](../../README.md#development) to run the tests.
