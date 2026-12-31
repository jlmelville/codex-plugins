#!/bin/sh
set -eu
case "$(/usr/bin/uname -s)" in
  Darwin)
    exec /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network*)' \
      /Applications/ChatGPT.app/Contents/Resources/node ./server/main.mjs
    ;;
  Linux)
    exec /usr/bin/unshare --user --map-current-user --net -- node ./server/main.mjs
    ;;
  *)
    echo "Web Page Editor needs macOS or a Linux agent in WSL2." >&2
    exit 1
    ;;
esac
