# UR GO — instructions for AI agents (and humans) working in this repo

Read first, in order: `DEVELOPMENT_STATUS.md` → `ARCHITECTURE_DECISIONS.md` → `docs/COLLABORATION.md` → latest file in `docs/handoff/`.

## Non-negotiable safety invariants (never weaken, never "temporarily")
- Read-only by default. No code path may write to the controller, change safety config, clear/bypass protective or emergency stops, or restart the robot.
- No arbitrary shell or URScript execution from the LLM. The LLM has no tools.
- Dashboard and Robot API access go through the allowlists in `robot/dashboard/`. Extending an allowlist needs an ADR **and** a test asserting the traffic.
- Every proposed modification needs explicit human approval (`APPROVE <id>`); nothing is sent to the controller.
- Simulated data must always be labelled simulated. Never present mock output as real robot data.
- Generated routines are produced by the deterministic compiler in `core/routines/`; the LLM may only fill parameters and must never supply poses/values the user did not state. Generated text must pass the static checker, be clamped to the motion limits, and is only exported after human approval. No auto-apply, no auto power-off.
- Never fabricate: unknown stays `unavailable`/`missing`; provenance tags stay truthful.

## Reporting rules
- Never report a build/test as passing unless you ran it in this session and saw the result.
- Classify features only as: Implemented-and-tested / Implemented-not-tested / Partially implemented / Mocked / Blocked by SDK limitation / Planned. Do not invent SDK/URCap/Robot API calls: cite the doc or mark "unverified".

## Commands
`npm run build` · `npm test` (build + all tests) · `npm run mock` · `npm start` · `cd polyscope5 && mvn package` (no SDK) · `UR_GO_E2E_OLLAMA=http://127.0.0.1:11434 npm test` (real Ollama).
Node 22+, zero runtime dependencies (do not add any without an ADR). Java 8 for PS5. Shared code (`shared/`, `core/`) must not import either URCap SDK.

## Git
Branch `feature/<topic>` (humans) or `claude/<topic>-<id>` (agent sessions); small PRs into `main`; PR template is mandatory; never push to `main`; never rewrite history on a branch someone else uses.
