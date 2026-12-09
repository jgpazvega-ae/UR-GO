# Security model
- Mode is **read-only** and cannot be changed by configuration (forced on load).
- Dashboard: only allowlisted queries (`robotmode`, `safetystatus`, `programState`, `running`, `get loaded program`, `PolyscopeVersion`, `get serial number`, `get robot model`, `is in remote control`); anything else is rejected locally. Test: the mock records every command received.
- Robot API (PSX): GET on 7 allowlisted paths only; the mock records methods and tests assert GET-only.
- The LLM has no tools: no shell, no URScript execution, no controller writes. UR GO never touches safety configuration, protective stops, e-stops, or restarts.
- HTTP: optional bearer token (required in practice for non-loopback binds, a warning is logged), body-size limits, input validation, traversal checks, audit log (JSONL), config file mode 0600.
- Ollama has no authentication: keep it on loopback or a firewalled trusted interface (`deployment/ollama/`). No cloud AI is configured.
- Not yet reviewed by an independent security audit.
