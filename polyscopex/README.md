# UR GO for PolyScope X (`.urcapx`)

Independent TypeScript implementation path (not a port of the PolyScope 5 URCap): a **backend container** running the shared UR GO Core
plus a **web frontend** that embeds the Core UI.

## Status (be precise)
| Piece | State |
|---|---|
| `manifest.yaml` | **Accepted by the official SDK validator** (`validate-manifest` from `@universal-robots/urcap-utils` 2.4.2, against `manifest-spec-19.15.19.json`; the previous manifest was rejected). Values marked "(unverified)" in the file still need a simulator. |
| Controller services | `urcontrol-rtde` (host name confirmed by the SDK's RTDE sample) and `urcontrol-primary-read-only` (valid per the schema; host-name convention assumed). Write-capable services are never requested; `scripts/validate-manifest.py` enforces it. |
| `frontend/` (application node) | Written to the SDK contract (node type, `applicationNode`/`applicationAPI`, `getContainerContributionURL`, behavior worker with an **empty** script preamble). The presenter component was exercised in Chromium with a mocked API (iframe URL/sandbox, fallback, no HTML injection). **Bundled with webpack** (`npm install && npm run build` works with the SDK's private registry) but **never loaded by PolyScope X** (no PolyScope X simulator was available). |
| Backend image (`Dockerfile`) | Built and run (alpine, node 22): starts, serves the UI, and connected over RTDE + Dashboard + read-only primary to a real URSim 5.26 controller. Not run inside PolyScope X. Data is not persisted across container updates yet (a `persistent:` mount needs ownership verified on a real system). |
| `.urcapx` | Built with the official `package-urcap` (`urcap-utils`): it is a **gzip tar** with `manifest.yaml`, `LICENSE`, `<container>/<image>.tar`, `<webarchive>/`. `scripts/assemble-urcapx.sh` mirrors that. **Never installed on PolyScope X / URSim X.** |
| Core in PolyScope X mode | Tested against the simulated Robot API + primary stream (`simulator/integration-tests/polyscopex.test.ts`). |

## Next steps (in order)
1. Install the frontend dependencies and build: `cd polyscopex/frontend && npm install && npm run build`. The `@universal-robots/*` packages come from the SDK's private npm registry (`npm config set @universal-robots:registry https://pkgs.dev.azure.com/polyscopex/api/_packaging/polyscopex/npm/registry/`; do **not** copy the SDK's `strict-ssl false`). The registry hands out package files from several Azure blob storage hosts whose names vary (`*.blob.core.windows.net`), which a strict network allowlist blocks one by one - build on a machine without that restriction.
2. `docker build -f polyscopex/Dockerfile -t ur-go-core:0.1.0 .`
3. Package (official: `package-urcap dist target`; or `scripts/assemble-urcapx.sh <schema>`), then install on URSim (`install-urcap`).
4. Confirm: Robot API base path (`UR_GO_ROBOT_API_URL`), primary-read-only host name, `image` form (the SDK generator emits a tag such as `name:latest`, the official samples and the schema use a path inside the archive - both package, we follow the schema), persistent-mount ownership, and choose a LICENSE (the package tooling copies one).

## SDK license: read before touching SDK files
The SDK and its samples are under **Universal Robots' License Terms for SDKs** (`LICENSE.md` in the SDK repo): no reverse engineering (except non-compiled sample sources), no copying into places that violate its terms, notices must be kept, and the licensee must not use it for products that compete with Universal Robots' without permission. **Do not commit SDK files, the manifest schema or generated SDK scaffolding to this (public) repository** - `.gitignore` blocks the usual names. Our scripts take the path to your local copy of the SDK instead. Check that your use fits the terms (or ask `legal@universal-robots.com`) before distributing a build.

## Build (on a machine with the SDK)
1. Validate the manifest: `npx validate-manifest polyscopex/manifest.yaml <sdk>/manifest-spec-19.15.19.json` (official), or `python3 polyscopex/scripts/validate-manifest.py <sdk>/manifest-spec-19.15.19.json` (needs `pip install pyyaml jsonschema`; also enforces read-only services).
2. `docker build -f polyscopex/Dockerfile -t ur-go-core:0.1.0 .` from the repo root.
3. Frontend + packaging with the SDK tooling (see Next steps), then install on a PolyScope X simulator first.

Ollama is **not** inside the URCap: set `ai.endpoint` (UR_GO_OLLAMA_URL) to a host on the robot's trusted network. Never expose Ollama publicly.
