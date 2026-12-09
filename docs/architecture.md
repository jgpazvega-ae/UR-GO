# Architecture
One **Core service** (TypeScript, Node 22, zero runtime dependencies) holds all logic; both URCaps are thin shells that embed or call it.
```
PS5 Swing panel ─┐                        ┌─ RTDE (TCP 30004)
PSX web component ┼─ HTTP/NDJSON ─ Core ──┼─ Dashboard 29999 (PS5)  |  Robot API REST (PSX)  [read-only allowlists]
Browser UI ──────┘     │                  └─ Ollama (chat + embeddings)
                       └─ history, audit log, knowledge store, proposals (local files)
```
- **Context pipeline:** connector → `buildRobotContext` (every value tagged with provenance: verified_robot / program / installation / historical / hypothesis / unavailable) → intent routing injects deterministic reports → LLM streams an answer → UR GO appends a deterministic provenance footer.
- **Platform source:** `robot.platform` = `polyscope5` (Dashboard) or `polyscopex` (Robot API GET). RTDE is common.
- **Variable detection:** RTDE setup drops variables the controller answers NOT_FOUND; they are reported as unavailable, never assumed.
- **Program context levels:** full / partial / name_only / unavailable. Program text is not exposed by RTDE/Dashboard, so it comes from a user-imported URScript; "full" requires the user to declare the import complete.
- **Advisory only:** proposals need the exact phrase `APPROVE <id>`; export writes files; nothing is ever sent to the controller.
