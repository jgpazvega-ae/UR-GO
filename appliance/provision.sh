#!/usr/bin/env bash
# UR GO appliance provisioner. Turns a fresh Ubuntu Server 24.04 (or Debian 12) machine into the "AI box" for UR GO:
# Ollama (loopback only) + UR GO Core container + firewall limited to the robot network. Idempotent: safe to re-run.
#
#   sudo ./provision.sh --config appliance.conf [--dry-run]
#
# Config keys (shell syntax, see appliance.conf.example): ROBOT_IP, ROBOT_SUBNET, ADMIN_SUBNET, PLATFORM, MODEL, SSH_PORT.
# Payload expected next to this script: payload/ur-go-core.tar (docker save of the Core image) and payload/VERSION.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG=""; DRY=0; FW_ONLY=0
while [ $# -gt 0 ]; do case "$1" in
  --config) CONFIG="$2"; shift 2;;
  --dry-run) DRY=1; shift;;
  --firewall-only) FW_ONLY=1; shift;;
  -h|--help) sed -n 2,9p "$0"; exit 0;;
  *) echo "unknown option: $1" >&2; exit 2;;
esac; done

# Defaults (overridden by the config file)
ROBOT_IP=""; ROBOT_SUBNET=""; ADMIN_SUBNET=""; PLATFORM="polyscope5"; MODEL="auto"; SSH_PORT=22; OFFLINE=0
# shellcheck disable=SC1090
[ -n "$CONFIG" ] && . "$CONFIG"

ROOT="${UR_GO_ROOT:-}"           # test hook: prefix for written paths (never set in production)
ENV_DIR="$ROOT/etc/ur-go"; ENV_FILE="$ENV_DIR/ur-go.env"; DATA_DIR="$ROOT/var/lib/ur-go"
log()  { printf '[ur-go-provision] %s\n' "$*"; }
run()  { if [ "$DRY" = 1 ]; then printf '[dry-run] %s\n' "$*"; else "$@"; fi; }
fail() { printf '[ur-go-provision] ERROR: %s\n' "$*" >&2; exit 1; }

validate() {
  # Offline (ISO first boot): placeholders until the setup wizard stores the real robot address.
  if [ "$OFFLINE" = 1 ]; then [ -n "$ROBOT_IP" ] || ROBOT_IP="192.168.0.100"; [ -n "$ROBOT_SUBNET" ] || ROBOT_SUBNET="192.168.0.0/24"; fi
  [ -n "$ROBOT_IP" ] || fail "ROBOT_IP is required (the robot controller's address)."
  [[ "$ROBOT_IP" =~ ^[A-Za-z0-9._-]+$ ]] || fail "ROBOT_IP has invalid characters."
  [[ "$ROBOT_SUBNET" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$ ]] || fail "ROBOT_SUBNET must be CIDR, e.g. 192.168.0.0/24 (the network that may reach the Core)."
  [ -z "$ADMIN_SUBNET" ] && ADMIN_SUBNET="$ROBOT_SUBNET"
  [[ "$ADMIN_SUBNET" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$ ]] || fail "ADMIN_SUBNET must be CIDR."
  case "$PLATFORM" in polyscope5|polyscopex) ;; *) fail "PLATFORM must be polyscope5 or polyscopex";; esac
  [[ "$SSH_PORT" =~ ^[0-9]+$ ]] || fail "SSH_PORT must be a number"
}

# Pick a Qwen model from the hardware: VRAM if an NVIDIA GPU is present, else ~60% of RAM (CPU-only is slow: stay modest).
pick_model() {
  [ "$MODEL" != "auto" ] && { echo "$MODEL"; return; }
  local vram=0 ram; ram=$(awk '/MemTotal/ {printf "%d", $2/1024/1024}' /proc/meminfo 2>/dev/null || echo 8)
  command -v nvidia-smi >/dev/null && vram=$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits 2>/dev/null | head -1 | awk '{printf "%d", $1/1024}' || echo 0)
  if   [ "${vram:-0}" -ge 12 ]; then echo qwen3:14b
  elif [ "${vram:-0}" -ge 7 ];  then echo qwen3:8b
  elif [ "$ram" -ge 14 ];       then echo qwen3:4b
  else echo qwen3:1.7b; fi
}

install_packages() {
  log "Installing packages (docker, ufw, jq, curl)…"
  run env DEBIAN_FRONTEND=noninteractive apt-get update -qq
  run env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io ufw jq curl ca-certificates pciutils
  run systemctl enable --now docker
}

install_gpu_driver() {
  if lspci 2>/dev/null | grep -qi 'nvidia' && ! command -v nvidia-smi >/dev/null; then
    log "NVIDIA GPU detected without driver: installing the recommended driver (a reboot will be needed)."
    run env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ubuntu-drivers-common
    run ubuntu-drivers install || log "WARNING: driver install failed; Ollama will run on CPU."
    NEED_REBOOT=1
  fi
}

