# Codex plugins

Small tools for writing in the Codex desktop app.

[**R Markdown Editor**](plugins/rmd-editor/) lets you edit a local `.Rmd`
file beside its rendered preview. Save to refresh the preview, scroll the
source to follow a passage, or double-click a word in the preview to edit it.
For a pkgdown article, the editor builds just that article with its site
styles. Other documents use Quarto.

The [marketplace](.agents/plugins/marketplace.json) is a short list of
plugins in this repository. Codex fetches the repository and installs a
copy of the plugin you choose. There is no separate service, npm install,
front-end build or CDN.

## Install

Use the Codex CLI with `codex plugin` support in the same environment and
profile as the desktop app. Git needs SSH access to this repository.

- **macOS** — The editor uses Node bundled with
  `/Applications/ChatGPT.app`. Standalone preview uses Quarto bundled with
  `/Applications/RStudio.app`.
- **Windows with WSL2** — In the Windows app, [select the WSL agent](https://learn.chatgpt.com/docs/windows/windows-app#windows-subsystem-for-linux-wsl)
  and restart. The terminal setting is separate. Run the commands below
  inside that WSL2 distribution as the same Linux user. Use Linux Git,
  Codex CLI and Node 24 on the agent's PATH. The desktop file handoff
  still needs testing on Windows.

Run once per machine.

```sh
codex plugin marketplace add ssh://git@github.com/jlmelville/codex-plugins.git
codex plugin add rmd-editor@james-plugins
codex plugin list -m james-plugins --json
```

Check that the editor is installed and enabled. If you previously installed
a local copy, save drafts and remove that copy with
`codex plugin remove rmd-editor@james-local` on the original Mac or
`codex plugin remove rmd-editor@rmd-local` for the earlier WSL bundle.
Keep only one copy enabled. Fully quit the desktop app (⌘Q on Mac) and
reopen it.

## Try it

Open a local copy of [try-me.Rmd](examples/try-me.Rmd) in Codex and choose
**R Markdown Editor**. Grant file access, edit a word and press **⌘S** or
**Ctrl+S**. Wait for **Saved** before closing. For a preview, click
**Preview** and double-click the second “map” to jump to it in the source.

**Only preview projects you trust.** Preview executes R code with your file
permissions, including on each save while the pane is open. Source editing
alone needs no R installation. See [the editor guide](plugins/rmd-editor/README.md)
for file access, rendering limits and package library paths.

### Preview requirements

- Use local R, knitr and rmarkdown. For standalone documents use Quarto.
  For pkgdown articles also provide pkgdown, xml2, Pandoc and the packages
  the article uses in the same environment.
- In WSL2 use Linux versions of the tools. The renderer searches
  `/usr/local/bin`, `/usr/bin`, `/bin` and `/opt/quarto/bin`. Check Node
  and network isolation as your usual user.

```sh
node --permission -p 'process.platform + " " + process.version'
/usr/bin/unshare --user --map-current-user --net -- /bin/true
```

Node should report Linux. If the second command fails, preview stops
without retrying with networking enabled. Editing can still work.

## Update or remove

After reviewing changes, refresh the Git marketplace and reinstall the
plugin. Save drafts and restart the desktop app after each change.

```sh
codex plugin marketplace upgrade james-plugins
codex plugin add rmd-editor@james-plugins
```

To uninstall, run `codex plugin remove rmd-editor@james-plugins`.
Remove the catalog with `codex plugin marketplace remove james-plugins`
if you no longer use any of its plugins.

## Development

Edit [the plugin source](plugins/rmd-editor/) in a Git checkout. Run these
checks from the repository root with Node 24 and ShellCheck.

```sh
node --test tests/*.test.mjs
shellcheck -s sh plugins/rmd-editor/*.sh
```

The tests start the configured server and check editor registration,
the UI resource and preview input validation. A test also keeps the
server open across a simulated reinstall. It runs `cat` in place of the
sandbox launcher to check which preview script the child process finds.
Use the example above to check desktop editing and rendering.

For a local install, run `codex plugin marketplace add "$PWD"` from the
checkout in a separate Codex profile. Reinstall after editing the source.
