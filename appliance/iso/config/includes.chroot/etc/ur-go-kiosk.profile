# Installed as ~kiosk/.bash_profile by the build hook: start the wizard on the first virtual console only.
if [ "$(tty)" = "/dev/tty1" ]; then exec /etc/ur-go-kiosk.sh; fi
