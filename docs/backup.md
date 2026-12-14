# Diagnose, back up, work on copies

**Status:** implemented in the Core and the web UI, tested against the mock controller only. Reading program files from the
controller's disk is done by the PolyScope 5 URCap (it only *reads* them and uploads them to the Core); the Core itself never
reads the controller's file system.

## Principles
- UR GO stays **read-only toward the robot** by default. Nothing is ever written, moved, renamed or deleted on the controller. The only exception is the opt-in guarded write mode, which can only create NEW files through the URCap (docs/security.md).
- Originals are copied into an **immutable backup** in the Core's data directory.
- Any change is made on a **copy** in a separate work area and exported as a **new file**. Moving that file to the robot is a manual step by the user.

## Flow
1. **Diagnose** – `POST /api/diagnostic/run`. Builds a step list (`robot`, `safety`, `program`, `installation`, `messages`,
   `protective-stops`, `files`, each `ok | partial | unavailable`), a summary, findings and the list of what could *not* be read.
   Uses only data the Core already reads read-only. The last result is kept in memory (`GET /api/diagnostic/last`).
2. **Add files** – `POST /api/backup/files` `{ files:[{name, kind, contentBase64, mtime?}], source:"urcap"|"web" }`.
   Files are staged in memory: max 200 files, 20 MB per file, 100 MB in total; staged files expire 15 minutes after the last upload
   and are cleared once a backup is created. This route accepts bodies up to ~134 MB (base64 of the total cap) so a single 20 MB file
   (~27 MB base64) fits in one request; every other route keeps its small limit.
   Names are **validated, never repaired**: basename only (no `/` or `\`), no `..`, characters `[A-Za-z0-9._ -()]`, max 120, must not
   start/end with a dot or space, extension in `.urp .urpx .installation .script .urscript .txt .json .xml .variables .nodes`.
   Refused files come back in `rejected:[{name, reason}]`. A duplicate name inside one request is refused; uploading the same name in a
   later request replaces the *staged* copy (backups themselves are never overwritten).
3. **Back up now** – `POST /api/backup/create` `{ label? (<=80 chars) }`. Runs a fresh diagnostic and writes
   `<dataDir>/backups/b_<yyyymmdd-hhmmss>_<hex4>/` (UTC timestamp):
   `manifest.json`, `diagnostic.json`, `context.json`, `controller-messages.json`, `program-analysis.json` (if a program was imported),
   `installation-review.json` (if installation data or live payload values exist) and `robot-files/<name>` for every staged file.
   If nothing could be read the backup is still created (core capture only) and `missing` says so.
4. **Verify / download** – `POST /api/backups/<id>/verify` re-hashes every file listed in the manifest (`problems: missing|modified`).
   `GET /api/backups/<id>/download` streams a `.tar.gz` (own ustar writer + zlib; pax records for paths longer than ustar allows).
5. **Work on a copy** – `POST /api/backups/<id>/work-copy` `{ file:"robot-files/<name>" }` copies (never moves) the file to
   `<dataDir>/work/<workId>/<base>_urgo-copy<ext>`.
   - `.script/.urscript/.txt`: imported as the current program (same path as `/api/program/import`), `editable:true`. The existing
     proposal flow (`/api/proposals` → approve with `APPROVE <id>` → export) then writes a **new** `PROPOSED.script` + `ROLLBACK.md`.
   - `.urp/.urpx/.installation`: copy only, `editable:false` – "UR GO cannot modify this format yet; a change plan can be exported as text".
   - other allowed types: copy only, `editable:false`, for reference.
   `GET /api/work` lists the working copies.
6. **Corrections (optional)** – `.urp/.urpx/.installation/.script` files of a verified backup can be corrected by the local AI or by hand
   through `POST /api/correct/propose` (validators + safety-element guard + diff, approval `APPLY <sha8>`). Export writes the new file into
   `<dataDir>/work/<workId>/`. Saving it on the robot is a separate opt-in mode (default OFF, NEW files only) – see docs/security.md.

## Manifest (`format: 1`)
`{ format, id, createdAt, label, tool:{name:"UR GO", version}, robot:{model, software, serial, dataOrigin}, files:[{path, bytes, sha256, source}], missing:[] }`
`source` is `robot-file` (uploaded original) or `core-capture` (written by the Core). Robot files additionally carry `kind` and, when
the client sent it, the original `mtime`. `fileCount`/`bytes` in the API cover every file listed in the manifest (not the manifest itself).

## Safety measures
- Path safety: backup ids must match `^b_\d{8}-\d{6}_[0-9a-f]{4}$` (else 400), work-copy paths must be `robot-files/<valid name>` **and**
  listed in that backup's manifest; files are opened with `O_NOFOLLOW` and must be regular files; symlinked backup directories are ignored.
- Atomic, create-only writes: everything is written into `backups/.tmp-*` (`wx` + fsync), then renamed into place; an existing id is never
  reused (a colliding random suffix is skipped). Interrupted temp directories are removed at start-up.
- Immutable: files `0444`, directories `0555`, then every sha256 is re-read and verified (`verified` in the response).
- Work copies are refused (409) when the backup file no longer matches its manifest hash.
- Audit entries: `diagnostic.run`, `backup.stage`, `backup.create`, `backup.verify`, `backup.download`, `work.copy` (metadata only, never content).
- Limitation: the manifest is protected by its read-only mode, not by a signature. Someone with write access to the data directory who
  rewrites both a file and the manifest is not detected; keep downloaded archives somewhere safe.
