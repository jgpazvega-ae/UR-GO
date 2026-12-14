# UR GO — Your robot. Your data. Your local AI.

Local AI copilot for Universal Robots (PolyScope 5 and PolyScope X). Qwen via Ollama, no cloud AI, **read-only by default**.
An optional, opt-in *guarded write mode* can save AI/human-corrected program or installation files on the controller as **new files** (never overwrites, never touches safety settings, never sends robot commands) — see [Corrections](#corrections-optional-guarded-write-mode).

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

## Corrections (optional guarded write mode)
From a verified backup, UR GO can propose a corrected copy of a `.urp`, `.urpx`, `.installation` or `.script` file, written by the local AI
or pasted by you. Every proposal is validated (well-formed XML/JSON, same root, size within 3x, script sanity) and passes a **safety-element
guard** that rejects any change touching safety-related elements (safety, checksum, limits, planes, passwords, tool/elbow force/speed, stop,
reduced). You see the diff, approve it with your name and the typed phrase `APPLY <sha8>`, and can export it as a new file.

Saving it **on the robot** is OFF by default and needs two separate consents: write mode in UR GO (name + typed confirmation) **and** the
switch "Allow UR GO to save NEW files on this controller" in the URCap on the pendant. Even then the URCap only creates a **new** file, and
only while the robot is live (not simulated), with no protective/emergency stop, safety mode NORMAL and no program running. UR GO never
overwrites, renames, moves or deletes a file, never changes the safety configuration and never sends play/stop/load/power/unlock or URScript:
you load the new file yourself from the pendant. Propose / approve / queue / enable are accepted only from explicit button presses in the UI
(the chat assistant cannot trigger them), and the AI is instructed to be cautious: smallest change, state uncertainty, ask when unsure. **AI output is untrusted** and labelled "AI-generated, not validated on a robot: review and
test in simulation before running". **Not validated on a real controller yet** (mock controller only). Details: [docs/security.md](docs/security.md).

## Modules
`shared/` types+config · `core/` context, security, diagnostics, recommendations, conversation · `ai/` Ollama + model manager · `robot/` RTDE, Dashboard, Robot API, monitor ·
`knowledge/` local RAG · `server/` HTTP API + web UI · `polyscope5/` Java URCap · `polyscopex/` TypeScript URCap · `simulator/` mock controller/Ollama + integration tests · `docs/`.
