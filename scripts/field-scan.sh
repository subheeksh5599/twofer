#!/usr/bin/env bash
# Repeat the field scan in docs/EVIDENCE.md.
# Finds public repos about Pharos 0x53 sponsorship created after a date, clones them shallowly,
# and counts how many willPay contracts read the sender's code, decode a batch, or constrain an
# approve spender. Prints counts only, never repository names.
#
# Needs: gh (logged in), git, rg (ripgrep).
# Usage: scripts/field-scan.sh [since-date]   default 2026-11-01
set -euo pipefail

SINCE="${1:-2026-11-01}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

queries=(
  "pharos sponsor" "pharos gasless" "pharos 0x53" "pharos willPay" "pharos sponsored"
  "pharos paymaster" "pharos gas" "pharos atlantic" "willPay" "gasless pharos"
  "pharos quota" "pharos relayer"
)

: > "$WORK/repos.txt"
for q in "${queries[@]}"; do
  gh api -X GET search/repositories -f q="$q created:>$SINCE" -f per_page=100 \
    --jq '.items[].full_name' >> "$WORK/repos.txt"
  sleep 3   # stay under the search API rate limit
done
sort -u -o "$WORK/repos.txt" "$WORK/repos.txt"

mkdir -p "$WORK/src"
while read -r repo; do
  git clone -q --depth 1 "https://github.com/$repo" "$WORK/src/${repo//\//_}" 2>/dev/null || true
done < "$WORK/repos.txt"

cd "$WORK/src"
G=(--glob '!node_modules' --glob '!**/lib/**' --glob '!**/out/**' --glob '!**/cache/**' -g '*.sol')

# Only contracts that implement willPay count. (A while-read loop, not mapfile: macOS ships bash 3.2.)
willpay=()
while IFS= read -r f; do willpay+=("$f"); done < <(rg -l "${G[@]}" 'function willPay' . 2>/dev/null || true)

count_matching() {
  local pattern="$1" n=0 f
  for f in ${willpay[@]+"${willpay[@]}"}; do
    rg -q -i "$pattern" "$f" && n=$((n + 1))
  done
  echo "$n"
}

echo "repositories found:            $(wc -l < "$WORK/repos.txt" | tr -d ' ')"
echo "repositories cloned:           $(ls | wc -l | tr -d ' ')"
echo "willPay contract files:        ${#willpay[@]}"
echo "  read the sender's code:      $(count_matching 'sender\.code|\.codehash|extcodehash|extcodecopy')"
echo "  decode a batch:              $(count_matching 'executeBatch|abi\.decode\([^)]*Call\[\]|0xe9ae5c53')"
echo "  constrain an approve spender: $(count_matching 'spender')"
echo "files mentioning ef0100:       $(rg -l -i --glob '!node_modules' --glob '!**/lib/**' 'ef0100' . 2>/dev/null | wc -l | tr -d ' ')"
