# Troubleshooting
- **Ollama offline / no model:** UI shows an AI error; run `ollama list`, check `ai.endpoint`. Core still serves robot data.
- **RTDE not connecting:** check host/port 30004, network. Status shows last error; Core retries with backoff.
- **No controller messages:** the Status view shows the primary-interface state. Check `robot.primaryPort` (30011 on e-Series, PolyScope 5) and, on PolyScope X, `robot.primaryHost` (`urcontrol-primary-read-only`). Port 0 disables the stream. 30001-30003 are refused on purpose (they accept URScript).
- **"Implausible primary-interface package size":** the stream is corrupt or this controller uses a different byte order than assumed (big-endian). Report it with the controller software version; UR GO keeps working with RTDE.
- **Variables "unavailable":** your software version does not provide them; this is expected, not an error.
- **Program context name-only:** import the URScript in the Program section.
- **PSX Robot API errors:** check `robot.robotApiUrl`; unsupported endpoints are listed, others still used.
