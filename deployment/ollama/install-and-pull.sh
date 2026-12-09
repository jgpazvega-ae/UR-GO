#!/usr/bin/env bash
# Installs Ollama (Linux, official installer - review it first: https://ollama.com/install.sh) and pulls a Qwen model.
# Usage: ./install-and-pull.sh [model]   default qwen3:8b  (alternatives: qwen3:14b, qwen3:4b, qwen2.5:7b)
set -euo pipefail
MODEL="${1:-qwen3:8b}"
command -v ollama >/dev/null || { echo "Ollama not found. Install from https://ollama.com/download (review the script before running)."; exit 1; }
ollama pull "$MODEL"
ollama pull nomic-embed-text || echo "optional embedding model not pulled (knowledge base falls back to lexical search)"
ollama list