install_ollama() {
  if ! command -v ollama >/dev/null; then
    log "Installing Ollama with the official installer (https://ollama.com/install.sh)…"
    if [ "$DRY" = 1 ]; then echo "[dry-run] curl -fsSL https://ollama.com/install.sh | sh"; else curl -fsSL https://ollama.com/install.sh | sh; fi
  fi
  run install -d "$ROOT/etc/systemd/system/ollama.service.d"
  run install -m 0644 "$HERE/files/ollama-override.conf" "$ROOT/etc/systemd/system/ollama.service.d/override.conf"
  run systemctl daemon-reload
  run systemctl enable --now ollama
  run systemctl restart ollama
}

load_core_image() {
  local tar="$HERE/payload/ur-go-core.tar"
  [ -f "$HERE/payload/VERSION" ] && IMAGE_VERSION="$(tr -d '[:space:]' < "$HERE/payload/VERSION")" || IMAGE_VERSION="0.1.0"
  if [ "$DRY" = 1 ]; then echo "[dry-run] docker load -i $tar   (image ur-go-core:$IMAGE_VERSION)"; return; fi
  [ -f "$tar" ] || fail "payload/ur-go-core.tar not found. Build it with: docker save ur-go-core:$IMAGE_VERSION -o appliance/payload/ur-go-core.tar"
  docker load -i "$tar"
}

write_core_config() {
  log "Writing $ENV_FILE (token is generated once and kept on re-runs)…"
  run install -d -m 0700 "$ENV_DIR"; run install -d -m 0750 -o 1000 -g 1000 "$DATA_DIR"
  local token=""
  [ -f "$ENV_FILE" ] && token="$(sed -n 's/^UR_GO_TOKEN=//p' "$ENV_FILE")"
  [ -n "$token" ] || token="$(head -c 24 /dev/urandom | base64 | tr -d '/+=\n' | head -c 32)"
  if [ "$DRY" = 1 ]; then echo "[dry-run] write $ENV_FILE (ROBOT_HOST=$ROBOT_IP PLATFORM=$PLATFORM, token hidden)"; return; fi
  umask 077
  cat > "$ENV_FILE" <<EOT
UR_GO_HOST=0.0.0.0
UR_GO_PORT=8765
UR_GO_TOKEN=$token
UR_GO_OLLAMA_URL=http://127.0.0.1:11434
UR_GO_ROBOT_HOST=$ROBOT_IP
UR_GO_PLATFORM=$PLATFORM
UR_GO_DATA_DIR=/app/.ur-go-data
UR_GO_IMAGE_VERSION=$IMAGE_VERSION
EOT
  chmod 600 "$ENV_FILE"
}

install_core_service() {
  run install -m 0644 "$HERE/files/ur-go-core.service" "$ROOT/etc/systemd/system/ur-go-core.service"
  run install -m 0755 "$HERE/files/ur-go-doctor" "$ROOT/usr/local/bin/ur-go-doctor"
  run systemctl daemon-reload
  run systemctl enable ur-go-core
  run systemctl restart ur-go-core
}

configure_firewall() {
  log "Firewall: deny incoming; allow SSH from $ADMIN_SUBNET, the Core (8765) from $ROBOT_SUBNET. Ollama (11434) stays loopback-only."
  run ufw --force reset
  run ufw default deny incoming
  run ufw default allow outgoing
  run ufw allow from "$ADMIN_SUBNET" to any port "$SSH_PORT" proto tcp
  run ufw allow from "$ROBOT_SUBNET" to any port 8765 proto tcp
  run ufw --force enable
}

pull_models() {
  local m; m="$(pick_model)"; log "Model for this hardware: $m"
  if [ "$DRY" = 1 ]; then echo "[dry-run] ollama pull $m ; ollama pull nomic-embed-text"; return; fi
  local i=0; until curl -fsS -m 2 http://127.0.0.1:11434/api/version >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 30 ] && { log "WARNING: Ollama not answering; pull the model later from the pendant's AI tab."; return; }; sleep 1; done
  ollama pull "$m" || log "WARNING: could not download $m (no internet?). Use the AI tab on the pendant later."
  ollama pull nomic-embed-text || log "note: embedding model not pulled (knowledge-base search falls back to lexical)."
}

write_motd() {
  [ "$DRY" = 1 ] && return
  local ip; ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  cat > "$ROOT/etc/motd" <<EOT

  UR GO appliance
    Core URL for the URCap : http://${ip:-THIS-MACHINE-IP}:8765
    Access token           : sudo cat /etc/ur-go/ur-go.env   (UR_GO_TOKEN)
    Health check           : sudo ur-go-doctor

EOT
}

NEED_REBOOT=0; IMAGE_VERSION="0.1.0"
validate
if [ "$FW_ONLY" = 1 ]; then configure_firewall; exit 0; fi
[ "$DRY" = 1 ] || [ "$(id -u)" = 0 ] || fail "run as root (sudo)."
if [ "$OFFLINE" = 1 ]; then log "Offline mode: packages are preinstalled; Ollama and models are installed from the setup wizard."; else install_packages; install_gpu_driver; install_ollama; fi
load_core_image
write_core_config
install_core_service
configure_firewall
[ "$OFFLINE" = 1 ] || pull_models
write_motd
run install -d "$DATA_DIR"
[ "$DRY" = 1 ] || touch "$DATA_DIR/provisioned"
log "Done. Run: sudo ur-go-doctor"
[ "$NEED_REBOOT" = 1 ] && { log "A reboot is needed to activate the NVIDIA driver."; run systemctl reboot; }
exit 0
