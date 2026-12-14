#!/usr/bin/env bash
# Build the console, put it under the landing at /dashboard/, and deploy both to Vercel as one static site.
# Usage: scripts/deploy-site.sh            (production)
#        scripts/deploy-site.sh --preview  (preview URL only)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${TMPDIR:-/tmp}/twofer-vercel"

(cd "$ROOT/dashboard" && npm run build >/dev/null)

rm -rf "$OUT/.vercel/output"
mkdir -p "$OUT/.vercel/output/static"
cp -R "$ROOT/web/." "$OUT/.vercel/output/static/"
cp -R "$ROOT/dashboard/dist" "$OUT/.vercel/output/static/dashboard"
cat > "$OUT/.vercel/output/config.json" <<'JSON'
{
  "version": 3,
  "routes": [
    { "handle": "filesystem" },
    { "src": "/dashboard/?$", "dest": "/dashboard/index.html" }
  ]
}
JSON

cd "$OUT"
[ -f .vercel/project.json ] || vercel link --yes --project twofer >/dev/null
if [ "${1:-}" = "--preview" ]; then
  vercel deploy --prebuilt --yes
else
  vercel deploy --prebuilt --prod --yes
fi
