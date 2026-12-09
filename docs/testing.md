# Testing
`npm test` (build + node:test): unit tests (RTDE codec, allowlists, URScript parsing, diagnostics, optimizer, config, knowledge, AI) and integration tests against the mock controller (RTDE+Dashboard+Robot API) and mock Ollama (ok/500/hang/drop/bad-json).
`UR_GO_E2E_OLLAMA=http://127.0.0.1:11434 npm test` also runs the real-Ollama test. PS5: `cd polyscope5 && mvn test`.
Simulated data is always labelled (`UR GO MOCK`, origin=simulated, SIMULATED DATA chip).
