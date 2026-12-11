#!/bin/sh
# Opens a second Herdr window with its own home and herdr-core, showing the
# board on demo data next to made-up worktree spaces running claude and herdr.
set -eu
D=${TMPDIR:-/tmp}/hubboard-demo
REPO=$(cd "$(dirname "$0")/../../.." && pwd)
REAL=$HOME/.config/herdr-app
export HERDR_APP_HOME=$D/home HC_SESSION=hubboard-demo
H=$HERDR_APP_HOME

{ [ -e "$D" ] || [ -e "$HOME/.local/state/herdr-core/hubboard-demo" ]; } && { echo "$D exists: run cleanup.sh first" >&2; exit 1; }
mkdir -p "$H/mods" "$H/layouts"
echo '{"frame.welcomed":"finished"}' >"$H/shared.json"
cp "$REAL/keys.json" "$REAL/update-notes.json" "$REAL/window.json" "$H/"

L=$(env -u HERDR_APP_HOME -u HC_SESSION herdr-app status | python3 -c 'import json,sys;print(json.load(sys.stdin)["layout"])')
python3 - "$REAL/layouts/$L.json" "$H/layouts/hubboard-demo.json" <<'EOF'
import json, sys, pathlib
tree = json.loads(pathlib.Path(sys.argv[1]).read_text())
def walk(n):
    if isinstance(n, dict):
        if n.get("mod") == "hubboard" and n.get("props", {}).get("role") == "sync":
            n["props"]["demo"] = True
        for v in n.values(): walk(v)
    elif isinstance(n, list):
        for v in n: walk(v)
walk(tree)
pathlib.Path(sys.argv[2]).write_text(json.dumps(tree, indent=2))
EOF
for m in $(grep -o '"mod": *"[^"]*"' "$H/layouts/hubboard-demo.json" | sed 's/.*"\([^"]*\)"$/\1/' | sort -u); do
  [ "$m" = hubboard ] && src=$REPO/mods/hubboard || src=$REAL/mods/$m
  [ -e "$src" ] && ln -s "$src" "$H/mods/$m"
done

R=$D/storefront
git init -q -b main "$R"
git -C "$R" commit -q --allow-empty -m init
# Branches and remote match PRs in demo.js, so the board links them to these spaces.
git -C "$R" remote add origin https://github.com/acme/storefront.git
for b in feature/SHOP-142/delivery-estimates feature/SHOP-160/lazy-images; do
  git -C "$R" worktree add -q -b "$b" "$D/wt/$(echo "$b" | tr / -)"
done

nohup herdr-app >"$D/app.log" 2>&1 &
echo $! >"$D/pid"
i=0; until herdr-app status >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 30 ] && exit 1; sleep 1; done

herdr-app do layout.switch --name hubboard-demo >/dev/null
herdr-app do space.new --folder "$R" >/dev/null
herdr-app do space.new --folder "$D/wt/feature-SHOP-142-delivery-estimates" --argv '["claude"]' >/dev/null
herdr-app do space.new --folder "$D/wt/feature-SHOP-160-lazy-images" --argv '["herdr","--session","hubboard-demo"]' >/dev/null
herdr-app do layout.select --stack hubboard --child hubboard-board >/dev/null
echo "demo window up; shoot with: HERDR_APP_HOME=$H herdr-app shot <file>"
