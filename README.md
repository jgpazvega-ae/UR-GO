# UR GO — Your robot. Your data. Your local AI.

Local AI copilot for Universal Robots (PolyScope 5 and PolyScope X). Qwen via Ollama, no cloud AI, **read-only by default**.

**Read first:** [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) (what is really implemented/tested) and [docs/security.md](docs/security.md).
**Contributing / GitHub workflow:** [CONTRIBUTING.md](CONTRIBUTING.md) · [docs/github-workflow.md](docs/github-workflow.md).

## Quick start (Core + simulator, no robot needed)
```bash
./scripts/setup/setup.sh                 # Node 22+, builds
ollama serve &  ./deployment/ollama/install-and-pull.sh qwen3:8b
npm run mock &                           # SIMULATED UR controller (clearly labelled)
npm start                                # http://127.0.0.1:8765
```
Open the UI, pick/confirm the model, and ask: *"UR GO, analyze my robot and tell me everything you can identify about its current state."*
Every answer ends with a provenance footer written by UR GO itself (data origin, RTDE live or not, program context level, missing items).

## Diagnose and back up
One button reads everything UR GO can see (read-only) and reports it step by step; *Back up now* stores an immutable, hash-verified backup
of that capture plus the program files read by the URCap (or picked from a PC/USB). Originals are never modified; changes are made on copies
and exported as new files. See [docs/backup.md](docs/backup.md).

## Modules
`shared/` types+config · `core/` context, security, diagnostics, recommendations, conversation · `ai/` Ollama + model manager · `robot/` RTDE, Dashboard, Robot API, monitor ·
`knowledge/` local RAG · `server/` HTTP API + web UI · `polyscope5/` Java URCap · `polyscopex/` TypeScript URCap · `simulator/` mock controller/Ollama + integration tests · `docs/`.
