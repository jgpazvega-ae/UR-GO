# Local AI (Ollama + Qwen) and what the URCap can do about it

**The URCap does not run the language model.** A robot controller (PolyScope 5 or X) has to keep real-time control and
safety functions running; a Qwen model needs GBs of RAM and heavy CPU/GPU. UR GO therefore keeps the model on a separate
machine on the robot's trusted network, running [Ollama](https://ollama.com).

## What the URCap/Core *can* do (implemented)
- **Download a model into your Ollama server with one tap.** PolyScope 5: tab **AI**. Web UI: Settings > *Download a local model*.
  The Core calls Ollama's `POST /api/pull` and shows progress; one download at a time, cancellable, never automatic.
- Allowlisted models only (`ai/model-manager/installer.ts`): `qwen3:1.7b`, `qwen3:4b`, `qwen3:8b`, `qwen3:14b` and `nomic-embed-text`
  (knowledge-base search). Anything else is refused before reaching Ollama.
- After the download the Core selects the Qwen model automatically.
- API: `GET /api/ai/catalog`, `GET /api/ai/pull`, `POST /api/ai/pull {model}`, `POST /api/ai/pull/cancel` (all behind the access token when one is set; each start is audit-logged).

## What it cannot do
- **Install Ollama itself.** Install it once on the AI machine (Windows/macOS/Linux installer from ollama.com, or `docker run -d -p 11434:11434 ollama/ollama`), then set the Core's endpoint (`UR_GO_OLLAMA_URL`, default `http://127.0.0.1:11434`; Settings in the UI).
- Give the Ollama host internet access (only that host, only for the download).
- Pick hardware for you. Rough guide: 4B ~2.5 GB download, CPU-only PCs are slow; 8B is the quality/size sweet spot with a GPU or 16 GB RAM.

## Network and safety notes
- Bind Ollama to the trusted network only; never expose it publicly (it has no authentication).
- Downloading touches only the Ollama server. It never writes to the robot and does not change the Core's read-only guarantees.

## Dedicated AI machine
See `appliance/README.md`: an unattended Ubuntu Server installer seed (or a provisioning script for an existing machine) that sets up Ollama, the Core, the firewall and a model.

## Option: everything inside PolyScope X
Possible in principle (a second container in the `.urcapx`), but **not shipped**: it would share the controller's CPU/RAM with the robot
software and the container cannot rely on a GPU. Use a separate AI machine unless you have measured that the controller has headroom.

## Verified
Core installer tested against a simulated Ollama (progress, success, error, unreachable, cancel, allowlist). PolyScope 5 panel and web UI
driven against that simulation. **Not verified:** a real Ollama download (no internet/Ollama in the dev environment).
