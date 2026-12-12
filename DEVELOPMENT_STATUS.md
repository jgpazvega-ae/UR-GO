# Development status
**Phase:** 1–6 first pass complete for the Core; URCap shells written but SDK-unverified.

## Build/test results (executed in this environment)
- Core: `npm test` → 75 tests, 74 pass, 0 fail, 1 skipped (real-Ollama, opt-in). Real Ollama + qwen3:0.6b chat (EN/ES) verified earlier via `UR_GO_E2E_OLLAMA`.
- PS5: `mvn package` (no SDK) → 15 tests pass; Swing panel ran live under xvfb against the Core.
- Browser UI screenshotted against mock robot.
- Not run: `.urcap` build (`-Purcap`), `.urcapx` build, Docker image build (no Docker daemon, SDKs not downloadable), any real robot or URSim.

## Feature classification
| Feature | Class |
|---|---|
| RTDE client, variable negotiation | Implemented and tested (vs mock only) |
| Dashboard read-only client + allowlist | Implemented and tested (vs mock) |
| PSX Robot API source (GET allowlist) | Implemented and tested (vs mock; endpoints from docs) |
| Ollama provider, model resolution, streaming, errors | Implemented and tested (mock + real small model) |
| Chat, provenance footer, intent routing | Implemented and tested |
| Monitoring, protective-stop report | Implemented and tested (mock) |
| Program (URScript import) intelligence, context levels | Implemented and tested |
| Installation review (JSON import) | Implemented and tested |
| Optimizer + approval/export | Implemented and tested (advisory only) |
| Knowledge base (RAG, citations) | Implemented and tested (txt/md; no PDF) |
| Web UI | Implemented and tested (manual screenshot + served-UI test) |
| PS5 Swing panel/client | Implemented and tested |
| PS5 URCap OSGi glue | Implemented, not tested (SDK blocked) |
| PS5 pendant keyboard integration | Planned / unverified |
| PSX manifest, contribution.json, web component, Dockerfile | Implemented, not tested (SDK/Docker blocked) |
| Routine templates (pick & place, palletizing, screw driving): schema, validation, deterministic compiler with speed/payload/reach limits, self-check | Implemented and tested (unit + HTTP, vs mock; generated URScript NOT yet run in URSim) |
| Taught points (live pose capture, origin-tagged) | Implemented and tested (vs mock) |
| AI fills template parameters from text (cannot invent poses/values) | Implemented and tested (vs mock Ollama; real-model quality not evaluated) |
| Static program error checker + mechanical fix proposal (human approval, export only) | Implemented and tested (6 checks; 1 auto-fix: `sync()` in busy loops) |
| Errors tab in the PS5 panel | Implemented and tested (view); URCap glue still unverified |
| 3D preview / simulation of routines, cycle-time estimate | Planned |
| Supervised actuation (person-approved start, per-action approvals) | Planned - needs ADR 14, security review, URSim validation |
| Automatic power-off / auto-applying corrections | Not implemented by decision (see ADR 13-14) |
| Primary-interface error/warning parsing, `.urp`/`.urpx` parsing, PDF ingest, installation XML | Planned |
| LLM tool-calling loop | Planned (intent routing instead) |
| Real-robot / URSim validation, UR3e–UR30 matrix | Planned (no hardware) |

## Code-review fixes (second pass)
RTDE handshake reset no longer crashes the Core; safety facts are only reported from a live, fresh RTDE sample; optimizer duplicate/blend patches no longer corrupt programs; env overrides (token/host) are never persisted; Ollama cancel now aborts mid-stream; HTTP API requires JSON bodies and refuses foreign Origin/Host (CSRF/DNS rebinding); Docker image fixes (UI path, writable data dir); PS5 panel persists the Core URL (compiles only with SDK, unverified). Each core fix has a regression test.

## Routines and error correction (third pass)
`npm test` → 85 tests, 84 pass, 0 fail, 1 skipped (real-Ollama, opt-in); `cd polyscope5 && mvn package` → 16 tests pass. Generated URScript uses documented functions (`movel`, `movej`, `set_payload`, `set_tcp`, `set_standard_digital_out`, `get_standard_digital_in`, `pose_add`, `popup`, `halt`, `sleep`, `textmsg`) but has **not** been run on URSim or a controller: validate there first. Approach/retreat offsets assume the tool points down along base Z; palletizing patterns follow the base frame.

## Limitations
Mock-only robot validation; 0.6B model used for tests is weak; Core is unaudited; PSX service host names/manifest fields unverified.

## Next tasks
Obtain both SDKs, validate URCaps on URSim/PolyScope X simulator; verify RTDE variable sets per model; PDF ingestion; active-error parsing; tool-calling with allowlisted read-only tools.
