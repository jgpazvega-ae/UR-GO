# UR GO for PolyScope 5 (`.urcap`)

Java 8 / Maven / OSGi. A **thin Swing client** that talks to the UR GO Core over HTTP (`ai`, robot access and safety policy live in the Core).

## Layout
- `src/main/java/com/urgo/client` - JSON + Core HTTP client (no SDK dependency).
- `src/main/java/com/urgo/ui` - Swing panel (touch-friendly chat, 8 sections). `TextEntry` abstracts pendant text input.
- `src/main/java/com/urgo/dev/UrGoDevLauncher` - runs the panel on a desktop against a running Core.
- `src/urcap/java` - OSGi/URCap glue (`Activator`, installation node). **Compiled only with `-Purcap`.**

## Diagnose and backup
The **Diagnose** section (after Status) runs a visible 3-step check: robot data from the Core (`POST /api/diagnostic/run`), program files read from the controller disk and copied to the Core (`POST /api/backup/files`), and a summary with findings and what could not be read. **Back up now** (`POST /api/backup/create`) stores an immutable, checksum-verified backup on the Core; previous backups (`GET /api/backups`) can be re-verified (`POST /api/backups/<id>/verify`).
- `client/ProgramFileReader` is strictly read-only: it lists directories and opens read-only streams, never writes, deletes, renames or touches a file, and never follows symlinks. Searched: `/programs`, `/ursim/programs`, `<user.home>/programs` and the comma-separated system property `urgo.programs.dir`; extensions `.urp .urpx .installation .script .urscript`; depth <= 3; caps 200 files, 20 MB per file, 100 MB total. Uploads are chunked at <= 8 MB of base64 per request.
- Originals are never modified; changes are made on copies (optionally saved as NEW files, see Corrections). To change a program create a work copy in the UR GO web UI (Backups > Work copy); the new file is transferred to the robot manually.

## Corrections: saving NEW files on the controller (opt-in, default OFF)
The Diagnose page has a **Corrections** card. It shows the local switch, the Core's `GET /api/write/status` (write mode, blocked reason, queue) and a log of files written. While the switch is ON an amber **WRITE ENABLED** chip is shown in the top bar. Consent is two-fold and independent: the Core `writeMode` and this local switch (a pendant button with a confirmation dialog that states the limits below).
- `client/WriteGate`: the local switch, default OFF, persisted on the controller in `write-gate.properties` under `$urgo.data.dir` (default `~/.urgo`); a missing/corrupt file means OFF. It is deliberately not stored in the installation DataModel, so loading an installation file cannot switch it on.
- `client/WriteAgent` (started/stopped with `UrGoPanel.startPolling/stopPolling`): OFF = only `GET /api/write/pending?localEnabled=0` every 30 s (so the Core can show the state), items are ignored. ON = polls `...localEnabled=1` every 5 s. Per item: SHA-256 of the bytes must equal the announced one; name must be a plain basename of `[A-Za-z0-9._ -]` with extension `.urp .urpx .installation .script .urscript`; target folder = first existing of `urgo.programs.dir`, `/programs`, `/ursim/programs`, `~/programs`; content goes to a temp file in that folder and is published with a no-replace operation (hard link, else `Files.move` without REPLACE_EXISTING); a collision gets `-2`, `-3` ... ; the new file is read back and its hash verified; the outcome is reported with `POST /api/write/result`. Ids are never handled twice; a result the Core did not acknowledge is retried.
- Hard limits (not configurable): only new files; an existing file is never overwritten, renamed, moved or deleted (the agent deletes only its own temp file and, if the read-back check fails, the new file it just created); no Dashboard/URScript/robot commands; the safety configuration is never touched (the Core rejects such proposals; the URCap writes only what the Core delivered and verified). The user loads the new file manually. AI-generated files are labelled as not validated on a robot.
- Written files are not picked up from temp: temp names start with `.urgo-tmp-` and end in `.part`.

## Build
- Default (no SDK): `mvn package` - builds the bundle and runs the unit tests (48). **Verified.**
- `.urcap`: install the UR URCap SDK API jar (from the SDK zip published by Universal Robots; do not commit it) then
  `mvn install:install-file -Dfile=<SDK>/.../urcap-api-<ver>.jar -DgroupId=com.ur.urcap -DartifactId=api -Dversion=<ver> -Dpackaging=jar`
  and `mvn package -Purcap -Durcap.api.version=<ver>`.
  If the jar's embedded POM needs a parent POM you do not have, pass a minimal one with `-DpomFile=<minimal.pom>`.
  **Verified:** with SDK 1.18.0 and api 1.14.0 (shipped build; lowest API = widest PolyScope compatibility), 1.16.0 and 1.18.0 also compile and pass 16 tests; with api 1.14.0 the `-Purcap` build compiles, passes 16 tests and produces `target/urgo-polyscope5-0.1.0.urcap`.

## Status
Panel and client: implemented and tested (incl. a live Swing run under xvfb against the Core).
URCap glue (`src/urcap`): compiles against the real URCap API (1.14.0), packages as `.urcap`, and **was installed and run on the official URSim e-series 5.26.3 container**: "UR GO" appears under Installation > URCaps, the panel renders (custom `TabView`; `JTabbedPane` was misaligned under the PolyScope 5 look-and-feel), shows live robot data from the Core, and the pendant on-screen keyboard opens from the Core URL button.
The keyboard round trip was checked too (text typed on the pendant keyboard and submitted lands in the chat input).
Not verified: a physical robot; `generateScript()` is intentionally empty: UR GO never writes to robot programs.
URSim install note: the `ursim_e-series` image copies `*.jar` from `/urcaps` (a `.urcap` is a jar - mount it renamed to `.jar`).
Test on URSim before any robot.
