# UR GO for PolyScope X (`.urcapx`)

Independent TypeScript implementation path (not a port of the PolyScope 5 URCap): a **backend container** running the shared UR GO Core
plus a small **web frontend** that embeds the Core UI.

**Status: Implemented, NOT tested on the SDK.** The PolyScope X SDK (v0.22) could not be downloaded and no Docker daemon was available
in the build environment, so `manifest.yaml`, `contribution.json`, the Dockerfile and the web component were written from the public
documentation and are **unvalidated**. What *is* tested: the Core's PolyScope X mode (read-only Robot API source, GET-only allowlist) against a
simulated Robot API - see `simulator/integration-tests/polyscopex.test.ts`.

## Build (on a machine with the SDK)
1. Install the SDK dev container (see UR SDK docs); copy this folder into the SDK project template and reconcile field names.
2. `docker build -f polyscopex/Dockerfile -t ur-go-core:0.1.0 .` from the repo root.
3. `npm run build` in the SDK to produce the `.urcapx`; install on a PolyScope X simulator first.
4. `scripts/assemble-urcapx.sh` produces only an unvalidated bundle for inspection.

Ollama is **not** inside the URCap: set `ai.ollamaUrl` (UR_GO_OLLAMA_URL) to a host on the robot's trusted network. Never expose Ollama publicly.
