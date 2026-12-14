#!/usr/bin/env bash
# Creates a draft release for the pushed tag, with every installer under the given folder.
# Notes come from the CHANGELOG.md section of that version.
set -euo pipefail

folder="$1"
tag="$GITHUB_REF_NAME"
version="${tag#v}"

files=()
while IFS= read -r -d '' file; do files+=("$file"); done \
  < <(find "$folder" -type f \( -name '*.exe' -o -name '*.msi' -o -name '*.dmg' \) -print0 | sort -z)
if [ "${#files[@]}" -eq 0 ]; then
  echo "no installers under $folder" >&2
  exit 1
fi

notes="$(mktemp)"
awk -v version="$version" '$1 == "##" { on = ($2 == version); next } on' CHANGELOG.md > "$notes"
if ! grep -q '[^[:space:]]' "$notes"; then
  echo "CHANGELOG.md has no section for $version" >&2
  exit 1
fi
cat >> "$notes" <<NOTES

### These builds are not signed

Neither Apple nor Microsoft can tell who built them, so your system warns on first start. What to do: [unsigned builds](https://github.com/$GITHUB_REPOSITORY/blob/$tag/docs/installation.md#unsigned-builds).
NOTES

gh release create "$tag" --verify-tag --draft --title "agentmessage $version" --notes-file "$notes" "${files[@]}"
