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

# Before Node 24.2 the entry file also needs an explicit read grant.
exec "$runtime" --permission --disable-sigusr1 --allow-child-process \
  --allow-fs-read=./.codex-plugin/plugin.json \
  --allow-fs-read=./renderer.mjs --allow-fs-read=./server.mjs --allow-fs-read=./editor.html \
  --allow-fs-read=./editor.css --allow-fs-read=./app.js \
  --allow-fs-read=./disk.js --allow-fs-read=./host.js --allow-fs-read=./mapping.js \
  --allow-fs-read=./vendor/codemirror.js --allow-fs-read=./review.js \
  --allow-fs-read=./locations.js --allow-fs-read=./outline.js \
  --allow-fs-read=./passages.js --allow-fs-read=./changes.js \
  --allow-fs-read=./replace.js --allow-fs-read=./find.js --allow-fs-read=./syntax.js ./server.mjs
