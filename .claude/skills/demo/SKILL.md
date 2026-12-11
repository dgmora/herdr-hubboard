---
name: demo
description: Retake preview.png, the board screenshot used by RECIPE.md, from demo data in a separate Herdr.app window. Use when asked to refresh, retake or update the preview or demo screenshot.
---

# Retake the preview screenshot

The shot comes from a second Herdr.app window with its own home and its own
herdr-core (`HC_SESSION=hubboard-demo`), so none of David's real spaces,
agents or names can show. This repo is public. Every command here needs the
sandbox disabled. Never touch David's own window or core.

1. Run `.claude/skills/demo/stage.sh`. It copies David's active layout
   (with `"demo": true` on the sync block), keys and window size, links the
   layout's mods, makes a throwaway `acme/storefront` repo whose branches match demo PRs with two worktrees, and opens
   the window with Claude in one worktree space and herdr in the other, so the
   sidebar shows worktrees and agent icons. The board is open.
2. Wait ~15 s for Claude's toast to fade, then run
   `HERDR_APP_HOME=$TMPDIR/hubboard-demo/home herdr-app shot "$PWD/preview.png"`
   and look at it. It should be about 3840 px wide, show only demo data
   (`@sam`, `SHOP-…`, `storefront`) and leave no column cramped. If the window is
   small, ask David to make it full screen on the 4K monitor, then shoot again.
3. Always run `.claude/skills/demo/cleanup.sh`, even if a step failed. It
   closes the window and removes the demo core, the herdr session and the
   temp files.
4. Commit `preview.png`.
