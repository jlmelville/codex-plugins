# Codex plugins

[**R Markdown Editor**](plugins/rmd-editor/) lets you edit a local `.Rmd`
file in the Codex desktop app with the rendered document alongside it.
Save to refresh the preview. Scroll through the source and the preview
follows along. Double-click a word in the preview to jump to it in the source.

![Highlighted R Markdown source beside its Quarto preview with an equation and plot](examples/rmd-editor.png)

- [Review changes](plugins/rmd-editor/README.md#review-changes) against the last
  Git commit. Fold unchanged text and keep, rewrite or restore each passage.
- [Find](plugins/rmd-editor/README.md#find-in-the-source) searches the whole
  draft, including folded sections.
- The source and Rewrite box [highlight Markdown, R and TeX](plugins/rmd-editor/README.md#syntax-highlighting).
  Both preview formats display equations offline using MathML.

For a [pkgdown article](plugins/rmd-editor/README.md#which-preview-opens),
the editor builds just that article with the site's styles. Other documents
use Quarto. Editing and previewing run locally, with no npm install, CDN or
separate preview server.

## Install

You need Git and a Codex CLI that supports `codex plugin`. Run the commands
below in the same environment and Codex profile as the desktop app.

- **macOS** — The editor uses the copy of Node bundled with
  `/Applications/ChatGPT.app`.
- **Windows with WSL2** — [Set the desktop agent to WSL](https://learn.chatgpt.com/docs/windows/windows-app#windows-subsystem-for-linux-wsl)
  and restart the app. Changing the terminal alone won't switch the agent.
  Use Linux Git, the Linux Codex CLI and Node 24 in the same distribution.
  The agent needs `node` on its PATH even if you only want to edit text.

The [marketplace](.agents/plugins/marketplace.json) lists the plugins in
this repository. The commands below enable automatic updates. If you
prefer to review changes before installing them, [pin the marketplace
to a commit](#pin-the-marketplace-to-a-commit) instead.

```sh
codex plugin marketplace add https://github.com/jlmelville/codex-plugins.git
codex plugin add rmd-editor@james-plugins
```

Save any open drafts, quit the desktop app completely (⌘Q on Mac) and
reopen it.

## Try it

On GitHub, open [try-me.Rmd](examples/try-me.Rmd) and choose **Download
raw file**. Save it in a project you can edit. If you use WSL2, put it in
your Linux project. Open the file in Codex, choose **R Markdown Editor**
and grant access to the file.

You can edit and save without R. To preview the example, you also need
R, knitr, rmarkdown and Quarto. On macOS the editor uses the Quarto
installation in `/Applications/RStudio.app`. On WSL2 use the Linux versions.

**Only preview projects you trust.** Preview runs R code with your file
permissions. While the preview is open, each save runs that code again.

1. Choose **Preview**. You should see the equation and plot above.
2. Double-click the second **map** in the preview. The cursor should land
   just before that word in the source, between the Markdown asterisks.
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
These examples use the
[commit that introduced R Markdown Editor 0.3.2](https://github.com/jlmelville/codex-plugins/commit/d2948d0677b3deb22abd7c8bd3d0219a1053ae78).

**New installation.** Add the marketplace with `--ref`, install the editor
and restart the desktop app. Then [try the example](#try-it).

```sh
codex plugin marketplace add https://github.com/jlmelville/codex-plugins.git \
  --ref d2948d0677b3deb22abd7c8bd3d0219a1053ae78
codex plugin add rmd-editor@james-plugins
```

**Already installed.** Open the desktop agent's `~/.codex/config.toml`
(or `$CODEX_HOME/config.toml` if set). In the existing
`[marketplaces.james-plugins]` section, keep the source settings and add
or replace this line.

```toml
ref = "d2948d0677b3deb22abd7c8bd3d0219a1053ae78"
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

To force an update, refresh the marketplace and reinstall the plugin.
These commands respect the pin if you set one.

```sh
codex plugin marketplace upgrade james-plugins
codex plugin add rmd-editor@james-plugins
```

To uninstall, run `codex plugin remove rmd-editor@james-plugins`. If you
no longer use the marketplace, run `codex plugin marketplace remove james-plugins`.

After a manual update or removal, save any open drafts and restart the app.

## Development

Edit [the plugin source](plugins/rmd-editor/) in a Git checkout. Run these
checks from the repository root with Node 24 and ShellCheck.

```sh
node --test tests/*.test.mjs
shellcheck -s sh plugins/rmd-editor/*.sh
```

The tests start the configured server and check editor registration,
the UI resource, Git comparisons, review decisions, undo, Find, syntax
highlighting and preview input validation. A test keeps the server open
across a simulated reinstall. It runs `cat` in place of the
sandbox launcher to check which preview script the child process finds.
Use the example above to check desktop editing and rendering.

CI also rebuilds the vendored CodeMirror bundle and license notices from
the lockfile and compares them byte for byte. See the
[dependency review](tools/codemirror/) to repeat that check locally.

For a local install, run `codex plugin marketplace add "$PWD"` from the
checkout in a separate Codex profile. Reinstall after editing the source.

## License

[MIT](LICENSE)
