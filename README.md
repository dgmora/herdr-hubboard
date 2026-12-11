# hubboard

A keyboard-driven work board for [Herdr.app](https://herdr.dev). It shows your
GitHub pull requests grouped by whose turn it is, and optionally tickets from
a ticket system grouped by workflow status, next to your Herdr workspaces.

## What's on it

- **My work**: your PRs and tickets. PRs sit in _Needs me_, _Ready to merge_,
  _In progress_ or _Waiting_, and the newest merged PRs in _Done_.
- **Reviews**: PRs that request your review (or your team's), split into
  _To review_, _To re-review_ and _Waiting on author_. It uses explicit review
  requests, not guesses from commits. A review counts as handled once its
  threads are outdated, resolved or answered.
- **Tickets** (with a ticket system): assigned tickets by status, plus unassigned
  tickets you reported in a collapsed _Reported_ column.
- **Two layouts**: separate sections for your work and your reviews, or one
  merged board where reviews join _Needs me_.
- **Detail panel**: the PR or ticket with its comments rendered as Markdown.
- **Workspaces**: cards link to the Herdr workspace on the matching branch, and
  can create one when there is none.
- **Triage**: mark a review seen until something new happens, or ignore it for
  good. A _Needs attention_ filter hides everything else.
- **Sidebar switch**: how many items need you and when the board last synced.

## How it feels

The board is built for the keyboard and borrows from tools you may know:

- **Vim**: `hjkl` to move, `gg`/`G`, `0`/`$`, `Ctrl-d`/`Ctrl-u`, `/` search
  with `n`/`N`, and a `:` command line.
- **Vimium**: `f` labels everything clickable; type a label to click it. `o`,
  `O` and `y` open or copy links the same way Vimium does.
- **which-key**: after a prefix like `g`, a popup lists the keys that can follow.

You never need the mouse. Press `?` on the board for every key, or see [Keys](#keys).

![hubboard](preview.png)

## Caveats

- Styled mostly for Solarized Dark; untested with other themes.
- Tested with both GitHub and Jira; untested with GitHub alone.
- Tested on a 24-inch monitor; it may not look good on smaller screens.
- Tested only in a single machine.

## Requirements

- Herdr.app.
- [`gh`](https://cli.github.com), logged in (`gh auth login`). With `github.orgs`
  set, the account must belong to each of them. The default token scopes are enough;
  `read:org` is needed to see team review requests. `gh` runs in `github.cwd`,
  so a per-directory token (direnv, mise) is picked up there.
- Optional, for tickets: a supported ticket system's CLI. Today that is Jira
  through the `twg` CLI, logged in to the Jira site set in `tickets.site`.
  With `tickets.sync` on, the board also changes your tickets' status.

## Install

Copy (or symlink) the `mods/hubboard/` folder to `~/.config/herdr-app/mods/hubboard`,
then check it:

```sh
herdr-app check ~/.config/herdr-app/mods/hubboard
```

Merge `keys.json` from this repo into `~/.config/herdr-app/keys.json` to bind
the board to `cmd-shift-b` (see [Keys](#keys)).

### From the recipe

`RECIPE.md` is a brief an agent can build the mod from in an empty folder.
Use it when the files here don't run on your Herdr.app version or you want
the board changed: ask the agent in Herdr.app to add the mod from this
repository (or from herdr.dev/mods). It copies the files when they work and
builds from the recipe when they don't or when you ask for changes.

## Add it to a layout

Herdr mods are placed by layouts. The board needs three blocks of this mod,
each with a `role` prop, in a personal layout (`~/.config/herdr-app/layouts/<name>.json`):

1. **`sync`** fetches data. Place it once, anywhere, as a zero-size block. It
   holds the configuration.
2. **`nav`** is the _Workspaces / Board_ switch with the attention count,
   usually at the bottom of the sidebar.
3. **`board`** is the board itself. It must be the child with id `hubboard-board`
   of a stack with id `hubboard`. The stack's other child is what you normally
   see (your terminals); wrap your existing content in it.

```json
{
  "id": "hubboard",
  "type": "stack",
  "active": "workspace-content",
  "children": [
    { "id": "workspace-content", "type": "row", "children": ["…your panes…"] },
    {
      "id": "hubboard-board",
      "type": "block",
      "content": { "mod": "hubboard", "props": { "role": "board" } }
    }
  ]
}
```

```json
{
  "id": "hubboard-nav",
  "type": "block",
  "size": { "px": 36 },
  "content": { "mod": "hubboard", "props": { "role": "nav" } }
}
```

```json
{
  "id": "hubboard-sync",
  "type": "block",
  "size": { "px": 0 },
  "content": {
    "mod": "hubboard",
    "props": {
      "role": "sync",
      "github": {
        "orgs": ["acme"],
        "cwd": "/Users/me/src/github.com/acme/",
        "excludedLogin": "my-personal-login",
        "repoAliases": { "acme/very-long-repository-name": "VLRN" }
      },
      "tickets": { "provider": "jira", "site": "acme.atlassian.net" },
      "shell": "/bin/zsh"
    }
  }
}
```

The board only switches what the `hubboard` stack shows, so it works with any
theme and with any layout that includes these blocks.

### Demo

Set `"demo": true` on the `sync` block to fill the board with made-up data
instead of calling any CLI, to try the board or take screenshots.

### Board props

`searchHighlight` on the `board` block names the theme color that marks search matches, such as `"ansi13"` or `"accent"`. It defaults to `ansi11`.

`doneCount` sets how many merged PRs _Done_ shows before _Show more_. It defaults to 5.

`newSpaceMod` names a dialog mod that `gs` opens, with props `{ clone: "owner/repo", branch }`, when no
space is open for the PR's repository. Without it, `gs` shows an error instead. Right-click an error, or
press `y`, to copy it.

`layout` on the `board` block picks the starting layout. `"sections"` (the default) shows _My work_ and _PRs I'm reviewing_ separately. `"merged"` shows one board: PRs to review or re-review join _Needs me_, ignored ones sit under _Waiting_, and the rest of the review columns are hidden. The _Merged_ button or `m` switches layouts on the board.

`spaceCommands` on the `board` block adds your own `:` commands that run in a PR's space. They run on the selected PR, or the PR whose
panel is open, in a new terminal started in the PR's linked workspace. Without one, they make it the way
`gs` does, checking out the PR's branch so it tracks the remote, and run in the new space instead:

```json
"spaceCommands": {
  "review": {
    "argv": ["claude", "/my-review {url} \"{args}\""],
    "withArgs": "do max {args} rounds of review.",
    "place": "right",
    "focus": false,
    "help": "Review this PR"
  }
}
```

- `argv` is the program and its arguments, filled in with `{url}`, `{repo}`, `{number}`, `{branch}`, `{title}` and `{args}`. It runs directly, not through a shell, so PR text can't inject commands.
- `{args}` is what follows the command name (`:review 3`). If `withArgs` is set, `{args}` becomes `withArgs` filled in with those words, or stays empty when none are given.
- `place` is `"right"` (the default), `"down"` or `"tab"`.
- `focus: false` keeps the board shown and the keyboard where it was.

A built-in command with the same name takes precedence.

### Configuration (`sync` props)

| Prop                       | Required    | Meaning                                                                                                                                                                                                                                                                                        |
| -------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `github.orgs`              | no          | Organizations to limit the board to, such as `["acme"]`. You must be a member of each. Without it the board shows your PRs and reviews from all of GitHub.                                                                                                                                     |
| `github.cwd`               | yes         | Directory the GitHub CLI runs in. Useful when a per-directory environment (direnv, mise) selects the work token.                                                                                                                                                                               |
| `github.excludedLogin`     | no          | A login the board must never use, such as your personal account. Syncing stops if `gh` is logged in as it.                                                                                                                                                                                     |
| `github.login`             | no          | The only login the board may use.                                                                                                                                                                                                                                                              |
| `github.repoAliases`       | no          | Short names shown on cards instead of `owner/repo`.                                                                                                                                                                                                                                            |
| `github.recentDays`        | no          | How many days back review requests and merged PRs count. Default 14.                                                                                                                                                                                                                           |
| `github.closeMergedSpaces` | no          | `true` to close a workspace's space once your PR on its branch merges. Spaces that are shown, or where an agent is working or waiting, stay open until a later sync. Each merged PR closes its spaces once, so a space you reopen stays. The worktree and branch stay on disk. Off by default. |
| `tickets.provider`         | no          | Ticket system: `jira`. Leave `tickets` out for a GitHub-only board.                                                                                                                                                                                                                            |
| `tickets.site`             | with `jira` | Jira site, such as `acme.atlassian.net`.                                                                                                                                                                                                                                                       |
| `tickets.sync`             | no          | `true`, or an object, to move your tickets as your PRs change. See [Keeping tickets in sync](#keeping-tickets-in-sync). Off by default.                                                                                                                                                        |
| `shell`                    | no          | Login shell to run the CLIs through, so they get your `PATH` and environment. `fish` and POSIX shells work. Without it the commands run directly.                                                                                                                                              |
| `refresh.everyMinutes`     | no          | Minutes between syncs. Default 15.                                                                                                                                                                                                                                                             |
| `refresh.onLeaveMinutes`   | no          | Minutes since the last sync after which leaving the window syncs. Default 3.                                                                                                                                                                                                                   |
| `refresh.retryMinutes`     | no          | Minutes to wait after a failed sync. Default 1.                                                                                                                                                                                                                                                |
| `workspaces.everyMinutes`  | no          | Minutes before asking git again which GitHub repository a workspace folder belongs to. Default 2.                                                                                                                                                                                              |

### Linking workspaces

A card links to a workspace when the workspace is on the PR's branch in the PR's repository. The board
reads each workspace's branch from Herdr and its repository from `git remote get-url origin`, so any
branch name works. A ticket links through the first key-shaped word in the branch name (`SHOP-142`),
wherever it appears: `SHOP-142-fix`, `feature/shop-142` and `chore/SHOP-142/title` all work.

Another mod can take over this step, for example to use its own branch rules. Publish an array to the
Herdr shared state key `work.demands.v1`, one entry per workspace:

```js
setShared("work.demands.v1", [
  {
    key: '["acme/api","shop-142-fix"]', // unique per repository and branch
    space: "space-id", // the Herdr space to jump to
    repository: "acme/api", // GitHub owner/repo
    branch: "shop-142-fix",
    cwd: "/src/api", // folder the `gh` fallback lookup runs in
    on: null, // machine name, null for this computer
    ticket: "SHOP-142", // optional; read from the branch when left out
  },
]);
```

While that key is set, the board uses it and stops reading workspaces itself.

### Ticket systems

Ticket systems are adapters in `mods/hubboard/tickets.js`. An adapter reports its
`name`, fetches your open tickets (`assigned`), looks tickets up by key
(`lookup`), colours a status (`badge`) and builds links (`url`, `commentUrl`).
For ticket sync it also lists a ticket's available moves (`transitions`) and
makes one (`transition`). Jira is the only one so far; GitHub Issues would be
another entry there.

### Keeping tickets in sync

With `"sync": true` in `tickets`, the board moves your tickets as your PRs
change. Each ticket gets one target from all your PRs that name it (in the
branch or title):

- **Draft**: any of them is an open draft. The ticket goes to _In progress_.
- **Ready**: they are open, none is a draft and one isn't approved yet. The
  ticket goes to review.
- **Approved**: every open one is approved, in the merge queue, or in a
  repository that requires no review. The ticket goes to _Ready to deploy_, if
  your workflow has it.
- **Merged**: none is open and at least one is merged. The ticket goes to done.

PRs closed without merging don't count. A PR that names two tickets counts for
both.

On every sync each ticket is moved to match its PRs, backwards too: a PR turned
back into a draft moves its ticket back to _In progress_. A ticket updated in
Jira after its PRs last changed is left alone, so a move by hand sticks until a
PR changes again. Any edit counts, a comment too. Only tickets assigned to
you that aren't done move; unassigned tickets you reported and your epics'
children assigned to others don't.

The board picks the move by name from the moves Jira allows from the ticket's
current status. It ignores case and matches whole words in the name, so `done` matches Done ✔️ but not Abandoned. By default:

| Target     | Matches    | Examples                    |
| ---------- | ---------- | --------------------------- |
| `draft`    | `progress` | In Progress, In Progress 🛠️ |
| `ready`    | `review`   | In Review, Code Review 🔍   |
| `approved` | `deploy`   | Ready to Deploy 🚀          |
| `merged`   | `done`     | Done ✔️                     |

The patterns are tried in order, and the first that matches exactly one move
wins. A ticket already in a matching status, or with no single matching move,
stays put. A move that fails or finds no match is tried again on the next sync. A move
whose Jira screen needs fields, such as a resolution, logs `needs-fields` and
fails on every sync until you move the ticket by hand or turn that move off.
Skips and failures go to the log. With sync on, GitHub and tickets refresh together,
and moves happen only in a round where both fetches succeeded.

Pass an object instead of `true` to change the patterns, globally or per
project key. Each value is a pattern or a list of them; an empty list turns
that move off:

```json
"tickets": {
  "provider": "jira",
  "site": "acme.atlassian.net",
  "sync": {
    "merged": "Done",
    "projects": {
      "OPS": { "ready": "Peer review" },
      "BUG": { "ready": [] }
    }
  }
}
```

Limits:

- If a ticket's only PR merges before you open its next one, the ticket goes to
  done.
- Any key in a PR title counts, so "Revert SHOP-9" moves SHOP-9 too.
- Moves need the board to be running. Turning sync on moves every assigned
  ticket that disagrees with its PRs right away.

## Keys

Toggle the board from the command palette (_Toggle work board_) or bind
`hubboard.toggle-board` in `~/.config/herdr-app/keys.json`:

```json
{ "global": { "cmd-shift-b": "hubboard.toggle-board" } }
```

On the board, press `?` for the full list:

| Keys              | Action                                                              |
| ----------------- | ------------------------------------------------------------------- |
| `h` `j` `k` `l`   | Move between cards; in the panel, between comments                  |
| `0` `$`           | First / last card in the row                                        |
| `gg` `G`          | Top / bottom of the column                                          |
| `[` `]`           | Previous / next section                                             |
| `Ctrl-d` `Ctrl-u` | Scroll the open item                                                |
| `o`, `Enter`      | Open the card in the panel                                          |
| `Tab`             | Switch the panel between the PR and its ticket                      |
| `x`               | Mark a review seen until something new happens                      |
| `X`               | Ignore a review for good, or stop ignoring it                       |
| `O`, `gp`, `gt`   | Open in the browser: the card, the PR, the ticket                   |
| `gs`              | Go to the card's workspace, or create one                           |
| `y`, `Y`          | Copy the card's URL, the ticket's URL                               |
| `f`               | Label everything clickable, as in Vimium; type a label to click it  |
| `a`               | Toggle the _Needs attention_ filter                                 |
| `m`               | Switch between the sectioned and merged layout                      |
| `/`, `n`, `N`     | Search, next / previous match                                       |
| `r`               | Sync now                                                            |
| `:`               | Command line: `q`, `noh`, `sync`, `syncPause`, `syncResume`, `help` |
| `Esc`             | Close hints, search or the panel                                    |

## Design

**Syncing.** The board syncs every 15 minutes, when you leave the Herdr window
and the last sync is a few minutes old, and when you press `r` (see `refresh`).
Between syncs it draws from a snapshot it keeps in memory, so moving around
and opening cards make no network calls. Each sync batches its GitHub requests
into a few GraphQL calls through `gh`. When several Herdr windows are open,
one of them holds a lease and syncs for all of them.

**Logs.** Request timings, sanitized failures and sync summaries go to
`~/.config/herdr-app/logs/mods.log`, with one rotated backup. Counts are CLI
invocations, not HTTP requests. Tokens, queries and payloads are never logged.

**Shared data.** Other mods can read the synced data from Herdr shared state
under `work.snapshot.v1` and `work.config.v1`.

## Development

```sh
node --test mods/hubboard/*.test.mjs
```

`model.js` holds pure logic and is unit tested. `board.js`, `sync.js` and
`main.js` hold rendering and IO.

## License

MIT
