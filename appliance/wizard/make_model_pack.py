#!/usr/bin/env python3
"""Creates an offline model pack for the UR GO appliance from a machine that already has the models in Ollama.

    python3 appliance/wizard/make_model_pack.py /media/usb/ur-go-models qwen3:4b nomic-embed-text:latest

Copies only the manifests and blobs those models need into <out>/{manifests,blobs}. Put the folder "ur-go-models" at the top of a USB stick; the
setup wizard (AI step > "Import models from USB") finds it. Ollama's models directory is ~/.ollama/models (or /usr/share/ollama/.ollama/models for the service).
"""
import json, shutil, sys
from pathlib import Path


def pack(models_dir, out, names):
    models_dir, out = Path(models_dir), Path(out)
    copied = 0
    for name in names:
        repo, _, tag = name.partition(":"); tag = tag or "latest"
        man = models_dir / "manifests" / "registry.ollama.ai" / "library" / repo / tag
        if not man.is_file(): raise SystemExit(f"model {name} not found in {models_dir}")
        dst = out / "manifests" / "registry.ollama.ai" / "library" / repo; dst.mkdir(parents=True, exist_ok=True); shutil.copy2(man, dst / tag)
        m = json.loads(man.read_text())
        digests = [m["config"]["digest"]] + [layer["digest"] for layer in m["layers"]]
        (out / "blobs").mkdir(parents=True, exist_ok=True)
        for d in digests:
            blob = models_dir / "blobs" / d.replace(":", "-")
            if not blob.is_file(): raise SystemExit(f"missing blob {blob}")
            shutil.copy2(blob, out / "blobs" / blob.name); copied += 1
    return copied


if __name__ == "__main__":
    if len(sys.argv) < 4: raise SystemExit(__doc__)
    default = Path.home() / ".ollama" / "models"
    n = pack(default if default.is_dir() else "/usr/share/ollama/.ollama/models", sys.argv[1], sys.argv[2:])
    print(f"Pack written to {sys.argv[1]} ({n} blobs).")
