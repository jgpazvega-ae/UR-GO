#!/usr/bin/env bash
# Assembles an UNVALIDATED .urcapx bundle. The official build is `npm run build` in the PolyScope X SDK dev container.
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=dist-package; mkdir -p "$OUT/stage"
cp polyscopex/manifest.yaml "$OUT/stage/"; cp -r polyscopex/frontend "$OUT/stage/"
if command -v docker >/dev/null; then docker build -f polyscopex/Dockerfile -t ur-go-core:0.1.0 . && docker save ur-go-core:0.1.0 -o "$OUT/stage/ur-go-core.tar"
else echo "WARNING: docker not found - bundle has no backend image" >&2; fi
(cd "$OUT/stage" && zip -qr ../ur-go-unvalidated.urcapx .)
echo "Created $OUT/ur-go-unvalidated.urcapx (NOT validated against the official SDK)"
