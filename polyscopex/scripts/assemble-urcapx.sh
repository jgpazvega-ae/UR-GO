#!/usr/bin/env bash
# Assembles a .urcapx bundle using the layout the PolyScope X SDK samples use:
#   manifest.yaml | <webArchive folder>/ | <container folder>/<image>.tar
# The OFFICIAL build is `npm run build` (package-urcap) in an SDK project; this script only mirrors the layout so the bundle can
# be inspected. It has NOT been installed on a PolyScope X simulator. Optional: pass the SDK's manifest-spec JSON to validate first:
#   polyscopex/scripts/assemble-urcapx.sh /path/to/manifest-spec-19.15.19.json
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ "${1:-}" != "" ]; then python3 polyscopex/scripts/validate-manifest.py "$1"; fi
OUT=dist-package; STAGE="$OUT/stage"; rm -rf "$STAGE"; mkdir -p "$STAGE/ur-go-frontend" "$STAGE/ur-go-core"
cp polyscopex/manifest.yaml "$STAGE/"
cp -r polyscopex/frontend/web-archive/. "$STAGE/ur-go-frontend/"
if command -v docker >/dev/null; then
  docker build -f polyscopex/Dockerfile -t ur-go-core:0.1.0 . && docker save ur-go-core:0.1.0 -o "$STAGE/ur-go-core/ur-go-core.tar"
else echo "WARNING: docker not found - bundle has no backend image (ur-go-core/ur-go-core.tar)" >&2; fi
(cd "$STAGE" && zip -qr ../ur-go-unvalidated.urcapx .)
echo "Created $OUT/ur-go-unvalidated.urcapx (layout mirrors the SDK samples; NOT installed/tested on PolyScope X)"
