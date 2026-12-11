# AGENTS.md

This file provides guidance to coding agents (Claude Code, Codex) when working with code in this repository.

hubboard is a Herdr.app mod: a keyboard-driven board of GitHub PRs (and optionally Jira tickets) shown next to Herdr workspaces. User-facing docs are in `README.md`; `RECIPE.md` is the short store-style description and must keep its warning about network access and the programs the mod runs.

## Commands

```sh
node --test mods/hubboard/*.test.mjs                 # all tests
node --test mods/hubboard/model.test.mjs             # one file
node --test --test-name-pattern "workCards" mods/hubboard/model.test.mjs   # one test
herdr-app check mods/hubboard                      # validate the mod with Herdr.app
```

Development tools (Node, Prettier, lefthook) are pinned in `mise.toml`; `mise install` sets them up and installs the git hooks. The lefthook pre-commit hook formats staged files with Prettier, so commit through it and never skip it. Run `prettier --write .` to format everything by hand.

The mod itself has no build step and no dependencies. Install by copying or symlinking `mods/hubboard/` to `~/.config/herdr-app/mods/hubboard`. Set `"demo": true` on the `sync` block to run the board on made-up data (`demo.js`) without calling any CLI.

`mods/hubboard/gpui-kit.d.ts` and `mods/hubboard/jsconfig.json` are untracked local typings for the `gpui-kit`, `gpui-base` and `herdr` modules the runtime provides; use them to look up the host API.

## Architecture

- `main.js` is the single mod entry. Herdr instantiates it once per layout block, and the block's `role` prop (`sync`, `nav`, `board`) picks what it becomes. The board is shown by switching the `hubboard` stack in the layout to its `hubboard-board` child.
- Roles talk only through Herdr shared state, with versioned keys defined in `sync.js` (`work.snapshot.v1`, `work.config.v1`, seen/ignored/lease/refresh keys). Other mods read `work.snapshot.v1` and `work.config.v1`, so treat their shape as a public contract and bump the version on breaking changes.
- `sync.js` (`WorkSync`) ticks every 3s and decides whether GitHub, tickets or workspace links are due. Several Herdr windows each run a sync block; a lease in shared state makes only one of them fetch. A snapshot is published only when a source completes.
- `workspaces.js` turns Herdr spaces into the workspace list (repo, branch, ticket) cards link to. `WorkSync` builds it into `work.workspaces.v1`, unless another mod publishes `work.demands.v1`, which wins (documented in the README).
- `providers.js` fetches through `gh` GraphQL and the ticket CLI, via `exec` optionally wrapped in the configured login shell (`viaShell`).
- `tickets.js` holds ticket-system adapters (`name`, `assigned`, `lookup`, `badge`, `url`, `commentUrl`). Jira via the `twg` CLI is the only one; add new systems there.
- `model.js` is pure logic (PR classification by whose turn it is, review events, ticket key parsing, badges, card grouping) and carries most tests. Put new decision logic here, not in `board.js`/`sync.js`, so it stays testable under plain Node.
- `board.js` renders the board, panel and keyboard handling; `help.js` is the `?` overlay.
- `logging.js` writes to `~/.config/herdr-app/logs/mods.log`. It must never log tokens, queries or payloads; failures are reduced to a sanitized `failureKind`.
- Nothing runs IO when `checking()` is true (during `herdr-app check`).
