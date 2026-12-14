# Development status
**Phase:** 1–6 first pass complete for the Core; URCap shells written but SDK-unverified.

## Build/test results (executed in this environment)
- Core: `npm test` → 131 tests, 130 pass, 0 fail, 1 skipped (real-Ollama, opt-in). Real Ollama + qwen3:0.6b chat (EN/ES) verified earlier via `UR_GO_E2E_OLLAMA`.
- PS5: `mvn package` (no SDK) → 16 tests pass; Swing panel ran live under xvfb against the Core.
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
| Knowledge base (RAG, citations) | Implemented and tested (txt/md) |
| PDF ingestion (text-based PDFs, no deps) | Implemented and tested (LibreOffice-generated PDF + synthetic cases; encrypted/scanned PDFs are refused with a clear error; no OCR) |
| Web UI | Implemented and tested (manual screenshot + served-UI test) |
| PS5 Swing panel/client | Implemented and tested |
| Local AI model download (Core + PS5 "AI" tab + web UI) | Implemented; tested against a simulated Ollama only (no real pull) - see docs/local-ai.md |
| Linux AI-box appliance (appliance/: Ubuntu autoinstall seed + provisioner) | Scripts written, shellcheck-clean, dry-run and seed ISO checked. **Never booted / run on a machine or VM** |
| PS5 URCap OSGi glue | Built as `.urcap`; installed and run on URSim e-series 5.26.3 (panel + live Core data + pendant keyboard). No physical robot |
| PS5 pendant keyboard integration | Planned / unverified |
| PSX `manifest.yaml` | Accepted by the official SDK validator (urcap-utils 2.4.2 / schema 19.15.19); our script `polyscopex/scripts/validate-manifest.py` additionally forbids write-capable services. Schema not committed (SDK license) |
| PSX frontend (application node, worker, webpack config) | Bundled with webpack (SDK packages installed from the private registry). **Never loaded by PolyScope X** (no PolyScope X simulator available here) |
| PSX Dockerfile, `.urcapx` assembly | Dockerfile never built (no Docker daemon); `.urcapx` format (gzip tar) verified with the official packager on placeholders; never installed on URSim/PolyScope X |
| Primary-interface error/warning parsing (controller messages) | Implemented and tested vs mock only: read-only port 30011, Robot Message layouts from UR's Primary/Secondary Client Interface document (5.9/5.10), verbatim text in report/context/UI, zero bytes sent. **Assumption:** big-endian (not stated by UR; size-validated). Never run against a real controller. |
| Diagnose + immutable backup + work copies (`core/backup/`, `/api/diagnostic/*`, `/api/backup*`, `/api/work`, web card) | Implemented, tested vs mock; real controller file reading is done by the URCap (the Core never reads the controller disk and never writes to the robot). `.urp`/`.installation` copies are not editable yet - see docs/backup.md |
| Corrections: AI/manual correction of `.urp`/`.urpx`/`.installation`/`.script` from a verified backup, validators (own XML tokenizer, JSON, same root, 3x size, script sanity), safety-element guard, diff, `APPLY <sha8>` approval (`core/correction/`, `/api/correct/propose`, web "Corrections") | Implemented and tested (unit + mock Ollama). AI quality with real Qwen models not evaluated. The guard is word/name-based (intentionally over-rejecting) |
| Optional guarded write mode: write mode (default OFF, persisted, env can only disable), queue + 30 min expiry, live preconditions, delivery to the URCap, result hash check, history, audit (`core/writer/`, `/api/write/*`) | Implemented and tested **vs mock controller only**. The URCap side is built separately; **never run on a real controller or URSim** |
| Semantic `.urp`/`.urpx` parsing, OCR for scanned PDFs | Planned |
| LLM tool-calling loop | Planned (intent routing instead) |
| Real-robot / URSim validation, UR3e–UR30 matrix | Planned (no hardware) |

## Code-review fixes (second pass)
RTDE handshake reset no longer crashes the Core; safety facts are only reported from a live, fresh RTDE sample; optimizer duplicate/blend patches no longer corrupt programs; env overrides (token/host) are never persisted; Ollama cancel now aborts mid-stream; HTTP API requires JSON bodies and refuses foreign Origin/Host (CSRF/DNS rebinding); Docker image fixes (UI path, writable data dir); PS5 panel persists the Core URL (compiles only with SDK, unverified). Each core fix has a regression test.

## Limitations
Read-only by default; the opt-in guarded write mode can only create NEW files through the URCap and is unvalidated on hardware; AI output is untrusted and must be reviewed and tested in simulation. Mock-only robot validation; 0.6B model used for tests is weak; Core is unaudited; PSX manifest structure is validated against the SDK schema but its values (Robot API path, primary host name) and the whole URCap runtime are unverified.

## Next tasks
PolyScope X: build the frontend with the SDK's private npm packages on an unrestricted machine, build the image, package and run on URSim; PolyScope 5 SDK still needed; verify RTDE variable sets per model; run the primary-interface reader against URSim/a real controller to confirm the byte-order assumption; tool-calling with allowlisted read-only tools.
