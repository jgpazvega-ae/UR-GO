#!/usr/bin/env bash
# Builds the UR GO appliance ISO (Debian 12 live + graphical installer + UR GO setup wizard).
# Run as root inside a Debian bookworm environment (CI does this in a privileged container):
#   ./appliance/iso/build.sh <ur-go-core-image.tar> <output-dir> [version]
set -euo pipefail
CORE_TAR="${1:?path to docker save of ur-go-core}"; OUT="${2:?output dir}"; VERSION="${3:-0.1.0}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; APP="$(cd "$HERE/.." && pwd)"
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq live-build debootstrap squashfs-tools xorriso mtools dosfstools grub-pc-bin grub-efi-amd64-bin grub-common syslinux syslinux-common isolinux ca-certificates

W="$(mktemp -d /var/tmp/ur-go-iso.XXXX)"; cd "$W"
mkdir -p config; cp -a "$HERE/config/." config/
# Appliance files inside the image
A=config/includes.chroot/opt/ur-go-appliance
mkdir -p "$A/payload" "$A/files" "$A/wizard"
cp "$APP/provision.sh" "$A/"; cp "$APP"/files/* "$A/files/"; cp "$APP/wizard/ur_go_wizard.py" "$APP/wizard/index.html" "$A/wizard/"
chmod +x "$A/provision.sh" "$A/files/ur-go-doctor"
cp "$CORE_TAR" "$A/payload/ur-go-core.tar"; echo "$VERSION" > "$A/payload/VERSION"

lb config noauto \
  --distribution bookworm --architectures amd64 --linux-flavours amd64 \
  --archive-areas "main contrib non-free-firmware" \
  --binary-images iso-hybrid --bootloaders "syslinux,grub-efi" \
  --debian-installer live --debian-installer-gui true \
  --apt-recommends false --memtest none --win32-loader false \
  --iso-application "UR GO appliance" --iso-volume "UR_GO_APPLIANCE" --iso-publisher "UR GO project" \
  --bootappend-live "boot=live components noautologin quiet"

lb build 2>&1 | tee "$W/build.log"
ISO="$(ls "$W"/*.iso | head -1)"; mkdir -p "$OUT"
cp "$ISO" "$OUT/ur-go-appliance-$VERSION-amd64.iso"; cp "$W/build.log" "$OUT/build.log"
( cd "$OUT" && sha256sum "ur-go-appliance-$VERSION-amd64.iso" > SHA256SUMS && ls -la )
