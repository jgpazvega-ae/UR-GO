# UR GO for PolyScope 5 (`.urcap`)

Java 8 / Maven / OSGi. A **thin Swing client** that talks to the UR GO Core over HTTP (`ai`, robot access and safety policy live in the Core).

## Layout
- `src/main/java/com/urgo/client` - JSON + Core HTTP client (no SDK dependency).
- `src/main/java/com/urgo/ui` - Swing panel (touch-friendly chat, 8 sections). `TextEntry` abstracts pendant text input.
- `src/main/java/com/urgo/dev/UrGoDevLauncher` - runs the panel on a desktop against a running Core.
- `src/urcap/java` - OSGi/URCap glue (`Activator`, installation node). **Compiled only with `-Purcap`.**

## Build
- Default (no SDK): `mvn package` - builds the bundle and runs 16 unit tests. **Verified.**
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
