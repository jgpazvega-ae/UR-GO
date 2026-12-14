# Architecture
One **Core service** (TypeScript, Node 22, zero runtime dependencies) holds all logic; both URCaps are thin shells that embed or call it.
```
PS5 Swing panel ─┐                        ┌─ RTDE (TCP 30004)
PSX web component ┼─ HTTP/NDJSON ─ Core ──┼─ Dashboard 29999 (PS5)  |  Robot API REST (PSX)  [read-only allowlists]
Browser UI ──────┘     │                  ├─ Primary interface, READ-ONLY port 30011 (controller messages; receive-only)
                       │                  └─ Ollama (chat + embeddings)
                       └─ history, audit log, knowledge store, proposals (local files)
```
- **Context pipeline:** connector → `buildRobotContext` (every value tagged with provenance: verified_robot / program / installation / historical / hypothesis / unavailable) → intent routing injects deterministic reports → LLM streams an answer → UR GO appends a deterministic provenance footer.
- **Platform source:** `robot.platform` = `polyscope5` (Dashboard) or `polyscopex` (Robot API GET). RTDE is common.
- **Controller messages:** `robot/primary/` decodes the Robot Message packages (errors, warnings, key/popup messages, script runtime exceptions, safety-mode changes) that the controller itself publishes on the read-only primary port. They are kept in a bounded buffer, attached to monitored events (15 s before / 3 s after a stop), quoted verbatim in the protective-stop report and given to the model as `controllerMessages`. UR GO never interprets error codes itself. Layouts follow UR's *Primary/Secondary Client Interface* document (software 5.9/5.10); byte order (big-endian) is an assumption the document does not state, guarded by size validation.
- **Variable detection:** RTDE setup drops variables the controller answers NOT_FOUND; they are reported as unavailable, never assumed.
- **Program context levels:** full / partial / name_only / unavailable. Program text is not exposed by RTDE/Dashboard, so it comes from a user-imported URScript; "full" requires the user to declare the import complete.
- **Advisory by default:** optimizer proposals need the exact phrase `APPROVE <id>`; export writes files; nothing is sent to the controller.
- **Corrections + guarded write (opt-in, default OFF):** `core/correction/` (XML tokenizer, validators, safety-element guard, AI prompt) turns a
  file from a verified backup into a correction proposal (`ProposalStore` with `kind/backupId/targetName/fileKind`, approval `APPLY <sha8>`).
  `core/writer/` (`WriteController`) keeps write mode, the queue (30 min expiry) and history in `<dataDir>/write-mode.json`, evaluates live
  preconditions from `core.context()` and serves `/api/write/pending` to the URCap, which creates the NEW file and posts `/api/write/result`.
  The Core never opens a write channel to the robot; the robot connector stays read-only.
```
Web UI ── /api/correct/propose ──> CorrectionService ── validators + safety guard ──> ProposalStore (approve: APPLY <sha8>)
      └── /api/write/enable|queue ─> WriteController ── live preconditions (context) ──> /api/write/pending <── URCap poll (local switch)
                                                                                  URCap: CREATE_NEW file ──> /api/write/result
```
