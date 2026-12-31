#!/bin/sh
set -eu
# Isolated Python ignores user packages, local imports and PYTHON* variables.
set -- /usr/bin/python3 -I -B -S ./server.py
case "$(/usr/bin/uname -s)" in
  Darwin) exec /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network*)' "$@" ;;
  Linux) exec /usr/bin/unshare --user --map-current-user --net -- "$@" ;;
  *)
    echo "Notebook Editor requires macOS or a Linux agent in WSL2." >&2
    exit 1
    ;;
esac
