# hubboard

A keyboard-driven work board that swaps in for your Herdr workspaces. A
switch at the bottom of the sidebar flips between _Workspaces_ and _Board_.
The board shows your GitHub pull requests grouped by whose turn it is, PRs
waiting on your review, and optionally your Jira tickets by status. Each card
links to the workspace whose branch matches it.

**It reaches the network and runs programs**: `gh` (GitHub GraphQL API),
the system opener for links (`open`, `xdg-open` or `explorer.exe`) and, when the Jira ticket system is configured,
`twg`. With `tickets.sync` on, it changes your Jira tickets' status through `twg`. It writes a log to `~/.config/herdr-app/logs/mods.log`.

![hubboard](preview.png)

## What you see

- **Sidebar switch** (`nav` block, 36px tall, `chrome` background, top
  border): two 26px tabs, _›\_ Workspaces_ and _▦ Board_, 12.5px text. The
  active tab has the `selected` background. The Board tab carries a round
  `ansi3` badge with the count of items that need you. Under 160px of
  sidebar width only the icons show.
- **Board** (`board` block, fills the workspace area): sections _My work_,
  _Reviews_ and, with tickets, _Tickets_, each a row of columns with cards.
  - My work: _To do_, _Reported_ (collapsed under To do), _In progress_,
    _Needs me_, _Waiting_, _Ready to merge_, _Done_ (`doneCount` newest merged,
    stacked under Ready to merge), _Blocked / unknown_.
  - Reviews: _To review_, _To re-review_, _Waiting on author_, _Ignored_,
    _Reviewed_, _Unknown_.
  - Column headers use theme tones: Needs me `blocked`, Ready to merge and
    Reviewed `ansi10`, Waiting and To review `ansi11`, To do and Waiting on
    author `ansi12`, In progress `ansi13`, Blocked `ansi9`, Done `muted`.
    Reported, Unknown and Ignored only appear when they hold cards.
  - Cards: background `canvas` mixed 6.5% toward `foreground`, 8px apart.
    Title, repo (or its alias), ticket-key pills colored by ticket status
    (merged is `#8957e5`), and a workspace icon tinted by its busiest agent.
- **Detail panel**: opens beside the board with the PR or ticket and its
  comments rendered as Markdown.
- **Status line**: last sync age, or _Stale · reason_ after a failure.

## How it behaves

- Agent status on a card's workspace icon: blocked `ansi9`, working
  `ansi13`, done `ansi10`, idle `ansi12`; no agent shows the hubboard logo
  in `muted`.
- Keys (vim-like, `?` lists them): `hjkl` move, `0`/`$` row ends, `gg`/`G`,
  `[`/`]` sections, `o`/Enter open panel, Tab PR ↔ ticket, `x` mark seen,
  `X` ignore, `O`/`gp`/`gt` open in browser, `gs` go to or create the
  workspace, `y`/`Y` copy URLs, `f` click hints (`asdfjklgh`), `a` needs
  attention filter, `/` `n` `N` search, `r` sync, `:` command line (`q`,
  `noh`, `sync`, `syncPause`, `syncResume`, `help`), Esc closes.
- `hubboard.toggle-board` (palette: _Toggle work board_, default
  `cmd-shift-b`) flips the stack.
- Sync runs every 15 minutes, when the window loses focus if the last sync
  is 3 minutes old, and retries after 1 minute on failure (all set by
  `refresh`). Several windows share one sync through
  a lease. A PR re-enters _Needs me_ when a review, comment or request lands
  after you last looked.

## Built from

- One mod, `mods/hubboard/main.js`, used three times with `props.role`:
  `sync` (0px block, holds the config), `nav` (sidebar bottom) and `board`.
- Layout: a stack with id `hubboard` whose children are your workspace
  content and a block with id `hubboard-board`; switching uses
  `layout.select {stack, child}`. The sidebar node must have id `sidebar`.
- `sync` props: `github.orgs` (optional list), `github.cwd` (required), `github.login`,
  `github.excludedLogin`, `github.repoAliases`, `github.recentDays`,
  `refresh.everyMinutes`, `refresh.onLeaveMinutes`, `refresh.retryMinutes`, `tickets.provider`
  (`jira`), `tickets.site`, `tickets.sync`, `shell`, `demo`. `board` prop:
  `searchHighlight` (theme color name, default `ansi11`), `doneCount`
  (default 5).
- `herdr`: `exec`, `shared`/`setShared`, `layout`, `run`, `agents`,
  `nextCommand`, `keys` (the tooltip shows the toggle key), `window` (platform), `theme`, `props`, `checking`, `appHome`.
- Shared state keys `work.snapshot.v1` and `work.config.v1` are read by
  other mods; also `work.lease.v1`, `work.seen.v1`, `work.ignored.v1`,
  `work.seenEvents.v1`, `work.ticketSync.v1`, `work.paused.v1`, `work.refresh.v1`,
  `work.demands.v1`.
- Programs: `gh api graphql`, `twg jira workitem query` (and `transition` with `tickets.sync`), and `open`,
  `xdg-open` or `explorer.exe` by platform. Art: `herdr.svg`.

## Watch out

- Run no IO while `checking()` is true.
- `layout()` is stale inside async tasks; track the shown view in render.
- Review requests and merged PRs count from the last `recentDays` (14); search pages stop at 25
  and Jira at 100 issues per page.
- Never log tokens, queries or payloads; reduce failures to a kind.
- `gh` and `twg` often need the login shell's `PATH`; set `shell`.
- Assumes `gh` is installed and logged in (`gh auth login`) as a member of
  every organization in `github.orgs`, with the default `read:org` scope for team review requests.
  It runs in `github.cwd`, so a per-directory token (direnv, mise) applies.
  With `github.login` or `github.excludedLogin` set, a wrong login stops
  syncing instead of showing someone else's board.
- Tickets assume the `twg` CLI, logged in to `tickets.site`. Leave
  `tickets` out and the board is GitHub only.
- Assumes the layout has the `hubboard` stack and a `sidebar` node, and the
  person binds `hubboard.toggle-board` (the bundled `keys.json` uses
  `cmd-shift-b`).

## Done when

- `herdr-app check mods/hubboard` passes and `node --test
mods/hubboard/*.test.mjs` is green.
- With `"demo": true`, the board fills with made-up PRs and tickets and
  `cmd-shift-b` flips between it and the workspaces.
- With real data, the badge on the Board tab counts PRs in _Needs me_, _Ready to merge_, _To review_ and
  _To re-review_, and `gs` on a card focuses its workspace.
