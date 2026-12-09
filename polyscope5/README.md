# UR GO for PolyScope 5 (`.urcap`)

Java 8 / Maven / OSGi. A **thin Swing client** that talks to the UR GO Core over HTTP (`ai`, robot access and safety policy live in the Core).

## Layout
- `src/main/java/com/urgo/client` - JSON + Core HTTP client (no SDK dependency).
- `src/main/java/com/urgo/ui` - Swing panel (touch-friendly chat, 8 sections). `TextEntry` abstracts pendant text input.
- `src/main/java/com/urgo/dev/UrGoDevLauncher` - runs the panel on a desktop against a running Core.
- `src/urcap/java` - OSGi/URCap glue (`Activator`, installation node). **Compiled only with `-Purcap`.**

## Build
- Default (no SDK): `mvn package` - builds the bundle and runs 15 unit tests. **Verified.**
- `.urcap`: install the UR URCap SDK API jar (download needs a UR account) then
  `mvn install:install-file -Dfile=<SDK>/.../urcap-api-<ver>.jar -DgroupId=com.ur.urcap -DartifactId=api -Dversion=<ver> -Dpackaging=jar`
  and `mvn package -Purcap -Durcap.api.version=<ver>`.

## Status
Panel and client: implemented and tested (incl. a live Swing run under xvfb against the Core).
URCap glue (`src/urcap`): **written from documentation, never compiled or run on a controller/URSim** (SDK unavailable here).
The pendant on-screen keyboard API usage is unverified; until verified the panel uses `TextEntry` fallback. `generateScript()` is intentionally empty: UR GO never writes to robot programs.
Test on URSim before any robot.
