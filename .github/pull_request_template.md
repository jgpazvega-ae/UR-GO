## What and why
<!-- One or two sentences: the problem and the change. Link the issue: "Closes #123". -->

## Type
- [ ] Feature  - [ ] Bug fix  - [ ] Docs  - [ ] Refactor/tests  - [ ] Build/CI

## How it was verified
<!-- Commands you ran and what you saw. Be explicit about what was NOT run (real robot, URSim, SDK builds). -->
- [ ] `npm test` passes
- [ ] `mvn -f polyscope5/pom.xml test` passes (if `polyscope5/` changed)
- [ ] New behaviour has a test (a regression test for bug fixes)

## Safety / read-only checklist
UR GO is **read-only by default**. Tick all that apply, or write "n/a".
- [ ] No new command can move the robot, change safety settings, or write to the controller
- [ ] New Dashboard/RTDE/Robot API calls are on the existing allowlists
- [ ] Facts shown to the user carry provenance (live / simulated / unknown); nothing is invented
- [ ] No secrets, tokens, robot IPs, serial numbers or customer data in code, tests, fixtures or logs

## Docs
- [ ] `DEVELOPMENT_STATUS.md` updated (feature class: implemented / tested / planned)
- [ ] Relevant file in `docs/` updated
