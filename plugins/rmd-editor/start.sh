#!/bin/sh
# Codex starts this script in the installed plugin directory.
set -eu
case "$(uname -s)" in
  Darwin) runtime=/Applications/ChatGPT.app/Contents/Resources/node ;;
  Linux) runtime=node ;;
  *)
    echo "R Markdown Editor requires macOS or a Linux agent in WSL2." >&2
    exit 1
    ;;
esac

# Only grant access to the data directory supplied by the plugin host.
# Resolve it first and reject root or Node permission wildcards.
set --
case ${PLUGIN_DATA:-} in
  /*) PLUGIN_DATA=$(cd -P "$PLUGIN_DATA" 2>/dev/null && pwd -P) || PLUGIN_DATA= ;;
  *) PLUGIN_DATA= ;;
esac
case $PLUGIN_DATA in
  '' | / | // | *'*'*) unset PLUGIN_DATA ;;
  *) set -- "--allow-fs-read=$PLUGIN_DATA" "--allow-fs-write=$PLUGIN_DATA" ;;
esac

# One private asset snapshot per server.
RMD_THEME_CACHE=$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/rmd-theme.XXXXXXXX") || RMD_THEME_CACHE=
export RMD_THEME_CACHE
trap 'if [ -n "$RMD_THEME_CACHE" ]; then /bin/rm -rf "$RMD_THEME_CACHE"; fi' EXIT

# Save the MCP pipe before POSIX shells redirect background stdin to /dev/null.
exec 3<&0
# Before Node 24.2 the entry file also needs an explicit read grant.
"$runtime" --permission --disable-sigusr1 --allow-child-process "$@" \
  --allow-fs-read=./plugin.json \
  --allow-fs-read=./renderer.mjs --allow-fs-read=./server.mjs --allow-fs-read=./editor.html \
  --allow-fs-read=./editor.css --allow-fs-read=./app.js --allow-fs-read=./toolbar.js \
  --allow-fs-read=./panes.css --allow-fs-read=./panes.js \
  --allow-fs-read=./place.js --allow-fs-read=./place.mjs \
  --allow-fs-read=./markdown.js --allow-fs-read=./notes.js --allow-fs-read=./notes.mjs \
  --allow-fs-read=./plain.js --allow-fs-read=./markdown.css --allow-fs-read=./format.js \
  --allow-fs-read=./disk.js --allow-fs-read=./host.js --allow-fs-read=./mapping.js --allow-fs-read=./draft.js \
  --allow-fs-read=./vendor/codemirror.js --allow-fs-read=./review.js \
  --allow-fs-read=./locations.js --allow-fs-read=./outline.js \
  --allow-fs-read=./passages.js --allow-fs-read=./changes.js \
  --allow-fs-read=./parts.js \
  --allow-fs-read=./replace.js --allow-fs-read=./find.js --allow-fs-read=./syntax.js ./server.mjs <&3 3<&- &
server=$!
trap 'kill "$server" 2>/dev/null || true' HUP INT TERM
wait "$server"
