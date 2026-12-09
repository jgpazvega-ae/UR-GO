#!/usr/bin/env python3
"""Validates polyscopex/manifest.yaml against the official PolyScope X manifest JSON schema.

The schema (manifest-spec-*.json) ships with the PolyScope X SDK and is under Universal Robots' SDK license, so it is NOT
stored in this repository. Point this script at your local copy:

    python3 polyscopex/scripts/validate-manifest.py <path/to/manifest-spec-X.json> [polyscopex/manifest.yaml]

Also checks what the schema cannot: artifact ids are unique, and only read-only controller services are requested.
Requires: pip install pyyaml jsonschema
"""
import json, sys, pathlib
try:
    import yaml, jsonschema
except ImportError:
    sys.exit('Missing dependency. Run: pip install pyyaml jsonschema')

if len(sys.argv) < 2:
    sys.exit(__doc__)
schema = json.loads(pathlib.Path(sys.argv[1]).read_text())
path = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else pathlib.Path(__file__).resolve().parents[1] / 'manifest.yaml'
manifest = yaml.safe_load(path.read_text())
cls = jsonschema.validators.validator_for(schema)
errors = sorted(cls(schema).iter_errors(manifest), key=lambda e: list(e.path))
for e in errors:
    print(f"SCHEMA  {'/'.join(map(str, e.path)) or '<root>'}: {e.message[:200]}")

art = manifest.get('artifacts', {}) if isinstance(manifest, dict) else {}
ids = [a.get('id') for k in ('containers', 'webArchives', 'rosTypes') for a in art.get(k, []) or []]
dups = sorted({i for i in ids if ids.count(i) > 1})
if dups:
    errors.append(print('UNIQUE  artifact ids must be unique across containers/webArchives/rosTypes:', dups))
WRITE_CAPABLE = {'urcontrol-primary', 'urcontrol-secondary', 'urcontrol-real-time', 'urcontrol-interpreter', 'modbus-tcp', 'profinet', 'ethernet-ip', 'ros2'}
for c in art.get('containers', []) or []:
    for s in c.get('services', []) or []:
        if s.get('service') in WRITE_CAPABLE:
            errors.append(print(f"READONLY  container {c.get('id')} requests '{s['service']}', which can accept commands. UR GO is read-only: use the *-read-only services or urcontrol-rtde."))
print('OK: manifest is valid' if not errors else f'FAILED: {len(errors)} problem(s)')
sys.exit(1 if errors else 0)
