#!/usr/bin/env bash
# PS5: `.urcap` needs the UR SDK jar installed locally (see polyscope5/README.md). PSX: see polyscopex/README.md.
set -euo pipefail; cd "$(dirname "$0")/../.."
(cd polyscope5 && mvn -B package -Purcap)
echo "PolyScope X: run polyscopex/scripts/assemble-urcapx.sh (unvalidated) or the SDK build."
