#!/usr/bin/env bash
# Assembles a .urcapx bundle with the same layout/format as the SDK's `package-urcap` (verified by running that tool on
# placeholder files): a gzip-compressed TAR (not a zip) holding, at its root:
#     manifest.yaml | LICENSE | <container folder>/<image>.tar | <web archive folder>/
# The OFFICIAL way is `package-urcap dist target` (@universal-robots/urcap-utils, private registry). This script only mirrors it so
# a bundle can be built where that tool is unavailable. The result has NOT been installed on a PolyScope X simulator.
#
# Prerequisites: the frontend built at polyscopex/frontend/dist/ur-go-frontend (see polyscopex/README.md) and Docker for the image.
# Optional: pass the SDK's manifest-spec JSON as $1 to validate the manifest first.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ "${1:-}" != "" ]; then python3 polyscopex/scripts/validate-manifest.py "$1"; fi
FRONT=polyscopex/frontend/dist/ur-go-frontend
[ -d "$FRONT" ] || { echo "ERROR: $FRONT not found. Build the frontend first (cd polyscopex/frontend && npm install && npm run build)." >&2; exit 1; }
OUT=dist-package; STAGE="$OUT/stage"; rm -rf "$STAGE"; mkdir -p "$STAGE/ur-go-core"
cp polyscopex/manifest.yaml "$STAGE/"; cp -r "$FRONT" "$STAGE/ur-go-frontend"
if [ -f LICENSE ]; then cp LICENSE "$STAGE/LICENSE"; else echo "WARNING: no LICENSE file in the repository; the SDK tooling copies one into the package. Choosing a license is the owner's decision." >&2; fi
command -v docker >/dev/null || { echo "ERROR: docker not found; the bundle needs ur-go-core/ur-go-core.tar" >&2; exit 1; }
docker build -f polyscopex/Dockerfile -t ur-go-core:0.1.0 . && docker save ur-go-core:0.1.0 -o "$STAGE/ur-go-core/ur-go-core.tar"
FILES="manifest.yaml ur-go-core ur-go-frontend"; [ -f "$STAGE/LICENSE" ] && FILES="manifest.yaml LICENSE ur-go-core ur-go-frontend"
tar -czf "$OUT/ur-go-unvalidated.urcapx" -C "$STAGE" $FILES
echo "Created $OUT/ur-go-unvalidated.urcapx (gzip tar, SDK layout; NOT installed/tested on PolyScope X)"
