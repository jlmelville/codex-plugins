#!/bin/sh
# Codex starts this script in the installed plugin directory.
set -eu
case "$(uname -s)" in
  Darwin) runtime=/Applications/ChatGPT.app/Contents/Resources/node ;;
  Linux)  runtime=node ;;
  *) echo "R Markdown Editor requires macOS or a Linux agent in WSL2." >&2; exit 1 ;;
esac

# Before Node 24.2 the entry file also needs an explicit read grant.
exec "$runtime" --permission --disable-sigusr1 --allow-child-process \
  --allow-fs-read=./server.mjs --allow-fs-read=./editor.html ./server.mjs
