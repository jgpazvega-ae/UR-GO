# Security model
- Default mode is **read-only toward the robot**. `security.mode` in the configuration is forced to `read-only` on load and cannot be changed.
- Dashboard: only allowlisted queries (`robotmode`, `safetystatus`, `programState`, `running`, `get loaded program`, `PolyscopeVersion`, `get serial number`, `get robot model`, `is in remote control`); anything else is rejected locally. Test: the mock records every command received.
- Primary interface (controller messages): connects only to the **read-only** port (default 30011). Config validation refuses 30001/30002/30003 because those ports also accept URScript. `PrimaryClient` has no send path at all, and a test asserts the controller receives zero bytes. Controller text is untrusted: it is passed to the model as data and rendered in the UI as text nodes (never HTML). Packages are size-bounded; an implausible size drops that connection with an explicit error.
- Robot API (PSX): GET on 7 allowlisted paths only; the mock records methods and tests assert GET-only.
- The LLM has no tools: no shell, no URScript execution, no controller writes. UR GO never touches safety configuration, protective stops, e-stops, or restarts.
- HTTP: optional bearer token (required in practice for non-loopback binds, a warning is logged), body-size limits, input validation, traversal checks, audit log (JSONL), config file mode 0600.
- Ollama has no authentication: keep it on loopback or a firewalled trusted interface (`deployment/ollama/`). No cloud AI is configured.
- Not yet reviewed by an independent security audit.

## Optional guarded write mode (corrections saved as NEW files)
**Default OFF.** Implemented in the Core (`core/correction/`, `core/writer/`) and the web UI; the URCap side (`WriteGate`, `WriteAgent`) polls the
Core. **Tested only against the mock controller and a mock Ollama; never run against a real controller or URSim.**

What it can do: hand the bytes of an approved correction proposal to the URCap, which creates a **new** file in the programs directory
(create-only, collision → `-2`, `-3`; hash re-checked after writing) and reports the result. The user loads that file manually.

What it never does, even when enabled (hard limits, not configurable):
- never overwrites, renames, moves or deletes an existing file on the controller;
- never modifies the safety configuration: the **safety-element guard** rejects, at proposal time and again at delivery, any change touching
  an element/attribute/key/name/value containing `safety`, `checksum`, `limit`, `plane`, `password`, `joint limits`, `tool/elbow force/speed`,
  `stop` or `reduced` (renames, moves, removals, additions, comment-hiding and value changes included; attribute order/quoting/entity spelling
  is harmless). Over-rejection is intended;
- never sends Dashboard or URScript commands (no play/stop/load/power/brake/unlock), never writes RTDE inputs;
- the AI never triggers anything: it only drafts a proposal.

Every change needs, in this order:
1. a **verified backup** containing the original file (the backup is re-verified and the file hash re-checked at proposal, queue and delivery);
2. a proposal (AI or manual) that passes all validators — well-formed XML (`.urp`/`.installation`, gzip handled) or JSON (`.urpx`), same root
   element/type, size within 3x of the original (both directions), script sanity for `.script`, a reviewable diff, and the safety-element guard;
3. explicit per-change approval: approver name + typed `APPLY <first 8 hex chars of the sha256 of the new file>`;
4. **write mode enabled** in the Core (`POST /api/write/enable` with approver + the exact phrase `I ALLOW UR GO TO SAVE NEW FILES ON THE ROBOT`),
   persisted in `<dataDir>/write-mode.json` (0600). **No environment variable can enable it**; `UR_GO_WRITE_DISABLE=1` forces it off and clears the queue;
5. the URCap's **local switch** on the pendant (second, independent consent; reported as `localEnabled` on every poll);
6. **live preconditions at delivery** (each one blocks on its own, unknown counts as failing): RTDE connected, data origin not simulated
   (`allowSimulated` exists only as a constructor option for tests), no protective stop, no emergency stop, safety mode `NORMAL`,
   program not running (`PLAYING`/`RESUMING`);
7. queue items expire after 30 minutes; delivered items are never handed out twice; the result's sha256 must equal the approved one
   (otherwise the item is marked `failed`).

AI output is **untrusted**: the file is passed to the model as data between nonce-bearing markers, output is only accepted between nonce
markers, and it is then validated like any manual text and labelled "AI-generated, not validated on a robot: review and test in simulation
before running". Prompt-injection resistance is defence in depth only; the guard, the validators and the human approval are the controls.

**Only with explicit authorization.** `POST /api/correct/propose`, `POST /api/proposals/<id>/approve`, `POST /api/write/queue` and
`POST /api/write/enable` require the header `X-UR-GO-Action: user`, sent only by UI button handlers (web UI, URCap); without it the Core
answers 403 and audits `user-action.missing`. The chat/AI path has no tools and no code path to these routes or the Core methods behind them
(a test checks the chat code and sends "apply it now" / "save the fix on the robot" style messages: nothing is created, approved or queued).
`GET /api/write/status`, `GET /api/write/pending`, `POST /api/write/result` and `POST /api/write/disable` do not need the marker.

**Cautious AI.** The correction prompt and the chat system prompt tell the model to state uncertainty, make the smallest possible change, ask
a clarifying question when the goal is ambiguous, never touch safety-related content, never claim a change was applied or saved, and say
that every change needs the user's authorization and testing in simulation. In correction mode the model may answer
`{"decision":"no-change"|"needs-clarification","question":"..."}`; this is a valid result and creates no proposal.

Endpoints: `GET /api/write/status`, `POST /api/write/enable|disable|queue|result`, `GET /api/write/pending?localEnabled=0|1` (URCap poll),
`POST /api/correct/propose`, approval through the existing `POST /api/proposals/<id>/approve`. Audit actions: `write.enable`, `write.disable`,
`correct.propose`, `write.queue`, `write.deliver`, `write.result`, `write.expire` (rejections are logged with outcome `denied`/`error`).

Residual risks: the guard is a name/word-based filter, not a semantic model of UR files; a non-safety change can still make a program behave
badly (that is why testing in simulation and at reduced speed is required); anyone with write access to the Core data directory or the API
token can act as an approver; the URCap side is unverified on real hardware.
