# Handoff — 2026-12-09 — initial build session (AI)
**Branch / PR:** `claude/ur-go-ai-copilot-vav3gy`, merged to `main` via PR #1.
**Goal:** MVP of UR GO: local Qwen/Ollama copilot, read-only, shared Core + PS5/PSX shells.

## Changed
Everything: Core (RTDE, read-only Dashboard / PSX Robot API, monitor, protective-stop report, program/installation intelligence, advisory optimizer, local RAG, HTTP API + web UI), PS5 Swing client, PSX scaffolding, docs, scripts. A second pass fixed the code-review findings (see DEVELOPMENT_STATUS.md).

## Verified
- `npm test` → 75 tests, 74 pass, 0 fail, 1 skipped (real-Ollama, opt-in; run earlier against qwen3:0.6b: OK).
- `cd polyscope5 && mvn package` → 15 tests pass, BUILD SUCCESS.
- Swing panel ran under xvfb against the Core; web UI screenshotted against the mock.

## Not verified / blocked
- PS5 `src/urcap` glue: SDK not downloadable → never compiled (`-Purcap`).
- PSX manifest/contribution/Dockerfile: SDK + Docker daemon unavailable → unvalidated.
- No URSim/real robot: all robot behaviour validated against the mock controller only.

## Next steps
1. Get both SDKs; compile `-Purcap`; fix API mismatches; verify the pendant keyboard API.
2. Validate the `.urcapx` in the PSX SDK dev container; confirm service host names (`urcontrol-rtde`) and Robot API base URL.
3. Run against URSim, then a real robot (read-only): confirm RTDE variables per model (UR3e…UR30) and fill `docs/compatibility.md`.
4. Planned features: `.urp/.urpx` parsing, PDF ingestion, active-error parsing, installation XML, allowlisted read-only tool-calling.

## Traps
- A new AI session sees only `main` + its own branch; give it the branch name.
- `git status` in a fresh container is clean — unpushed work is lost.
- Mock data announces itself ("UR GO MOCK"); keep it that way.
