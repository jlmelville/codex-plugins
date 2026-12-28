# CodeMirror for the editors

Each installed plugin includes a readable browser bundle and MIT notices.
See [Web Page Editor](../../plugins/web-editor/vendor/),
[R Markdown Editor](../../plugins/rmd-editor/vendor/) and
[Notebook Editor](../../plugins/notebook-editor/vendor/). There is no install step on
the user's machine. Only maintainers rebuilding or checking the bundle need npm.

## Reproduce the bundle

From this directory, with Node 24 or later and npm 11, run

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm audit --ignore-scripts
npm audit signatures --ignore-scripts
npm ls --all
node vendor.mjs --check
```

The first four commands use the npm registry. The last compares the generated files
byte for byte without a network connection. The script wraps the selected
CommonJS entry points in functions, trims trailing spaces and supplies
local module lookup. It runs none of the package code. It escapes the
literal less-than sign in the Markdown parser's HTML comment pattern
so the browser can safely read it in an inline script.

## Reviewing an update

1. Pin the direct versions in `package.json` and regenerate the lock with
   lifecycle scripts disabled. Inspect every added or changed package,
   including transitives, registry URLs, integrity values, maintainer,
   repository, licence and scripts. Compare the actual entry points.
2. Repeat the npm checks above. Review the code for external module loads,
   dynamic code execution, network and storage access, clipboard handling,
   unsafe DOM insertion and browser or Node privileges. Resolve unexpected
   findings before building. A valid registry signature verifies distribution
   integrity. It does not establish the safety of the code.
3. Run `node vendor.mjs`, inspect the diff including notices, then repeat
   the clean build check. Run [the tests](../../README.md#development) and
   exercise the editor offline with browser requests blocked.

## Initial review, 2026-12-27

The initial lockfile pinned 13 packages with SHA-512 integrity
values. The direct dependencies were CodeMirror state, view, commands and
merge. The rest provide language and parser support, Unicode grapheme
boundaries, styles, DOM elements and keyboard handling. All are MIT licensed.

npm verified all 13 registry signatures and reported no known vulnerabilities
at review time. The CommonJS entry points use local package imports. The
view handles user clipboard events, reads browser capabilities and creates
empty image elements around inline widgets. Style-mod injects local CSS.
The Lezer LR parser checks an optional Node debug variable and is not
loaded by the four entry points. The targeted review found no external
loads, network clients, persistent storage or dynamic code evaluation.
The browser exercise made no network requests. These checks are scoped
to the pinned release and do not constitute a full source audit.

## Find, 2026-12-27

The [lockfile](package-lock.json) adds only @codemirror/search 6.7.3
(MIT, Marijn Haverbeke). It imports the existing state, view and crelt
packages. The registry integrity value matched the lock. Installation ran
with lifecycle scripts disabled. npm verified all 14 registry signatures
and reported no known vulnerabilities at review time.

The CommonJS entry point provides local search, selection, panel and
replacement commands. Find uses literal queries and a custom panel.
The editor does not register the search keymap or expose replacement
or regular expression controls. A targeted inspection found no network
clients, persistent storage, clipboard access, external loads, HTML
insertion or dynamic code execution in the new module.

## Syntax highlighting, 2026-12-27

The two new packages are @lezer/markdown 1.8.3 and
@codemirror/legacy-modes 6.5.5 (MIT, Marijn Haverbeke). The bundle
includes the Markdown parser and just the R, sTeX and YAML mode files.
The language, common and highlight packages already in the lockfile
are now direct dependencies. All 14 existing versions stayed pinned.

The registry integrity values matched the lockfile. Installation used
disabled lifecycle scripts. npm verified all 16 signatures and reported
no known vulnerabilities at review time. The Markdown entry point
imports the existing Lezer common and highlight packages. The three
mode files are self-contained. A targeted review of these four files
found no external loads, network or storage access, clipboard handling,
HTML insertion or dynamic evaluation. The editor and Rewrite ran with
browser requests blocked.

## Notebook Editor, 2026-12-28

Notebook Editor adds `mode/python.cjs` from the already pinned MIT package
`@codemirror/legacy-modes` 6.5.5. The SHA-256 of that input is
`b5281e139316ef3f88eae169d078f86b313a0359ff490220da98193f88227da4`.
The tokenizer uses local parser state and string matching to highlight
Python in code cells, Markdown fences and rewrites. It never executes
Python. The source review found no network, file or storage access.
Both bundles reproduced offline with the existing 16 packages and notices.

## Web Page Editor, 2026-12-28

The only new dependency is `@lezer/html` 1.3.14 (MIT, Marijn Haverbeke).
Its CommonJS entry point has SHA-256
`b6ec59482de84ec81e974619ca30e0074d5d52b0246a5d80e08ef4d900a800c9`.
The HTML grammar handles incomplete tags and supplies the source spans
used by highlighting, preview and word navigation. It imports the existing
Lezer LR, common and highlight packages. A targeted review of the parser
found no network, storage or dynamic code execution. Page scripts are
excluded separately by the editor's preview code.

The combined lock preserves all previous versions and integrity pins.
npm verified 17 registry signatures and reported no known vulnerabilities
at review time. The HTML bundle contains 15 packages, omitting the Markdown
parser and legacy modes. Neither other editor includes the HTML parser.
Their existing bundles and licence notices reproduced byte for byte.
