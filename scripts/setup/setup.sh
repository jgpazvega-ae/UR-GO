#!/usr/bin/env bash
# Installs Core dependencies (dev only: typescript, @types/node) and builds.
set -euo pipefail; cd "$(dirname "$0")/../.."
node -v | grep -qE '^v(2[2-9]|[3-9][0-9])' || { echo "Node 22+ required" >&2; exit 1; }
npm install --no-audit --no-fund && npm run build
echo "Core built. Start: npm start   (config: UR_GO_CONFIG or .ur-go-data/config.json)"
