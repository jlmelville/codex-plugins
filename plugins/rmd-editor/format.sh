#!/bin/sh
# Called only by the offline launcher. Keep the real file and its directory
# out of both the formatter arguments and the working directory.
set -eu
umask 077
case "$1" in
  NEWS.md | draft.md) ;;
  *) exit 1 ;;
esac
helper="$HOME/.agents/skills/technical-writing/scripts/format-markdown.py"
test -f "$helper"
dir=$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/markdown-format.XXXXXXXX")
trap '/bin/rm -rf "$dir"' EXIT
trap 'exit 1' HUP INT TERM
cd "$dir"
/bin/cat >"$1"
/usr/bin/python3 -IBS "$helper" --write "$1" >/dev/null
/bin/cat "$1"
