# Contributing to UR GO

Full operational guide (Spanish): **[docs/github-workflow.md](docs/github-workflow.md)**. Summary:

1. Branch from an up-to-date `main` (`feat/…`, `fix/…`, `docs/…`, `chore/…`). Never commit directly to `main`.
2. Run the tests: `npm test` (and `mvn -f polyscope5/pom.xml test` if you touched Java). Add a test for new behaviour and a regression test for every bug fix.
3. Keep UR GO **read-only**: nothing that moves the robot, changes safety settings or writes to a controller. See [docs/security.md](docs/security.md).
4. Update `DEVELOPMENT_STATUS.md` honestly (implemented / tested / planned; what was *not* run).
5. Open a PR using the template; wait for CI; **squash and merge**; delete the branch.
6. This repository is public: never commit secrets, robot IPs/serials, customer programs or vendor-copyrighted manuals.

Security issues: see [SECURITY.md](SECURITY.md).
