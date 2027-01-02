# R Markdown Editor

[Install the plugin on macOS or WSL2](../../README.md#install).

For both Markdown and R Markdown, the vertical guide marks the end of column 100. If you can't see
it, widen the source pane or use **A−**. **A+** enlarges the source. Click the number between the
buttons to reset the size. These settings affect only this tab and leave the preview and file alone.

**Review** compares your draft with Git or a checkpoint. To check for outside edits, open the arrow
beside **Review** and choose **Reload & review**. If a save detects a conflict, **Reload & review**
appears directly on the toolbar.

## Plain Markdown

Open a local `.md` or `.markdown` file with **R Markdown Editor**. **Preview** follows the draft as
you type. **Save** is separate. Pandoc renders tables, fenced code and dollar-delimited math
offline. HTML appears as text, images show their descriptions and links stay inactive. Preview never
runs code or loads a project. You can use Review, Outline, Find and reading notes as usual.

**Format** reflows the draft at 100 characters without saving. One Undo reverses the entire reflow
and keeps earlier edits. If you keep typing while formatting runs, the editor keeps your new text.
Choose **Format** again to reflow it.

In `NEWS.md`, **Format** handles only the first release, tightens simple lists and stops if it
cannot identify the release boundary safely.

Formatting is optional. It needs the local
[Markdown formatter](https://github.com/jlmelville/codex-workflows) in
`~/.agents/skills/technical-writing/scripts/`, Python 3, uvx and a cached copy of the pinned tool.
The editor runs it offline on a temporary copy. Editing and preview work without it.

## R Markdown

Open a local `.Rmd` file in Codex and choose **R Markdown Editor**. Try
**Allow once** for the first session.

- Use **⌘S** (Windows **Ctrl+S**) or **Save** and wait for **Saved** before closing the tab.
  There is no autosave or separate draft store.
- **Preview** opens the saved file beside the source. With unsaved edits,
  the button becomes **Save & Preview**. Rendering starts after Codex
  confirms the save. A failed save leaves your draft in the editor.
  Preview checks its private copy against the last saved text before running R.
  If another writer changed the file, choose **Reload & review** and check the
  new code before refreshing. The check covers only the selected file.
- With the preview open, try changing a few words or adding `*italics*`,
  `**bold**` or literal inline code. **Draft** shows unsaved wording and
  simple formatting as you type. You can edit the words inside the markers
  or remove the markers. Typing never runs R.
- **Partial draft** means some changes need a full render. Nested formatting,
  link changes, R expressions, math, new paragraphs and ambiguous matches
  wait for Save. The affected paragraphs show their last rendered version.
  Other matched paragraphs keep updating. All edits stay in the source.
- **Save & Preview** or the save shortcut refreshes the full preview.
  You can keep typing during a render. The latest save takes priority.
- [Drag the divider](../../README.md#resize-and-pause-preview-scrolling)
  to resize the panes. Uncheck **Follow** to read one passage while editing
  another. Preview updates continue while scrolling is paused.
- Scroll or move the caret in the source to bring the corresponding
  passage into view. You can also scroll the preview independently.
  Following uses the last render and never saves or runs R. It matches
  paragraphs and headings and estimates positions between them, so large
  rewrites, hidden code and generated output can be approximate.
- Double-click a word in a preview paragraph or heading to focus the
  source at the start of that word. The caret leaves the text unselected.
  When edits make the word ambiguous, the editor uses the first word of
  the matched paragraph. Unmatched blocks, images and code output stay
  in the preview. Jumping never saves or reruns R.
- **Refresh** renders again, for example after a stylesheet change. If
  rendering fails, the pane shows the error above the last good result.
- **Hide preview** restores the full editor and stops triggering renders.
  A render already in progress can finish.

[Remember my place](../../README.md#remember-my-place) restores positions and
layout on reopening a saved document. Save your edits before closing.

## Reading notes

Ask an agent on the same machine to review an article without editing it.
The article can be closed. For example, try this with a file the agent can read.

> Use the reading-notes skill to attach the comments from this review
> to the relevant passages in `examples/try-me.Rmd`. Leave the file unchanged.

For an existing review the skill preserves the original comments by default,
including the reviewer's recommendations, caveats and questions. Ask explicitly
for any additional commentary or follow-up questions.

Open the same path in R Markdown Editor. **Notes** opens automatically
when there are notes. If the file is already open, choose **Notes → Refresh**.
This leaves your unsaved draft alone. The newest batch appears first.

Expanding a note formats its comment and optional question with local Pandoc.
You can read emphasis, lists, tables, code and equations without opening
Preview or running R. Both `$…$` and `\(…\)` work inline. Use `$$…$$` or
`\[…\]` for display equations. The heading and quoted source stay literal.
Wide equations, tables and code scroll within the note. Links are inactive,
images are replaced by their descriptions and raw HTML displays as text.
If Pandoc is unavailable or the list has changed, the original text stays
readable. Use **Refresh** to load the latest notes and retry formatting.

- Choose a title to find the passage in the current draft, including folded
  sections. Use **Jump back** or **Shift+F8** to return. If the quote has
  changed or occurs twice, the note stays readable and the cursor stays put.
- **Copy comment** selects the review text. If the note has a separate
  follow-up question, **Copy question** selects a discussion prompt instead.
  Both preserve the original Markdown and TeX. Viewing a note never sends a message.
- The agent tool takes `article` and an array of `notes`. Each note has
  `anchor`, `title` and `note`. Omit `question` when there is no separate
  question. The optional `kind` is `Check`,
  `Explore`, `In draft` or `In source`. Submit up to 32 notes and 96 KiB
  per call. Repeating an identical batch in the same order adds no duplicate.
  Different batches accumulate, up to 64 per path.

**Privacy and limits.** The tool uses the absolute path only as a lookup key.
It cannot read, verify or edit the article, return previous notes to the agent,
or replace them. Agents need their own access to the article to quote it.
The editor can fetch notes only for the file selected by Codex. The plugin
saves the submitted text, including quoted excerpts, in local JSON files
under `PLUGIN_DATA`. Other processes with access to that directory can read
them. **Forget place** only removes the position. There is no notes deletion
control in this version.

Local notes belong to this installation and path. Reusing a path can show
the earlier notes. Renaming a file or changing machines requires a new
association.

### Take a review to another machine

The bundled [reading-notes skill](skills/reading-notes/SKILL.md) tells the
agent how to keep a portable copy. Give the agent a private folder outside
Git that both machines can access. The agent writes one JSON file per
batch, including the quotes and comments, with a repository-relative
article path. The editor gets no access to that folder.

> Use the reading-notes skill to annotate `articles/example.Rmd` and save
> a portable copy in my private review folder.

On the other machine, open the corresponding checkout and ask an agent
with access to that folder to load the review.

> Use the reading-notes skill to restore the private reviews for
> `articles/example.Rmd` on this machine. Leave the article unchanged.

The agent submits the saved notes with the new local path. Reopen the
article or choose **Notes → Refresh**. This is an explicit transfer.
The editor does not watch a sync folder. For users of the optional
`project-knowledge` workflow, creating `reading-notes/v1/` under the
configured private knowledge root opts in to portable copies whenever
agents use the skill. Otherwise specify the private destination when needed.

## Syntax highlighting

The source and **Rewrite** highlight Markdown, YAML front matter, R chunks,
inline R and TeX math in `$…$` and `$$…$$`. If a change covers only part of
an expression, Rewrite uses the surrounding text for highlighting while
keeping just the changed passage editable. For a deletion it uses the
original context. Highlighting runs locally as you type. It doesn't run
R, check syntax or change the saved text.

## Jump to a section or R chunk

Toggle **Outline** with the button or **F8**. Type part of a heading or
chunk label, then click a result or use **↑**, **↓** and **Enter**. The panel
stays open and keeps your search so you can try another result. Each row
shows the line number and, where available, the parent heading. Press
**Escape** in the search field to close the panel.

Use the back arrow or **Shift+F8** to return to your previous cursor or
selection. Repeat to retrace earlier jumps. Positions follow edits in this
tab. Loading replacement text from disk clears the trail.

The outline reads the current draft, including folded sections. It lists
top-level Markdown headings and R chunks with a `{r ...}` fence. It skips
heading-like comments in code. Jumping never saves or runs R.

## Find in the source

Click **Find** and type a word or phrase. A short selection fills in the
field when you open it. Search ignores case by default and treats punctuation and
backslashes literally, so you can search for TeX commands as written.
Use the arrows or **Enter** and **Shift+Enter** to move between matches.
Search wraps at either end. **Escape** closes Find and returns you to
the selected text in the editor.

The count includes unsaved edits and folded lines. With **Changes only**
checked, visiting a match opens its fold, just like clicking that fold.
Visited folds stay open for editing. Clear and recheck **Changes only**
to fold them again. Find skips deleted text shown for review and searches
only the current source. It never saves or runs R.

Use [Replace…](../../README.md#find-and-replace) to edit one match or
review a batch. R chunks and TeX commands are part of the source.

## Review changes

Select **Review** to compare the draft with the last committed version
of the open file. The editor reads the local Git commit once, when you
first start a review. This includes your own uncommitted edits, staged
changes and edits by other tools. If Git has no readable version, the
editor labels the comparison and uses the text from when the tab opened.

**Changes only** folds long stretches of unchanged text. Click a fold to
expand it or clear the checkbox to read the whole article. Use **Next**
and **Previous** (F7 and Shift+F7) to move between changes. Nearby edits
can form a single group. Open the [Change list](../../README.md#review-a-round-of-edits)
to filter groups and jump to a passage.

When a group contains separate edits, choose **Review parts** (the button
shows the count). Use the buttons next to a particular edit to decide just
that part. For example, keep a spelling fix and rewrite a new paragraph.
Choose **Hide parts** to act on the whole group again. The editor
recalculates the remaining differences after each decision. The counter
shows how many groups remain.

- **Keep** accepts the draft as it stands, including a deletion.
- **Rewrite** opens inline. For a change it shows the original wording above
  the draft. For a deletion it opens the removed text so you can put back
  your own version. **Keep rewrite**
  (**⌘/Ctrl+Enter**) applies your edit and marks that change reviewed.
  **Cancel** (**Escape**) restores your source selection.
- **Restore original** puts back the earlier wording. For an addition
  this button reads **Remove addition**.

**Undo** reverses an edit or a review decision. Toggle **Review** off
to hide the marks. Review decisions last for this tab. Reopening compares
the file with Git again. Reviewing never stages, commits, saves or runs R.
Use **Save** to write changes to disk.

### Review from a checkpoint

Save your own edits, then choose **Review** and **Set checkpoint**. The
editor remembers the saved text in this tab and starts comparing against it.
Make another edit. **Compare with** lets you switch between the checkpoint
and Git (or the text at open) without changing the draft. You can hide Review
while writing.

**Keep** and **Keep rewrite** mark a passage reviewed only in the selected
comparison. Edits to the draft, including rewrites and restorations, appear
in all comparisons. **Undo** follows the order of your actions, even if you
switch comparisons.

Saving again leaves the checkpoint in place. **Replace checkpoint** starts
a new comparison from the latest save. Closing the tab or refreshing the
whole browser page clears the checkpoint.

### Load edits from disk

After another program edits the file, choose **Reload & review**. With no
unsaved edits, the editor remembers the text about to be replaced as
**Before reload**. That lets you review the latest changes separately from
your earlier saves. The next reload of changed text replaces this comparison.
If you set a manual checkpoint, it stays selected by default. Use **Compare
with** to switch to **Before reload** or Git. Closing or refreshing the tab
clears both checkpoints. **Undo** can bring back the previous text without
writing to disk.

An open preview pauses when the file changes externally. Check any new R
code before choosing **Refresh** to render and resume preview on save.
Reloading the source never runs R.

### Save when both versions changed

If a save reports that the file changed on disk, your draft is still in
the editor. Choose **Reload & review**. If you type during the read, choose
it again when you're ready.

**Disk · at last read** compares the latest disk text with your draft.
For each difference, choose **Keep my text**, **Use disk text** or
**Rewrite**. For example, to keep your new wording and a paragraph someone
else added, choose **Keep my text** on your wording and **Use disk text**
on the paragraph marked **Disk only**.

Choose **Save** when you're done, or **Save & Preview** to open a preview
and run R. If a difference still needs a decision, saving takes you back
to it, even if you hid Review or switched to Git. Typing or using **Undo**
can reopen a difference. If the file changes again before you save, choose
**Reload & review** again. The editor keeps your draft and checks the new
version separately.

**Copy draft** selects the full source, including folded sections. Press
**⌘C** or **Ctrl+C** to copy it before closing the tab.

## Which preview opens?

For a file directly in `vignettes/articles/` with `DESCRIPTION` and
`_pkgdown.yml` at the package root, the editor uses `pkgdown::build_article()`.
It builds just the open article in a temporary directory. Each save with live
preview active runs the article's R chunks again in a fresh process. It leaves
the project's `docs/` alone.

For Bootstrap 5 sites, the editor can reuse the theme and static assets
between saves of the same article. Use **Refresh** after changing the theme.
Changes to `_pkgdown.yml`, `DESCRIPTION` or files in `pkgdown/` invalidate the
snapshot. Sites with a template package or `pkgdown/extra.scss` rebuild the
theme each time because they can import files outside the project.

The preview supports Bootstrap 5 layouts, code highlighting,
`pkgdown/extra.css`, local images and second-level section jumps. If the
site has a light switch, **Auto** follows the system. **Light** and **Dark**
change the preview instantly and persist for this tab. Site menus, search,
outgoing links and JavaScript widgets are disabled.

Other files use standalone Quarto with document styles and adjacent
stylesheets. The preview bar names the renderer.

Both previews use Pandoc and the browser's native MathML support to
typeset inline and display equations offline. Long display equations
scroll horizontally within the paragraph. Double-click prose around
an equation to jump to the source. The equation itself stays in the preview.
Spacing and fonts can differ from a published site using KaTeX or MathJax.
Unsupported commands may appear as TeX. Preview leaves the document
and site settings unchanged.

## Trust and scope

Plain Markdown preview renders the draft with local Pandoc. It treats embedded HTML as text, leaves
links inactive and never executes code blocks.

**Only preview R Markdown files and projects you trust.** R runs with your local file permissions
and can read and modify files. The Mac uses a network restriction through `sandbox-exec`. Linux uses
a separate network namespace through `unshare`. If the launcher fails, the preview stops. These
measures do not isolate the filesystem or protect against untrusted R code, local services or
Windows interoperability. Opening the source never runs R. A separate watcher can still respond to
saves.

Desktop supplies the file and its version. A stale save is rejected. Copy
your draft before reopening if another program changed the file. The
editor supports UTF-8 text with uniform LF or CRLF line endings.

Both R renderers work from a temporary copy of the saved source, adjacent
CSS and the adjacent `figures/` folder. Standalone Quarto executes R in the
original source directory. For pkgdown the editor also copies package
metadata, help files and site assets. Chunks run in the temporary article
directory. Other articles, arbitrary project files and newly edited package
code are outside this preview. The helper limits rendering to 90 seconds
and the encoded response to 16 MiB. A host may stop waiting sooner.
No preview server needs to stay running.

For articles that use a package under development, the renderer looks in
`~/Library/Caches/rmd-editor/R-library` on macOS or
`${XDG_CACHE_HOME:-$HOME/.cache}/rmd-editor/R-library` on Linux
before the normal R libraries. Only previews use this extra path. Rebuild
the installed package when its code changes or the cache is cleared.

## Troubleshooting

**The editor is missing.** Run `codex plugin list -m james-plugins --json`
and check that `rmd-editor` is installed and enabled. If the Windows app and
the WSL CLI show different plugins, check [which Codex home each uses](https://learn.chatgpt.com/docs/windows/windows-app#share-config-auth-and-sessions-with-wsl).
Quit the app completely and reopen it after changing plugins.

**The editor won't open.** From the installed plugin directory printed by
`codex plugin add`, check that the server can start.

```sh
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"ping"}' | ./start.sh
```

Look for a reply containing `"result":{}`. Node may also print a warning
about child processes. On WSL2, `node -p 'process.platform + " " + process.version'`
should report Linux and Node 24.

**Mixed or unsupported line endings.** The editor opens these files read-only.
If **Reload & review** finds mixed line endings, it keeps your draft. Choose
**Copy draft** and press **⌘C** or **Ctrl+C** to preserve any edits. Save the
file with uniform LF or CRLF line endings in another editor and reopen it.

**Editing works but WSL2 preview fails.** Check that your Linux user can
create the network namespace required for preview.

```sh
/usr/bin/unshare --user --map-current-user --net -- /bin/true
```

The command should exit successfully without printing anything. If it
fails, preview stops. If it succeeds, check that the renderer can find
your tools in `/usr/local/bin`, `/usr/bin`, `/bin` or `/opt/quarto/bin`.

**Two editors appear.** If you also installed a local prototype, save your
drafts and remove only the old copy. For R Markdown Review (Prototype)
run `codex plugin remove rmd-review@james-review`. Earlier local bundles
used `rmd-editor@james-local` on Mac or `rmd-editor@rmd-local` on WSL.
Keep `rmd-editor@james-plugins` enabled and restart the app.

## Local code and dependencies

CodeMirror 6 and its dependencies ship with the plugin. See the
[MIT notices](vendor/LICENSES.txt) and [dependency review and rebuild guide](../../tools/codemirror/).
The editor makes no runtime downloads and requires no npm installation.
On macOS it uses ChatGPT's bundled Node, system tools and RStudio's Quarto.
WSL2 uses Linux Node, util-linux, system tools and Quarto.
Both use local R. The article path uses the installed
pkgdown (tested with 2.2.1), its existing xml2 and knitr
dependencies, and Pandoc. These installations can change independently.

- `plugin.json` registers the plugin. `mcp.json` runs `./start.sh`, which
  selects Node and grants it read access to the plugin manifest, server,
  renderer and local editor files. When Codex supplies the plugin's data
  directory, Node also gets read and write access there. Node needs permission
  to start Git and the renderers. Its file permissions do not extend to
  those child processes.
- `server.mjs` provides the editor and app-only review, preview and formatting actions over stdio.
  Desktop supplies the path. Review reads the local Git version. R Markdown preview checks the saved
  text before running R. Plain Markdown preview passes the draft to sandboxed Pandoc with the same
  HTML-to-text filter as Notebook Editor. Only the editor receives the results.
- `notes.mjs` exposes one agent tool, `add_rmd_notes`. A separate app-only
  reader, `rmd_notes`, lists notes or formats a saved note by index for the
  selected article. The helper sends only stored Markdown on standard input
  to Pandoc with `--sandbox`, a fixed reader and no filters. It looks for
  Quarto's bundled Pandoc or a system Pandoc. `notes.js` uses the same
  passive HTML and MathML allowlist as Notebook Editor in `markdown.js`.
- `preview.sh` runs through the system shell under the platform's
  network restriction. It accepts the file as a positional parameter, isolates
  the output and cleans up the temporary copy.
- `draft.js` matches Markdown paragraphs to the last rendered page.
  It uses the source parser to update text, emphasis and literal code.
  It creates only `em`, `strong` and `code` elements, reuses saved links
  and restores the original nodes if a match becomes unsafe.
- `pkgdown.R` uses pkgdown's existing `fs` dependency to copy the initialized
  site before any article code runs. The launcher keeps one snapshot in a
  private temporary directory and removes it when the server exits normally.
  The single-article builder renders into a fresh copy. The preview embeds
  the local Bootstrap and extra stylesheets and images, and drops scripts and
  external stylesheets.
- `math.lua` adapts multiline equations during the Pandoc run.
  `math.html` styles boxed equations and keeps wide formulas scrollable.
- `disk.js` reads the selected resource, pairs the text with its write version
  and preserves line endings when saving. R Markdown and Web Page Editor
  share its checkpoint, reload and conflict controls. R Markdown pauses
  live rendering on a conflict until you request a preview again.
- `review.js` manages the comparison and undo history. `changes.js` lists
  and filters the differences. `passages.js` handles inline rewrites.
- `find.js` searches the draft and reveals folded matches. `replace.js`
  previews changes and applies the selected edits to the draft.
- `syntax.js` highlights the source and the editable passage in Rewrite.
- `editor.html` lists the styles and scripts included in the desktop resource.
  `editor.css` styles the interface. `host.js` manages the connection to Codex.
- `mapping.js` matches rendered passages to the source and computes scroll
  positions. `app.js` coordinates editing, saves and preview, displaying output
  in a sandboxed local frame with scripts, forms and remote assets blocked.

[Desktop file API](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#file-extension-entrypoint) · [Quarto render](https://quarto.org/docs/cli/render.html)
