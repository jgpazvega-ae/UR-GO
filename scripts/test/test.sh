#!/usr/bin/env bash
# Runs all tests. Real-Ollama test runs only if UR_GO_E2E_OLLAMA is set (e.g. http://127.0.0.1:11434).
set -euo pipefail; cd "$(dirname "$0")/../.."
npm test
if command -v mvn >/dev/null; then (cd polyscope5 && mvn -B test); fi
