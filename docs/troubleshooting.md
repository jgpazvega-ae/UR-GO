# Troubleshooting
- **Ollama offline / no model:** UI shows an AI error; run `ollama list`, check `ai.endpoint`. Core still serves robot data.
- **RTDE not connecting:** check host/port 30004, network. Status shows last error; Core retries with backoff.
- **Variables "unavailable":** your software version does not provide them; this is expected, not an error.
- **Program context name-only:** import the URScript in the Program section.
- **PSX Robot API errors:** check `robot.robotApiUrl`; unsupported endpoints are listed, others still used.
