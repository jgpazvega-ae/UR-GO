# Installation
1. Ollama: install per https://ollama.com, run `deployment/ollama/install-and-pull.sh qwen3:8b`. Keep it on loopback (see security.md).
2. Core: `scripts/setup/setup.sh`, copy `deployment/configuration/config.example.json` to `.ur-go-data/config.json`, set `robot.host` (and `robot.platform`). Env overrides: UR_GO_OLLAMA_URL, UR_GO_MODEL, UR_GO_ROBOT_HOST, UR_GO_PLATFORM, UR_GO_ROBOT_API_URL, UR_GO_TOKEN, UR_GO_HOST, UR_GO_PORT, UR_GO_DATA_DIR.
3. The robot must allow RTDE (port 30004) from the Core host; on PS5 the Dashboard Server (29999) and, for controller error/warning messages, the read-only primary port (30011). Do not open or configure 30001-30003 for UR GO.
4. URCaps: see polyscope5/README.md and polyscopex/README.md (SDK required, not validated here).
Model is changeable in the UI or config without rebuilding; it is checked against installed models.
