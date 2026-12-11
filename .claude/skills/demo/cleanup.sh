#!/bin/sh
# Closes the demo window from stage.sh and removes everything it made.
D=${TMPDIR:-/tmp}/hubboard-demo
export HC_SESSION=hubboard-demo
[ -f "$D/pid" ] && kill "$(cat "$D/pid")" 2>/dev/null
herdr session stop hubboard-demo >/dev/null 2>&1
herdr session delete hubboard-demo >/dev/null 2>&1
hc server stop >/dev/null 2>&1
rm -rf "$D" "$HOME/.local/state/herdr-core/hubboard-demo" "$HOME/.config/herdr/sessions/hubboard-demo"
