#!/bin/sh
# Full-screen setup wizard on the box's own display. Restarts if the browser/compositor exits.
export WLR_NO_HARDWARE_CURSORS=1 XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
while true; do
  cage -s -- chromium --kiosk --no-first-run --disable-features=Translate --ozone-platform=wayland \
     --user-data-dir=/tmp/kiosk-profile --password-store=basic http://127.0.0.1:8080
  sleep 2
done
