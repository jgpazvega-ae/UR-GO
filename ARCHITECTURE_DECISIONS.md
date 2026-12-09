# Architecture decisions
1. **Single TypeScript Core, thin URCaps.** Logic once, shared by PS5 (Java client) and PSX (container). Zero runtime deps for auditability. Trade-off: PS5 needs a reachable Core process.
2. **Read-only by construction.** Security mode forced; no write code paths exist; allowlists for Dashboard and Robot API enforced client-side and tested.
3. **LLM has no tools.** Intent routing injects deterministic, read-only reports; avoids arbitrary actions. A tool-calling loop is planned, not built.
4. **Provenance everywhere + deterministic footer** appended by UR GO so a weak model cannot hide missing data or origin.
5. **Honest program context.** Program text is not available from RTDE/Dashboard; user import with explicit completeness.
6. **Variable negotiation** instead of per-model tables.
7. **Ollama via HTTP, no cloud fallback.** Model resolution against installed models; embeddings optional with lexical fallback.
8. **PS5 optional SDK profile** (`-Purcap`) so the testable part builds without the proprietary SDK.
9. **PSX as backend container + web frontend** with Robot API (GET) because containers have no Dashboard.
10. **SDK blockers recorded, not worked around:** neither SDK could be obtained here; SDK-dependent code is marked unverified.
