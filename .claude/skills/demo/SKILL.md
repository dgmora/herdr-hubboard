---
name: demo
description: Retake preview.png, the board screenshot used by RECIPE.md, from demo data in the running Herdr.app window. Use when asked to refresh, retake or update the preview or demo screenshot.
---

# Retake the preview screenshot

Herdr commands need the sandbox disabled. Never kill or restart the app.

1. Ask David to put the Herdr window full screen on the 24" monitor (4K, UI
   at 1920×1080). Don't use `window.maximize`: it toggles.
2. Make a demo copy of the active layout, with `"demo": true` on the sync block:

   ```sh
   L=$(herdr-app status | python3 -c 'import json,sys;print(json.load(sys.stdin)["layout"])')
   python3 - "$L" <<'EOF'
   import json, sys, pathlib
   d = pathlib.Path.home() / ".config/herdr-app/layouts"
   tree = json.loads((d / f"{sys.argv[1]}.json").read_text())
   def walk(n):
       if isinstance(n, dict):
           if n.get("mod") == "hubboard" and n.get("props", {}).get("role") == "sync":
               n["props"]["demo"] = True
           for v in n.values(): walk(v)
       elif isinstance(n, list):
           for v in n: walk(v)
   walk(tree)
   (d / "hubboard-demo.json").write_text(json.dumps(tree, indent=2))
   EOF
   ```

3. Show it with the board open. Hide the sidebar's spaces and agents: they
   show David's real work, and this repo is public.

   ```sh
   herdr-app do layout.switch --name hubboard-demo
   herdr-app do layout.select --stack hubboard --child hubboard-board
   herdr-app do layout.hide --id sidebar-lists
   ```

4. Run `herdr-app shot "$PWD/preview.png"`, then look at the picture. It
   should be about 3840 px wide, show only demo data (`@sam`, `SHOP-…`)
   with no real names anywhere, and leave no column cramped. If anything is
   wrong, fix the cause and take the shot again.
5. Restore the original layout and delete the copy:

   ```sh
   herdr-app do layout.switch --name "$L"
   rm ~/.config/herdr-app/layouts/hubboard-demo.json
   ```

   The board keeps showing demo data until the next GitHub sync; pressing
   `r` on the board syncs now.

6. Commit `preview.png`.
