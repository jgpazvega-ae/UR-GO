# UR GO for PolyScope X (`.urcapx`)

Independent TypeScript implementation path (not a port of the PolyScope 5 URCap): a **backend container** running the shared UR GO Core
plus a **web frontend** that embeds the Core UI.

## Status (be precise)
| Piece | State |
|---|---|
| `manifest.yaml` | **Structure validated** against the official `manifest-spec-19.15.19.json` (SDK 6.7.115) with `scripts/validate-manifest.py`. Values marked "(unverified)" in the file still need a simulator. |
| Controller services | `urcontrol-rtde` (host name confirmed by the SDK's RTDE sample) and `urcontrol-primary-read-only` (service name valid per the schema; host-name convention assumed). Write-capable services are never requested; the validator enforces it. |
| `contribution.json` | Matches the `applicationNodes` structure used by the SDK samples. **Not runnable yet**: the SDK expects a behavior worker (`ur-go-application-node.worker.js`) and a presenter built with the SDK's Angular/`@universal-robots/contribution-api` tooling. `frontend/web-archive/ur-go-app.js` is a hand-written stand-in and is **not** wired to that API. |
| Backend image (`Dockerfile`) | Written, **never built** (no Docker daemon in the dev environment). Data is not persisted across container updates yet (a `persistent:` mount needs ownership verified on a real system). |
| Whole `.urcapx` | **Never built or installed** on PolyScope X / URSim. `scripts/assemble-urcapx.sh` only mirrors the SDK sample layout. |
| Core in PolyScope X mode | Tested against the simulated Robot API + primary stream (`simulator/integration-tests/polyscopex.test.ts`). |

## Next steps (in order)
1. Get the SDK's private npm packages: they are served from an Azure DevOps registry (`pkgs.dev.azure.com/polyscopex/...`, see the SDK's `install.sh`), not from npmjs.
2. Generate a frontend with the SDK generator (Angular + `contribution-api`), port `ur-go-app.js` (iframe to the container ingress) into it, and replace the stand-in.
3. `docker build`, then `npm run build` with the SDK's `package-urcap`; install on URSim (`npm run install-urcap`).
4. Confirm: Robot API base path (`UR_GO_ROBOT_API_URL`), primary-read-only host name, ingress URL lookup in the frontend, persistent-mount ownership.

## SDK license: read before touching SDK files
The SDK and its samples are under **Universal Robots' License Terms for SDKs** (`LICENSE.md` in the SDK repo): no reverse engineering (except non-compiled sample sources), no copying into places that violate its terms, notices must be kept, and the licensee must not use it for products that compete with Universal Robots' without permission. **Do not commit SDK files, the manifest schema or generated SDK scaffolding to this (public) repository** - `.gitignore` blocks the usual names. Our scripts take the path to your local copy of the SDK instead. Check that your use fits the terms (or ask `legal@universal-robots.com`) before distributing a build.

## Build (on a machine with the SDK)
1. Validate the manifest: `python3 polyscopex/scripts/validate-manifest.py <sdk>/manifest-spec-19.15.19.json` (needs `pip install pyyaml jsonschema`).
2. `docker build -f polyscopex/Dockerfile -t ur-go-core:0.1.0 .` from the repo root.
3. Frontend + packaging with the SDK tooling (see Next steps), then install on a PolyScope X simulator first.

Ollama is **not** inside the URCap: set `ai.endpoint` (UR_GO_OLLAMA_URL) to a host on the robot's trusted network. Never expose Ollama publicly.
