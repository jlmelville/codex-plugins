#!/bin/sh
# Called only by the local preview tool under the platform's network restriction.
set -eu

if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
  echo "Select an existing local R Markdown file." >&2
  exit 1
fi
src=$1
dir=${src%/*}
# Keep locally built packages out of the user's normal R library.
if [ "$(uname -s)" = Darwin ]; then
  cache=$HOME/Library/Caches
  quarto=/Applications/RStudio.app/Contents/Resources/app/quarto/bin/quarto
else
  cache=${XDG_CACHE_HOME:-$HOME/.cache}
  quarto=quarto
fi
export R_LIBS="$cache/rmd-editor/R-library${R_LIBS:+:$R_LIBS}"

# Both renderers can write beside the input. Give them a private copy.
work=$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/rmd-preview.XXXXXXXX")
trap '/bin/rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
input=$work
root=${dir%/vignettes/articles}
if [ "$root" != "$dir" ] && [ -f "$root/DESCRIPTION" ] && [ -f "$root/_pkgdown.yml" ]; then
  input=$work/vignettes/articles
  /bin/mkdir -p "$input"
  for item in DESCRIPTION NAMESPACE NEWS.md _pkgdown.yml pkgdown man; do
    if [ -e "$root/$item" ]; then /bin/cp -R "$root/$item" "$work/"; fi
  done
fi

/bin/cp "$src" "$input/"
# Only render the private disk copy. Stdin is an equality check against the
# tab's last confirmed text and is never used as executable input.
if ! /usr/bin/cmp -s "$input/${src##*/}" -; then
  echo "Source changed before preview." >&2
  exit 42
fi
exec </dev/null
for css in "$dir"/*.css; do
  if [ -f "$css" ]; then /bin/cp "$css" "$input/"; fi
done
if [ -d "$dir/figures" ]; then
  /bin/cp -R "$dir/figures" "$input/"
fi

# Both renderers pass these preview-only options to their existing Pandoc run.
set -- --lua-filter "$PWD/math.lua" --include-in-header "$PWD/math.html"
# An explicit wait lets the shell clean up on TERM even if the renderer
# ignores it and the process group needs a later KILL.
if [ "$input" != "$work" ]; then
  RMD_ARTICLE="$src" Rscript --vanilla ./pkgdown.R "$work" "${src##*/}" "$@" &
else
  if ! command -v "$quarto" >/dev/null 2>&1; then
    echo "Cannot find Quarto on the preview path." >&2
    exit 1
  fi
  cd "$work"
  "$quarto" render "$work/${src##*/}" --to html --output - --embed-resources --execute-dir "$dir" \
    -M html-math-method:mathml "$@" &
fi
wait "$!"
