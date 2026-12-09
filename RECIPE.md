# hubboard

A work board for Herdr.app: GitHub PRs grouped by whose turn it is, and
optionally tickets by status, switchable with your workspaces.

**It reaches the network and runs programs**: `gh` (GitHub GraphQL API) and,
when the Jira ticket system is configured, `twg`. It writes a log to
`~/.config/herdr-app/logs/mods.log`.

Install: copy `hubboard/` into `~/.config/herdr-app/mods/`, add the `sync`,
`nav` and `board` blocks to a personal layout as the README shows, and bind
`hubboard.toggle-board` to a key.
