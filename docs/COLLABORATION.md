# Collaboration guide

Several people and AI sessions work on UR GO at the same time. These rules keep the work consistent and the documentation honest.

## 1. Sources of truth (one place per fact)
| What | Where | Updated by |
|---|---|---|
| What works / what doesn't (feature classification, test results) | `DEVELOPMENT_STATUS.md` | Whoever changes behaviour, **in the same PR** |
| Why we decided X | `ARCHITECTURE_DECISIONS.md` (append a numbered ADR; never edit history, supersede instead) | Author of the decision |
| How it is built | `docs/architecture.md` | Whoever changes structure |
| Safety rules | `CLAUDE.md` + `docs/security.md` | Needs a second reviewer |
| Who did what and what is next | `docs/handoff/YYYY-MM-DD-<who>.md` | End of every work session |
| Open work | GitHub Issues (templates in `.github/`) | Anyone |

## 2. Workflow
1. Pick or open an Issue; say in it who is working on it (avoid two people on the same files).
2. Branch from fresh `main`: `git fetch origin && git checkout -b feature/<topic> origin/main`.
3. Work in small steps; run `npm test` (and `mvn package` if `polyscope5/` changed) before every push.
4. Update docs **in the same PR**: DEVELOPMENT_STATUS (classification + result numbers), ADR if you decided something, relevant `docs/*.md`.
5. Open a PR using the template; keep it focused; a second person (or session) reviews; merge only when CI/tests are green.
6. End of session: write a handoff note (section 4) and push it.

## 3. Definition of done
- Code + tests; `npm test` result copied into the PR with real numbers.
- Feature classified correctly in `DEVELOPMENT_STATUS.md` (a feature is "tested" only if a test exercises it; mocks count as "tested against mock", say so).
- Security invariants (`CLAUDE.md`) untouched, or the PR says explicitly which one is touched and why, with a security reviewer.
- Anything depending on an unavailable SDK/hardware is labelled *Blocked / unverified*, never "done".
- No secrets, tokens, robot IPs or customer data in commits.

## 4. Handoff note (copy `docs/handoff/TEMPLATE.md`)
Short and factual: what changed, what was verified (commands + results), what is half-done, what is blocked and by what, exact next steps, traps found. Past notes are never rewritten; add a new one.

## 5. Working with AI sessions
- Give the session the repo **and the branch** (a new session only sees `main` and its own branch unless told to fetch another; code that lives only on an unmerged branch looks like "an empty repo").
- Start every session with: "Read CLAUDE.md, DEVELOPMENT_STATUS.md and the latest handoff note, then continue with issue #N."
- Ephemeral containers lose anything not pushed: commit and push before ending.
- Treat AI output like any PR: review it, run the tests yourself, and challenge claims not backed by a command result.

## 6. Environment access (what each party can verify)
| Needs | Without it, the item stays |
|---|---|
| UR PolyScope 5 URCap SDK | PS5 `.urcap` glue = *Implemented, not tested* |
| PolyScope X SDK (+ Docker) | `.urcapx`, container image = *Implemented, not tested* |
| URSim / real robot | RTDE variable sets per model, URCap behaviour = *Planned* |
| Ollama + Qwen model | Real-model tests are opt-in (`UR_GO_E2E_OLLAMA`) |
