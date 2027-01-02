# Codex plugins

Three local editors for writing in the Codex desktop app. [Install the
editors you want](#install) and [try an example](#try-it).

## Navigate a draft

All three editors have a persistent **Outline**. Toggle it with **F8** or
the toolbar button. Type to filter, then click a result or use **↑**, **↓**
and **Enter**. You can choose another result without losing the filter.
**Jump back** (the back arrow or **Shift+F8**) returns to your previous
selection, even after edits. Repeat to retrace earlier jumps in the same tab.

| Editor | Search the outline for | Try it in the [examples](#try-it) |
| --- | --- | --- |
| Web Page Editor | Headings and link text in the page content | `Try it on paper` |
| Notebook Editor | Markdown headings, opening lines and cell numbers | `Spacing` |
| R Markdown Editor | Headings and R chunk labels | `simple-plot` |

The outline includes folded sections. Jumping opens the passage without
saving the draft or running code. Press **Escape** in the search field
to close the panel. Loading replacement text from disk clears the jump history.

To point someone to a passage, select the source, open **Outline** and choose
**Copy reference**. Use your usual Copy shortcut in the dialog. It selects
the filename, line range, nearby heading or R chunk and the exact passage.
With no selection you get the current line. Notebook references use line
numbers within the Markdown cell and include its number and ID when available.
Unsaved drafts are labeled. Nothing is saved or sent.

## Resize and pause preview scrolling

In all three editors, drag the divider between source and preview, or focus
it and use the arrow keys. Double-click or press **Enter** to restore equal
panes. In a narrow tab the panes stack and the divider adjusts their heights.
Each editor remembers the two layouts separately.

To keep a plot or passage in view while you write elsewhere, uncheck
**Follow**. You can still scroll the preview by hand and it continues to
update as usual. Check **Follow** to return to the current source position.

## Remember my place

Reopen a file at the same path to resume reading. Each editor remembers
its divider sizes and **Follow** setting across documents. Notebook Editor
also remembers **Show code**. The selection and scroll position belong to
the individual file. Click **Preview** when you want it. With **Follow** off,
the preview returns to its own scroll position. A different window size can
move text and plots. Reopening an R Markdown file never runs R.

After a short pause the editor records your place in the saved version.
**Save your writing before closing.** Unsaved drafts, cell arrangements,
review checkpoints and undo history do not survive closing or reloading.
If another writer changes the file, the editor tries to locate a unique
matching source line or Markdown cell ID and drops the old selection.
Choose **Outline → Forget place** to remove this file's saved position
and stop recording it until you reopen the file. Layout preferences remain.

These small local position records contain numbers and switches. The helper uses a
digest of the selected path as the key. Position records contain no document text,
raw paths or outputs. [Reading notes](plugins/rmd-editor/README.md#reading-notes)
are separate and include the passages quoted by the agent.
Each installation has its own records. Codex may remove them on
uninstall. If the host provides no storage, editing still works for the tab.

## Find and replace

Open **Find** to search the current draft, including folded text. Use
**Match case** or **Whole words** to narrow the results. To work on one
passage, select it before opening Find and check **In selection**. The
range follows edits as you step through matches. In a notebook the
selection belongs to one Markdown cell.

Choose **Replace…** and enter the new wording. Use **Replace** for the
highlighted match or **Review all…** to inspect the proposed changes in
context. Uncheck any you want to skip, then confirm the count. Empty
replacement text deletes matches. Backslashes and dollar signs are literal.

Check equations, links, code and markup in the source before applying a
batch. In notebooks only editable Markdown can change. One **Undo** from
the source reverses the batch, including changes across cells. Use
**Save** when you want to write the draft to disk.

## Review a round of edits

Save your writing and choose **Review** → **Set checkpoint** before asking
an agent to edit the file. Choose **Reload & review** when it finishes.
The checkpoint shows what changed since you set it, including any further
edits of your own. Switch **Compare with** to Git for the full set of
uncommitted changes. Checkpoints last for the current tab.

In R Markdown Editor, the arrow beside **Review** opens **Reload & review**. If a save detects a
conflict, the command appears directly on the toolbar.

In R Markdown and HTML, **Reload & review** also keeps a **Before reload**
comparison whenever it loads changed text into a clean draft. This lets you
review the last round even if you forgot to set a checkpoint first.

Open **Change list** for excerpts, source locations and counts. Choose
**Added**, **Changed** or **Deleted** to narrow the list and step through
it with **Next** or **Previous** (**F7** or **Shift+F7**). Each row is one
group. Nearby edits can appear together under **Changed**. In R Markdown
you can [review individual parts](plugins/rmd-editor/README.md#review-changes)
when the editor can separate them.
Longer passages show word counts. In very long or heavily revised files,
one decision can cover several passages. Check the highlighted text before
keeping or restoring a group.

Choose **All** or close the list to navigate every change again. The source
and remaining count always include all groups. During a disk conflict, every
difference still needs a decision.

**Rewrite** opens in the source beside the passage. Edit the proposed
wording or start from the deleted text. **⌘/Ctrl+Enter** keeps the rewrite,
**Escape** cancels it, and **Undo** in the review bar reverses a decision.
Use **Save** to write your draft.

## Web Page Editor

[**Web Page Editor**](plugins/web-editor/) puts HTML source beside a live,
static preview. Edit a paragraph and watch the page update before saving.
Double-click a word to jump to its source, check the layout at phone or
desktop width, and review edits against Git. The preview uses local styles,
images and fonts. Page scripts stay off.

![HTML source beside a styled page with an inline spiral diagram](examples/web-editor.png)

## Notebook Editor

[**Notebook Editor**](plugins/notebook-editor/) edits Markdown cells in
Jupyter `.ipynb` files. Start reading the rendered text and equations
while stored plots and tables load. Review compares prose by cell ID
with the last Git commit. Find searches across cells, including folded
passages.

![Notebook Editor with three Markdown cells beside the rendered equations and stored spiral plot](examples/notebook-editor.png)

[Select a cell](plugins/notebook-editor/README.md#arrange-whole-cells)
by its number to move or copy it within the notebook, including its stored
outputs. Press **A** or **B** to write a new Markdown cell above or below.
**Save cells** writes the new order and pending prose together. Ordinary
**Save** changes only edited Markdown sources. Code stays read-only and
the editor never runs cells.

## R Markdown Editor

[**R Markdown Editor**](plugins/rmd-editor/) shows the source beside the preview. For
[plain Markdown](plugins/rmd-editor/README.md#plain-markdown) (`.md`, `.markdown`), **Preview**
follows the draft without saving or running code. The optional **Format** command reflows prose to
100 characters. One Undo restores your draft.

For R Markdown (`.Rmd`), **Preview** renders the saved file. Prose, italics, bold and inline code
update as you type in matching paragraphs. **Partial draft** means some edits need a full render.
Other paragraphs keep updating. With the preview open, saving runs R again.

Scroll through the source and the preview follows along. Double-click a word in the preview to jump
to it in the source. Use **A−** and **A+** to fit more text or enlarge it. The vertical guide marks
column 100 when the source pane is wide enough.

Ask an agent to [leave reading notes](plugins/rmd-editor/README.md#reading-notes)
with `add_rmd_notes`. The next time you open that article, pick a comment
to jump to the passage. Expanded notes display Markdown and typeset equations
offline when Pandoc is available. The notes stay in local plugin storage, outside the
article. The bundled skill also helps agents [transfer private reviews
between machines](plugins/rmd-editor/README.md#take-a-review-to-another-machine).

![Highlighted R Markdown source beside its Quarto preview with an equation and plot](examples/rmd-editor.png)

- [Review changes](plugins/rmd-editor/README.md#review-changes) against the last
  Git commit. Fold unchanged text and keep, rewrite or restore each passage.
- [Find](plugins/rmd-editor/README.md#find-in-the-source) searches the whole
  draft, including folded sections.
- The source and Rewrite box [highlight Markdown, R and TeX](plugins/rmd-editor/README.md#syntax-highlighting).
  Both preview formats display equations offline using MathML.

For a [pkgdown article](plugins/rmd-editor/README.md#which-preview-opens),
the editor builds just that article and can reuse the site's theme between
saves. Other documents use Quarto. Editing and previewing run locally, with
no npm install, CDN or separate preview server.

## Install

You need Git. Both the Codex CLI and desktop app must support
[portable plugins](https://developers.openai.com/plugins/build/plugins#plugin-structure).
Run the commands below in the same environment and Codex profile as the desktop app.

- **macOS** — Notebook Editor uses `/usr/bin/python3`. R Markdown Editor
  and Web Page Editor use Node bundled with `/Applications/ChatGPT.app`.
- **Windows with WSL2** — [Set the desktop agent to WSL](https://learn.chatgpt.com/docs/windows/windows-app#windows-subsystem-for-linux-wsl)
  and restart the app. Changing the terminal alone won't switch the agent.
  Use Linux Git and the Linux Codex CLI in the same distribution.
  Notebook Editor needs system Python 3.9+ and [network namespace support](plugins/notebook-editor/README.md#requirements).
  R Markdown Editor and Web Page Editor use Linux Node on the agent's PATH.
  Use Node 24. Web Page Editor also needs [network namespace support](plugins/web-editor/README.md#requirements).

The [marketplace](.agents/plugins/marketplace.json) lists the plugins in
this repository. The commands below enable automatic updates. If you
prefer to review changes before installing them, [pin the marketplace
to a commit](#pin-the-marketplace-to-a-commit) instead.

Add the marketplace once. Run only the `plugin add` commands for the
editors you want.

```sh
codex plugin marketplace add https://github.com/jlmelville/codex-plugins.git
codex plugin add web-editor@james-plugins
codex plugin add notebook-editor@james-plugins
codex plugin add rmd-editor@james-plugins
```

Save any open drafts, quit the desktop app completely (⌘Q on Mac) and
reopen it.

### Choose the default viewer

If Codex opens a file in its built-in viewer, **check the Download menu**
in the file tab. That's where the notebook viewer on Windows with WSL2
puts the editor choices. If you see **Open** instead, click the arrow
beside it (**Open options**).

Under **Open in ChatGPT**, choose the editor for that file type.

- For an HTML page (`.html`, `.htm`), choose **Web Page Editor**.
- For a Jupyter notebook (`.ipynb`), choose **Notebook Editor**.
- For Markdown (`.md`, `.markdown`) or R Markdown (`.Rmd`), choose **R Markdown Editor**.

Grant access to the file if prompted. Codex remembers your choice for
each file type and uses it for chat links too.

## Try it

Download a raw example from GitHub and save a writable copy in the project
you have open in Codex. On WSL2, use a Linux project. Open the copy from
the project's file tree and [choose the editor](#choose-the-default-viewer)
if needed.

### Web Page Editor example

Open [try-me.html](examples/try-me.html) from the file tree. If an agent
opens a browser tab, ask it to open line 1 for a source tab with the
viewer menu. See [opening HTML files](plugins/web-editor/README.md#open-a-page).

1. Choose **Preview** and look for the green spiral with orange dots.
2. Double-click the second **circle** in the opening paragraph. Type
   `blue ` before it. The draft preview should change immediately.
3. Choose **Review** and inspect the insertion. Try **Rewrite** and **Undo**.
4. Press **⌘S** or **Ctrl+S**, wait for **Saved** and reopen the copy.
   Only the second occurrence should have changed.

### Notebook Editor

Open a copy of [try-me.ipynb](examples/try-me.ipynb). Preview needs [Pandoc](plugins/notebook-editor/README.md#requirements).
The example already contains its plot. You don't need Jupyter or a kernel.

1. Choose **Preview** and click the spiral to enlarge it. Press **Escape**.
2. Double-click the bold word **spiral** in the preview. Edit the word in
   the source and watch the preview update before saving.
3. Choose **Review**, then **Changes only**. Use **Find** to search for
   `orange` in the unchanged final cell.
4. Press **⌘S** or **Ctrl+S**, wait for **Saved** and reopen the file.
   The new wording and the original plot should both be there.
5. Open **Preview** and choose **Cells**. Click the number of the code cell
   and press **C**, then **V**. A second spiral should appear. Choose **Undo**
   to remove the copy or **Save cells** to keep it.

### R Markdown Editor

For plain Markdown, open [try-me.md](examples/try-me.md) and choose **Preview**. You need local
Pandoc to see the table and equation. Edit a bullet and watch the preview update before you save.

For R Markdown, open [try-me.Rmd](examples/try-me.Rmd).

You can edit and save without R. To preview the example, you also need
R, knitr, rmarkdown and Quarto. On macOS the editor uses the Quarto
installation in `/Applications/RStudio.app`. On WSL2 use the Linux versions.

**Only preview projects you trust.** Preview runs R code with your file
permissions. While live preview is active, each save runs that code again.

1. Choose **Preview**. You should see the equation and plot above.
2. Double-click the second **map** in the preview. The cursor should land
   just before that word in the source, between the Markdown asterisks.
   Type `new ` and watch **new map** appear in bold before you save.
3. Change `^2` to `^3` in the plot command. Press **⌘S** or **Ctrl+S**
   and watch the plot change. Wait for **Saved** before closing the tab.
4. Choose **Review** to see the edit. For a file outside Git, the editor
   compares your draft with the text from when you opened the tab.

For pkgdown articles, also install pkgdown, xml2, Pandoc and the packages
used by the article. The [editor guide](plugins/rmd-editor/) covers
rendering, package libraries and [troubleshooting](plugins/rmd-editor/README.md#troubleshooting).

## Pin the marketplace to a commit

A pin applies to every plugin from this marketplace in the current Codex
profile. Set it separately on each machine. Branches and tags can move,
so use the full 40-character ID (SHA) of a commit you've reviewed.
The [example commit](https://github.com/jlmelville/codex-plugins/commit/0552bf0aeb688060faac81995aeb686cb2291043)
predates Find and Replace and inline Rewrite. It installs R Markdown Editor
0.5.0, Notebook Editor 0.2.0 and Web Page Editor 0.2.0. Substitute the
revision you reviewed.

**New installation.** Add the marketplace with `--ref`, install the editor
and restart the desktop app. Then [try the example](#try-it).

```sh
codex plugin marketplace add https://github.com/jlmelville/codex-plugins.git \
  --ref 0552bf0aeb688060faac81995aeb686cb2291043
codex plugin add rmd-editor@james-plugins
```

**Already installed.** Open the desktop agent's `~/.codex/config.toml`
(or `$CODEX_HOME/config.toml` if set). In the existing
`[marketplaces.james-plugins]` section, keep the source settings and add
or replace this line.

```toml
ref = "0552bf0aeb688060faac81995aeb686cb2291043"
```

Save the file and restart the desktop app. In Codex 0.180.0, setting
`auto_update = false` alone still allows updates on startup.

**Update a pinned installation.** Review the [new commits](https://github.com/jlmelville/codex-plugins/commits/main/)
and copy the full SHA of the one you want. Replace the value of `ref` in
`config.toml`, save and restart the app. To resume automatic updates,
remove the `ref` line and restart.

## Update or remove

By default, Codex checks for updates when you restart the desktop app.
Any new commit on the branch you track causes Codex to reinstall **all
installed plugins from this marketplace**, even if only this README changed.

To force an update, refresh the marketplace and reinstall each editor you use.
These commands respect the pin if you set one.

```sh
codex plugin marketplace upgrade james-plugins
codex plugin add web-editor@james-plugins
codex plugin add notebook-editor@james-plugins
codex plugin add rmd-editor@james-plugins
```

To uninstall one editor, use its install command with `remove` in place of
`add`, for example `codex plugin remove web-editor@james-plugins`. If you
no longer use the marketplace, run `codex plugin marketplace remove james-plugins`.

After a manual update or removal, save any open drafts and restart the app.

## Development

Edit the [plugin sources](plugins/) in a checkout. Installed editors have no
npm install step. The following tools are for contributors only.

Each plugin declares its version and display name in `plugin.json`. Its
`mcp.json` starts the executable `./start.sh` in the installed plugin directory.
Keep the executable bit when copying a plugin. Codex supplies a separate
[`PLUGIN_DATA` directory](https://agent-plugins.org/specification#91-subprocess-environment)
for state that survives version updates.

Use Node 24.8 or newer, npm 11, Python 3 with venv, ShellCheck, shfmt, Chrome
and a Pandoc executable on the PATH. The launcher also needs the [platform prerequisites](#install).
The standalone R Markdown runtime is still checked on Node 24.0.0.
From the repository root, set up an isolated environment for Ruff and Air.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --only-binary=:all: -r tools/requirements-check.txt
npm ci --ignore-scripts
npm ci --prefix tools/codemirror --ignore-scripts
npm run check
```

On a Linux machine without Chrome, use the locked Playwright CLI to install
Chromium with `./node_modules/.bin/playwright install chromium` and set
`CHROMIUM_CHANNEL=chromium` for the browser tests.

| Command | Scope |
| --- | --- |
| `npm run format` | Format the web, Python, R and shell sources in place |
| `npm run format:check` | Check formatting without rewriting files |
| `npm run lint` | ESLint, editor script dependencies, HTML validation, Stylelint, Ruff and ShellCheck |
| `npm run sync:shared` | Copy the [shared files](tools/check-ui.mjs) from R Markdown Editor into Notebook and Web Page Editor, then check the UI |
| `npm run metrics` | Inspect dependencies and the most complex functions in each browser UI |
| `npm run check:vendor` | Rebuild all bundles and license notices in memory and compare them byte for byte |
| `npm run test:node` | R Markdown launcher, protocol, review, Find, highlighting and reinstall checks |
| `npm run test:notebook` | Real notebooks, Git, conditional saves, large outputs, Pandoc and reinstall checks |
| `npm run test:browser` | Drive all editors in headless Chrome with disposable Git files and check HTML asset boundaries |
| `TEST_QUARTO=1 npm run test:browser` | Exercise the full local [Quarto preview](plugins/rmd-editor/) on the trusted example |
| `node --test tests/pkgdown.mjs` | Check theme reuse, fresh R results and stylesheet changes locally with the [pkgdown preview prerequisites](#r-markdown-editor-1) |

### Try R Markdown Editor without restarting Codex

For plain Markdown, run `npm run try:editor -- md` with local Pandoc. Edit the temporary copy of
`examples/try-me.md`. **Preview** shows unsaved changes. With the
[optional formatter](plugins/rmd-editor/README.md#plain-markdown) available offline, run
`node --test tests/browser/format-markdown.mjs` to check reflow, Undo and NEWS history.

From a development checkout with the [preview prerequisites](#r-markdown-editor-1),
run `npm run try:editor -- rmd`. Playwright opens a separate Chrome window on
a temporary Git copy of `examples/try-me.Rmd` and prints its path. The
`editor.invalid` address is served in memory. No local web server is needed.

**Preview** runs R through Quarto. **Save** writes to the temporary copy.
Choose **Review** and **Set checkpoint**. Use **Add external edit** in the
trial footer to append a paragraph on disk. **Reload & review** brings the
change into the editor. Now edit a word and add another external edit before
saving. Choose **Save & Preview**, then **Reload & review**. Keep your word,
use the new paragraph from disk and choose **Save & Preview** again. Both
edits should appear in the preview.

In all three standalone trials, adjust the split, pause **Follow**, scroll
both panes and select some saved text. Pause briefly and refresh the browser.
The selection should return. Choose **Preview** to see the restored split
and preview position. Trial preferences and locations use a disposable
directory and disappear when you close the trial.

Refreshing the browser tab discards unsaved edits and the checkpoint.
Closing the tab deletes the copy, including saved edits. Run the command again
to pick up plugin source changes. The trial supplies file selection and
conditional writes. Check viewer routing and permissions in Codex.

### Try Web Page Editor without restarting Codex

Run `npm run try:editor -- html` from the development checkout. It opens
a separate Chrome window with a disposable Git copy of `examples/try-me.html`.
The preview follows your draft with page scripts disabled.

1. Change a heading and save. Choose **Review** and **Set checkpoint**.
2. Edit the first paragraph without saving. Choose **Add external edit** in
   the footer to insert another paragraph on disk.
3. Choose **Reload & review**. Keep your wording and choose **Use disk text**
   for the new paragraph. Check the preview and save. To try another conflict,
   add a second external edit before saving and repeat the review.

The trial needs no web server. Refreshing the browser discards unsaved text
and the checkpoint. Closing the tab removes the temporary copy.

### Try Notebook Editor without restarting Codex

Run `npm run try:editor -- notebook` from the development checkout. Chrome
opens a temporary Git copy of `examples/try-me.ipynb`. Preview uses Pandoc
and the stored plot. The trial never executes notebook cells.

1. Choose **Review** and **Set checkpoint**. Edit a word in the first
   Markdown cell without saving.
2. Choose **Add external edit** in the footer. A second writer adds a
   paragraph to the last Markdown cell on disk.
3. Choose **Reload & review**. Select **Keep my text** for your word and
   **Use disk text** for the new paragraph. To test a second conflict, add
   another external edit before saving. Review the latest changes and save.
4. Check both edits in **Preview**. Refresh the browser to reopen the saved
   copy. Refreshing discards the checkpoint and any unsaved text. Closing
   the tab deletes the copy.

### How the checks work

Each server assembles one offline HTML resource. For R Markdown and Notebook
Editor, ESLint checks the scripts together in template order. The dependency
graph follows references from `app.js`. For Web Page Editor, it follows
imports from `server/main.mjs` and local modules loaded from `ui/boot.js`.
It catches missing files, unused scripts and cycles. It does not infer event
flow or analyze vendored code. Use the complexity report to investigate
responsibilities before introducing another layer.

Browser tests use the real servers, Git, CodeMirror and temporary files.
A small desktop fixture supplies file selection and versioned text writes.
The default R Markdown test uses Pandoc on the saved file and adds
active markup to test preview isolation. Notebook preview uses the real
Pandoc pipeline and stored plot. The HTML tests check repeated words, Windows
line endings, CSS refresh and inert page content. The tests check exact saved bytes, conflicts,
network requests and accessibility in the editor. They do not establish
desktop permissions, full accessibility or pkgdown styling.

CI runs the same checks with privileges dropped inside a Linux network
namespace. Hosted Linux blocks the nested namespace used by Notebook Editor
and Web Page Editor. A test-only launcher verifies isolation before starting
either server.
The runtime launchers remain unchanged by this workaround.

The root lockfile owns developer tools. The [vendor build and review](tools/codemirror/)
owns all shipped JavaScript dependencies. For tool updates, review lockfile
changes and lifecycle scripts, run `npm audit` and `npm audit signatures`, then
repeat the clean install and checks. Keep both dependency trees separate.

For a local install, run `codex plugin marketplace add "$PWD"` from the
checkout in a separate Codex profile. Reinstall after editing the source.
Try the examples above in Codex to verify file routing, permission prompts
and desktop rendering.

## License

[MIT](LICENSE)
