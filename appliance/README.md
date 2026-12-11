# UR GO appliance: the "AI box" (Ubuntu Server + Ollama + UR GO Core)

A dedicated PC on the robot network that runs the local AI and the UR GO Core. The URCap on the pendant only talks to it
(`http://<box IP>:8765` + access token). The robot controller never runs the model.

We do **not** ship a custom Linux distribution (no ISO to maintain or redistribute). We use the official **Ubuntu Server 24.04 LTS**
installer plus a seed that configures everything unattended. Same result, security updates from Ubuntu, nothing to rebuild.

## What the box ends up with
| Piece | Configuration |
|---|---|
| Ollama | Official installer, **loopback only** (`127.0.0.1:11434`, no authentication), systemd service. NVIDIA driver installed if a GPU is found. |
| UR GO Core | Docker container (read-only filesystem, all capabilities dropped, non-root), systemd service `ur-go-core`, data in `/var/lib/ur-go`. |
| Token | Random, generated once, in `/etc/ur-go/ur-go.env` (mode 600). Enter it in the URCap > Settings > Access token. |
| Firewall (ufw) | Deny incoming; SSH only from `ADMIN_SUBNET`; port 8765 only from `ROBOT_SUBNET`. |
| Model | Qwen3 size chosen from VRAM/RAM (`MODEL=auto`), plus `nomic-embed-text`. Needs internet **once**; more models later from the URCap's **AI** tab. |
| Tools | `sudo ur-go-doctor` (health check), login banner with the Core URL. |

## Option 0: bootable ISO with a graphical installer and setup wizard (built by GitHub Actions)
The workflow `.github/workflows/build-iso.yml` builds `ur-go-appliance-<version>-amd64.iso` (Debian 12 based, ~1.5 GB): graphical installer,
then on the box's own screen a **setup wizard** (EN/ES, touch friendly) with 4 steps:
1. **Network**: pick the port, DHCP or fixed IP (writes netplan, updates the firewall subnet).
2. **Robot**: enter the robot IP and press *Test connection*: ping + TCP checks of Dashboard 29999, RTDE 30004 and primary 30011, and confirms a Universal Robots controller answers (read-only checks only).
3. **AI**: installs Ollama (needs internet once) and downloads a Qwen model with a progress bar.
4. **Summary**: the Core URL and the access token to type into the URCap.

Get the ISO: GitHub > Actions > *Build appliance ISO* > latest run > artifact `ur-go-appliance-iso` (or the draft release if the run was started with *release*). Write it to a USB stick
(balenaEtcher, Rufus in DD mode, or `dd`), boot the target PC from it, choose **Graphical install** (or try it live), then reboot into the installed system.
The wizard listens on **127.0.0.1 only** (it is used from the box's own screen); it never configures the robot.
Limits: the NVIDIA proprietary driver is not on the image (CPU inference by default; add it later); Secure Boot must be off or the shim of Debian is used.

## Option A: unattended installer (new PC)
1. Get the Core image tar from the release bundle (no Docker needed): `tar xzf ur-go-0.1.0.urcapx ur-go-core/ur-go-core.tar`
2. Build the seed (needs `xorriso`, `openssl`; asks for a console password, stored only as a hash):
   ```bash
   ./appliance/make-installer-seed.sh --robot-ip 192.168.0.100 --robot-subnet 192.168.0.0/24 \
     --ssh-key-file ~/.ssh/id_ed25519.pub --core-image ur-go-core/ur-go-core.tar \
     --static-ip 192.168.0.50/24 --gateway 192.168.0.1 --out ur-go-seed.iso
   ```
   Omit `--static-ip` for DHCP (then reserve the address in your router). `--platform polyscopex` for PolyScope X. By default you choose the target disk on screen; `--wipe-disk` erases the largest disk without asking.
3. Official Ubuntu Server 24.04 ISO on USB stick A; `ur-go-seed.iso` on USB stick B. Boot from A with B plugged in; at the GRUB menu press `e`, add `autoinstall` to the `linux` line, F10.
4. After the reboot the first-boot service provisions everything (follow with `journalctl -fu ur-go-firstboot`). Then `sudo ur-go-doctor`.

## Option B: existing Ubuntu/Debian machine (simplest, the most-tested path)
```bash
cp appliance/appliance.conf.example appliance.conf   # edit it
mkdir -p appliance/payload && cp ur-go-core/ur-go-core.tar appliance/payload/ && echo 0.1.0 > appliance/payload/VERSION
sudo ./appliance/provision.sh --config appliance.conf --dry-run   # review what it will do
sudo ./appliance/provision.sh --config appliance.conf
```
Re-running is safe (the token is kept). Note: it **resets ufw** to the rules above.

## Then on the robot
Install the URCap (PolyScope 5 `.urcap` / PolyScope X `.urcapx`), open UR GO > Settings: set **Core URL** to `http://<box IP>:8765` and the **token**.
In the **AI** tab check the model; download another one if you want.
PolyScope X: the `.urcapx` runs its own Core container on the controller; to use the box instead, point that Core's `UR_GO_OLLAMA_URL` at the box and
open Ollama to the controller's address only (a second firewall rule + `OLLAMA_HOST` bound to that one interface). Prefer pointing the URCap frontend at the box's Core.

## Security notes
- SSH is key-only. Keep the box off the office/internet network; it needs internet only for downloads (disable the route afterwards if you like).
- The Core is read-only toward the robot: only RTDE/Dashboard queries and the read-only primary interface (30011).
- The token travels in plain HTTP inside the robot network; use an isolated network or put a TLS reverse proxy in front if the network is not trusted.

## Verification status (honest)
| Piece | Status |
|---|---|
| `provision.sh` | shellcheck clean; `--dry-run` reviewed. **Never run on a real machine/VM** (no KVM or Ubuntu ISO in the dev environment). |
| `make-installer-seed.sh` | Produces a `cidata` ISO with valid autoinstall YAML and payload (checked). **Never booted.** |
| Autoinstall `late-commands` (mount the seed by label, enable first-boot unit) | **Unverified**: if it fails, run Option B after install. |
| `ur-go-core.service`, `ur-go-doctor` | Unit syntax checked; the same container was run against URSim 5.26 earlier. Not run under systemd here. |
| Ollama official installer, NVIDIA driver step, model auto-pick | Unverified (no internet/GPU in the dev environment). |

## Pairing, discovery and offline models

- **Pairing:** in the wizard, "Pair code" shows a one-time 6-digit code (10 min, single use, lockout after 5 wrong tries). In the PS5 URCap: Settings → "Find UR GO box on the network" then "Pair with box (6-digit code)…". The URCap stores the returned token; no token typing needed.
- **Discovery:** Core answers a UDP broadcast on port 8766 (`URGO-DISCOVER?1`) with product/version/port/name only. The wizard's "Find robots" scans the local /24 for UR Dashboard (port 29999).
- **Token rotation:** wizard → "Regenerate token".
- **Offline models:** build a pack with `python3 appliance/wizard/make_model_pack.py <usb>/ur-go-models <models>` and plug the USB into the box; the wizard imports it.
