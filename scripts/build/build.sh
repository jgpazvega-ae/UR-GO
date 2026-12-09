#!/usr/bin/env bash
# Builds Core (tsc) and, if Maven is present, the PolyScope 5 client bundle (no SDK required).
set -euo pipefail; cd "$(dirname "$0")/../.."
npm run build
if command -v mvn >/dev/null; then (cd polyscope5 && mvn -q -B package); else echo "mvn not found: skipping PolyScope 5 module" >&2; fi
