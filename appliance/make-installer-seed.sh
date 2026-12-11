#!/usr/bin/env bash
# Builds "ur-go-seed.iso": the unattended-install seed for Ubuntu Server 24.04 LTS (autoinstall / cloud-init NoCloud, label "cidata").
#
# How to use the result:
#   1. Download the official Ubuntu Server 24.04 LTS installer ISO and write it to USB stick A (it is NOT redistributed here).
#   2. Write ur-go-seed.iso to USB stick B (dd/Rufus/balenaEtcher) - or attach it as a second CD in a VM.
#   3. Boot the target PC from A with B plugged in. At the GRUB menu press "e", add `autoinstall` to the linux line, F10.
#      (Without that word the installer asks "Continue with autoinstall?" - answer yes.)
#   4. The PC installs Ubuntu, reboots, and on first boot provisions Ollama + UR GO Core + firewall (needs internet once).
#
# Requires: xorriso, openssl.   Example:
#   ./make-installer-seed.sh --robot-ip 192.168.0.100 --robot-subnet 192.168.0.0/24 --ssh-key-file ~/.ssh/id_ed25519.pub \
#       --core-image ../ur-go-core.tar --out ur-go-seed.iso
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROBOT_IP=""; ROBOT_SUBNET=""; ADMIN_SUBNET=""; PLATFORM="polyscope5"; MODEL="auto"; HOSTNAME_="ur-go-ai"; ADMIN_USER="urgo"
SSH_KEY_FILE=""; STATIC_IP=""; GATEWAY=""; DNS="1.1.1.1"; WIPE=0; CORE_IMAGE=""; OUT="ur-go-seed.iso"; VERSION="0.1.0"
usage() { sed -n 2,16p "$0"; exit "${1:-0}"; }
while [ $# -gt 0 ]; do case "$1" in
  --robot-ip) ROBOT_IP="$2"; shift 2;; --robot-subnet) ROBOT_SUBNET="$2"; shift 2;; --admin-subnet) ADMIN_SUBNET="$2"; shift 2;;
  --platform) PLATFORM="$2"; shift 2;; --model) MODEL="$2"; shift 2;; --hostname) HOSTNAME_="$2"; shift 2;; --admin-user) ADMIN_USER="$2"; shift 2;;
  --ssh-key-file) SSH_KEY_FILE="$2"; shift 2;; --static-ip) STATIC_IP="$2"; shift 2;; --gateway) GATEWAY="$2"; shift 2;; --dns) DNS="$2"; shift 2;;
  --wipe-disk) WIPE=1; shift;; --core-image) CORE_IMAGE="$2"; shift 2;; --out) OUT="$2"; shift 2;; --version) VERSION="$2"; shift 2;;
  -h|--help) usage 0;; *) echo "unknown option: $1" >&2; usage 2;;
esac; done
die() { echo "ERROR: $*" >&2; exit 1; }
[ -n "$ROBOT_IP" ] && [ -n "$ROBOT_SUBNET" ] || die "--robot-ip and --robot-subnet are required"
[ -r "$SSH_KEY_FILE" ] || die "--ssh-key-file (public key to allow SSH) is required"
[ -r "$CORE_IMAGE" ] || die "--core-image (docker save of ur-go-core:$VERSION) is required"
[[ "$HOSTNAME_" =~ ^[a-z0-9-]+$ ]] || die "hostname: lowercase letters, digits, dash"
[[ "$ADMIN_USER" =~ ^[a-z][a-z0-9_-]*$ ]] || die "admin user name invalid"
command -v xorriso >/dev/null || die "xorriso not found (apt install xorriso)"; command -v openssl >/dev/null || die "openssl not found"
if [ -n "$STATIC_IP" ]; then [ -n "$GATEWAY" ] || die "--gateway is required with --static-ip"; fi

# Console password (for the local keyboard/screen; SSH uses the key only). Asked interactively, stored only as a SHA-512 hash.
if [ -n "${UR_GO_ADMIN_PASSWORD:-}" ]; then PW="$UR_GO_ADMIN_PASSWORD"; else read -r -s -p "Console password for user $ADMIN_USER: " PW; echo; fi
[ "${#PW}" -ge 10 ] || die "password must have at least 10 characters"
PWHASH="$(printf '%s' "$PW" | openssl passwd -6 -stdin)"; unset PW
KEY="$(head -1 "$SSH_KEY_FILE")"; case "$KEY" in ssh-*|ecdsa-*|sk-*) ;; *) die "$SSH_KEY_FILE does not look like an SSH public key";; esac

W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT; SEED="$W/seed"; P="$SEED/ur-go-appliance"
mkdir -p "$P/files" "$P/payload"
cp "$HERE/provision.sh" "$P/"; cp "$HERE"/files/* "$P/files/"; chmod +x "$P/provision.sh"
cp "$CORE_IMAGE" "$P/payload/ur-go-core.tar"; echo "$VERSION" > "$P/payload/VERSION"
cat > "$P/appliance.conf" <<EOT
ROBOT_IP=$ROBOT_IP
ROBOT_SUBNET=$ROBOT_SUBNET
ADMIN_SUBNET=${ADMIN_SUBNET:-$ROBOT_SUBNET}
PLATFORM=$PLATFORM
MODEL=$MODEL
SSH_PORT=22
EOT
touch "$SEED/meta-data"

if [ -n "$STATIC_IP" ]; then NET="  network:
    version: 2
    ethernets:
      all-en:
        match: {name: \"en*\"}
        dhcp4: false
        addresses: [$STATIC_IP]
        routes: [{to: default, via: $GATEWAY}]
        nameservers: {addresses: [$DNS]}"
else NET="  network:
    version: 2
    ethernets:
      all-en: {match: {name: \"en*\"}, dhcp4: true}"; fi
if [ "$WIPE" = 1 ]; then STORAGE="  storage:
    layout: {name: direct}   # --wipe-disk: ERASES the largest disk without asking"
else STORAGE="  interactive-sections: [storage]   # you choose the target disk on screen (safe default)"; fi

cat > "$SEED/user-data" <<EOT
#cloud-config
autoinstall:
  version: 1
  locale: en_US.UTF-8
  keyboard: {layout: us}
  identity:
    hostname: $HOSTNAME_
    username: $ADMIN_USER
    password: "$PWHASH"
  ssh:
    install-server: true
    allow-pw: false
    authorized-keys: ["$KEY"]
$NET
$STORAGE
  updates: security
  late-commands:
    - mkdir -p /tmp/seed
    - mount -L cidata /tmp/seed
    - cp -a /tmp/seed/ur-go-appliance /target/opt/ur-go-appliance
    - cp /target/opt/ur-go-appliance/files/ur-go-firstboot.service /target/etc/systemd/system/ur-go-firstboot.service
    - curtin in-target --target=/target -- systemctl enable ur-go-firstboot.service
    - umount /tmp/seed
  shutdown: reboot
EOT
xorriso -as mkisofs -quiet -volid cidata -joliet -rock -o "$OUT" "$SEED" 2>&1 | tail -2
echo "Created $OUT ($(du -h "$OUT" | cut -f1)). Robot: $ROBOT_IP, platform: $PLATFORM, disk: $([ $WIPE = 1 ] && echo 'WIPE largest disk' || echo 'you choose')."
