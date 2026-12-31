# Web Page Editor

Edit a local `.html` or `.htm` file in the Codex desktop app. The source and a
static preview sit side by side, or stack in a narrow tab. Preview reflects
unsaved edits. Only **Save** writes the file.

![HTML source and the rendered spiral diagram in Web Page Editor](../../examples/web-editor.png)

[Remember my place](../../README.md#remember-my-place) restores positions and
layout on reopening a saved document. Save your edits before closing.

## Open a page

[Install the editor](../../README.md#install) and try
[the example](../../README.md#web-page-editor-example) in a writable project.
Open the file from the project tree. In a built-in file tab, click the arrow
beside **Open** or check **Download**. Under **Open in ChatGPT**, choose
**Web Page Editor**. Grant access when prompted. Codex remembers the
viewer separately for each extension. Choose **Built-in** to switch back.

If you see an address bar, you have a browser tab. Clicking a plain local
file link in chat can use your preferred viewer. On Mac, asking an agent to
open an HTML path directly can still open the browser. Ask it to open line 1
to get a source tab with the viewer menu.

## Edit and preview

- Choose **Preview**. Scroll the source or move the caret to follow it in
  the preview. Double-click a word in the preview to jump to its position
  in the source. Incomplete tags and HTML entities can make this approximate.
- [Drag the divider](../../README.md#resize-and-pause-preview-scrolling)
  to resize the panes. Uncheck **Follow** to keep one section in view
  while editing elsewhere on the page.
- Choose **Fit**, **Mobile**, **Tablet** or **Desktop** to check the layout
  at different widths. Choose **Refresh** to reload assets changed on disk.
- Toggle **Outline** with the button or **F8**. Browse headings or type to
  include link text in the search. Click a result or use the arrow keys and
  **Enter** to edit the text, even in a folded section. Links stay inert.
  The panel keeps your filter until you close it. Press **Escape** in the
  search field to close it.
- Use the back arrow or **Shift+F8** to retrace outline jumps. The previous
  selection follows edits in this tab. Reloading replacement text from disk
  clears the trail.
- **Find** searches the draft, including folded text. Use **Enter** and
  **Shift+Enter** to move between matches. **Escape** returns to the source.
  [Replace…](../../README.md#find-and-replace) includes tag names and attributes.
  In **Review all…**, uncheck any markup you want to preserve.
- **Review** compares the draft with the file in Git HEAD, or with the text
  at open when Git has no readable copy. **Changes only** folds unchanged
  lines. Use the [Change list](../../README.md#review-a-round-of-edits) to filter
  groups and **F7** or **Shift+F7** to step through them. Keep, rewrite inline or
  restore each passage, including deletions. Undo reverses a review decision.
  **Rewrite** shows the original source above the proposed wording.
  Press **⌘/Ctrl+Enter** to keep the rewrite or **Escape** to cancel.
  Keeping an edit changes the comparison for this tab. Git stays untouched.
- Choose **Save** or press **⌘S** or **Ctrl+S**. Wait for **Saved** before
  closing. A missing versioned write grant or mixed line endings make
  the page read-only.

## Review another writer's edits

1. Save your own changes. Optionally choose **Review** and **Set checkpoint**
   to compare several rounds of edits against the same starting point.
2. Choose **Reload & review** to check the selected HTML file. With a clean
   draft, the editor keeps the previous text as **Before reload** for the
   latest round. A manual checkpoint takes priority if set. Use **Compare
   with** to switch between them or compare with Git. Both checkpoints
   disappear when you refresh or close the tab.
3. With unsaved changes, the editor keeps your draft and compares it with
   **Disk · at last read**. Choose **Keep my text**, **Use disk text** or
   **Rewrite** for each difference. A new paragraph from the other writer
   appears as **Disk only**. Choose **Use disk text** to bring it into your
   draft. The preview updates before you save.
4. Choose **Save**. If a decision is missing, saving returns you to it.
   **Undo** or further typing can reopen a difference. If the file changed
   again, choose **Reload & review** to compare with the latest version.

If you need to move the draft elsewhere, **Copy draft** selects all the
source, including folded lines. Use **⌘C** or **Ctrl+C** to copy it.
**Refresh** in the preview reloads local assets. Use **Reload & review**
for changes to the HTML itself.

## What the preview shows

Use the editor for authored HTML in trusted projects. It saves the source
text directly. It does not regenerate a site or publish changes. If a build
tool generates the page, the next build could overwrite your edits.

The editor parses the draft locally and copies supported markup into a
script-disabled frame. Local stylesheets, fonts, common images and simple
inline SVG are supported. Links are inert. Scripts, embeds, JavaScript-driven
widgets, noscript fallbacks, remote resources, responsive image sources,
CSS imports and complex CSS URLs are omitted. Check interactive behavior
in a browser separately.

The helper reads presentation files from the nearest enclosing folder with
`.git` or `.nojekyll`, falling back to the page's folder. Root-relative paths
start there. Hidden paths, symbolic links and multiply linked files are
excluded. The helper runs with your local file permissions. These path checks
assume the site is not being changed maliciously while you work.

Expand **missing assets** above the preview to see which references the
editor skipped and why. The first batch gives local stylesheets priority
over images. The second resolves literal CSS URLs in those sheets, `<style>`
blocks and inline `style` attributes. Each batch allows up to 128 distinct
references and 4 MiB of encoded assets. Editing prose leaves those choices
intact. After fixing a file on disk, choose **Refresh** to check again.

## Requirements

The browser dependencies and their [MIT notices](vendor/LICENSES.txt) ship
with the editor. No npm install or local web server is needed. Review uses
`/usr/bin/git`.

- On **macOS**, the launcher uses Node bundled with `/Applications/ChatGPT.app`
  and denies network access with `sandbox-exec`.
- On **Windows with WSL2**, use the Linux agent and Linux Node on its PATH.
  Node 24 is the development and CI version. The launcher requires
  `/usr/bin/unshare` from util-linux and permission to create an isolated
  network namespace. Check this in the same distribution with the command
  below. It should exit successfully. The launcher stops if isolation fails.

```sh
/usr/bin/unshare --user --map-current-user --net -- node --version
```
