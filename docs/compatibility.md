# Compatibility matrix
UR GO does **not** assume identical RTDE variables across models/software versions: it requests a candidate list and keeps only what the controller accepts.
| Model | Rated payload used for checks | RTDE variables | Verified on real hardware |
|---|---|---|---|
| UR3e | 3 kg | negotiated at runtime | No |
| UR5e | 5 kg | negotiated at runtime | No |
| UR10e | 12.5 kg | negotiated at runtime | No |
| UR16e | 16 kg | negotiated at runtime | No |
| UR20 | 20 kg | negotiated at runtime | No |
| UR30 | 30 kg | negotiated at runtime | No |

| Interface | PolyScope 5 | PolyScope X |
|---|---|---|
| RTDE | Yes (implemented, tested vs mock) | Via `urcontrol-rtde` service (host name unverified) |
| Dashboard Server | Yes, read-only | Not available to containers |
| Robot API (REST) | n/a | Yes, GET-only (tested vs mock; paths from SDK v0.22 docs) |
| UI integration | URCap Swing (glue unverified) | Web component + container (unverified) |
Only the mock controller has been exercised; all hardware columns are "No" until tested on URSim/real robots.
