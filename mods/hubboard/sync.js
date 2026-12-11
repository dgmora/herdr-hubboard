import {
  exec,
  shared,
  setShared,
  window,
  layout,
  run,
  checking,
  appHome,
  spaces,
  panes,
} from "herdr";
import { createLogger, failureKind } from "./logging.js";
import {
  classifyAuthor,
  classifyReviewer,
  unseenEvents,
  eventSummary,
  matchingPR,
  prKeys,
  badgeFor,
  refreshDue,
  workspaceRefreshDue,
  githubRepository,
  orgsOf,
  inOrgs,
  ticketTargets,
  syncTicketMoves,
} from "./model.js";
import {
  discoverGitHub,
  viaShell,
  withRetries,
  lookupWorktrees,
  legacyWorktreePR,
} from "./providers.js";
import { ticketSystem } from "./tickets.js";
import { demoSnapshot } from "./demo.js";
import {
  localWorkspaces,
  placeKey,
  withTickets,
  workspacePlace,
} from "./workspaces.js";

const STACK = "hubboard";
const BOARD = "hubboard-board";
export const SNAPSHOT = "work.snapshot.v1";
export const DEMANDS = "work.demands.v1";
export const WORKSPACES = "work.workspaces.v1";
export const REFRESH = "work.refresh.v1";
export const LEASE = "work.lease.v1";
// Pauses automatic syncs; "Sync now" still runs one.
export const PAUSED = "work.paused.v1";
export const CONFIG = "work.config.v1";
export const SEEN = "work.seen.v1";
export const IGNORED = "work.ignored.v1";
export const SEEN_EVENTS = "work.seenEvents.v1";
export const TICKET_SYNC = "work.ticketSync.v1";
const MINUTE = 60000;
let failedAt = 0;
// Renewed every tick while a run is alive, so a run killed by a reload frees it quickly.
const LEASE_MS = 90000;
let activeRun = null;

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const match = findNode(child, id);
    if (match) return match;
  }
  return null;
}
export function workspaceDemands() {
  return withTickets(shared(DEMANDS) ?? shared(WORKSPACES) ?? []);
}
export function scopeFor(config) {
  return JSON.stringify([
    orgsOf(config?.github),
    config?.github?.cwd,
    config?.github?.login ?? null,
    config?.github?.excludedLogin ?? null,
    config?.github?.recentDays ?? null,
    config?.tickets?.provider ?? null,
    config?.tickets?.site ?? null,
  ]);
}
export function visibleSnapshot() {
  const s = shared(SNAPSHOT);
  return s?.scope === scopeFor(shared(CONFIG)) ? s : null;
}
export function boardShown() {
  return findNode(layout(), STACK)?.active === BOARD;
}
export function showBoard(show) {
  const other = findNode(layout(), STACK)?.children?.find(
    (c) => c.id !== BOARD,
  )?.id;
  run("layout.select", { stack: STACK, child: show ? BOARD : other });
}
export function boardCards(snapshot) {
  const login = snapshot?.github?.login,
    teams = snapshot?.github?.teams ?? [];
  const days = shared(CONFIG)?.github?.recentDays;
  const prs = snapshot?.github?.prs ?? [];
  const seen = shared(SEEN) ?? {},
    dismissed = shared(SEEN_EVENTS) ?? {},
    ignored = shared(IGNORED) ?? {};
  const mine = [],
    reviews = [];
  if (login)
    for (const p of prs) {
      const author = p.author?.login?.toLowerCase() === login.toLowerCase();
      if (p.state !== "OPEN") {
        if (author && p.state === "MERGED")
          mine.push({ ...p, ...classifyAuthor(p), events: [] });
        continue;
      }
      const events = unseenEvents(
        p,
        login,
        teams,
        seen[p.id],
        dismissed[p.id],
        days,
      );
      if (author) {
        const c = classifyAuthor(p);
        mine.push({
          ...p,
          ...c,
          events,
          ...(events.length && {
            column: "Needs me",
            reasons: [...eventSummary(events), ...c.reasons],
          }),
        });
      } else {
        let c = classifyReviewer(p, login, teams, days);
        const involved =
          p.viewerLatestReview?.submittedAt ||
          p.activity?.global.some((e) => e.who === login.toLowerCase());
        if (events.length && !p.isDraft)
          c = {
            column: involved ? "To re-review" : "To review",
            reasons: eventSummary(events),
          };
        else if (
          p.activity &&
          ["To review", "To re-review"].includes(c?.column)
        )
          c = {
            column: "Waiting on author",
            reasons: ["Nothing new since you replied or marked it seen"],
          };
        if (ignored[p.id]) c = { column: "Ignored", reasons: [] };
        if (c) reviews.push({ ...p, ...c, events });
      }
    }
  const oldest = (at) => (a, b) =>
    String(at(a) ?? "").localeCompare(String(at(b) ?? ""));
  return {
    mine: mine.sort(oldest((p) => p.createdAt)),
    reviews: reviews.sort(oldest((p) => p.createdAt)),
    tickets: (snapshot?.tickets?.assigned ?? [])
      .map((k) => snapshot.tickets.issues[k])
      .filter(Boolean)
      .sort(oldest((i) => i.created)),
  };
}
export const ATTENTION = {
  mine: ["Needs me", "Ready to merge"],
  reviews: ["To review", "To re-review"],
};
export function attentionCount(snapshot) {
  const c = boardCards(snapshot);
  return (
    c.mine.filter((p) => ATTENTION.mine.includes(p.column)).length +
    c.reviews.filter((p) => ATTENTION.reviews.includes(p.column)).length
  );
}
function empty(scope) {
  return {
    scope,
    github: { prs: [], login: null },
    tickets: { assigned: [], issues: {} },
    workspacePrs: {},
    workspaceTickets: {},
    refreshHandled: 0,
  };
}
function safeError(e) {
  return String(e?.message ?? "Synchronization failed").slice(0, 200);
}
function workContext(d, config) {
  return !d.on && Boolean(d.repository) && inOrgs(d.repository, orgsOf(config));
}

export class WorkSync {
  init(config, cx) {
    this.config = config;
    const r = config.refresh ?? {};
    this.every = (r.everyMinutes ?? 15) * MINUTE;
    this.onLeave = (r.onLeaveMinutes ?? 3) * MINUTE;
    this.retry = (r.retryMinutes ?? 1) * MINUTE;
    this.scope = scopeFor(config);
    this.workspaceEvery = (config.workspaces?.everyMinutes ?? 2) * MINUTE;
    this.repositories = new Map();
    this.owner = String(Date.now()) + "-" + String(Math.random());
    this.lastActive = window()?.active;
    if (checking()) return;
    this.log = createLogger(exec, appHome());
    this.log.record("sync initialized");
    cx.spawn(async () => {
      await this.log.flush();
    });
    if (scopeFor(shared(CONFIG)) !== this.scope)
      setShared(CONFIG, {
        github: config.github,
        tickets: config.tickets,
        ticketUrl: ticketSystem(config)?.url("{key}") ?? null,
      });
    if (config.demo) return setShared(SNAPSHOT, demoSnapshot(this.scope));
    if (shared(SNAPSHOT)?.scope !== this.scope)
      setShared(SNAPSHOT, empty(this.scope));
    cx.timer.every(3000, (cx) => this.tick(cx));
    this.tick(cx);
  }
  close() {
    if (shared(LEASE)?.owner === this.owner) setShared(LEASE, null);
    if (activeRun === this.owner) activeRun = null;
  }
  // A first run, or one after the config changed, only records each ticket's target.
  async syncTickets(snapshot, tickets, exec, owner) {
    const holdsLease = () => shared(LEASE)?.owner === owner;
    const targets = ticketTargets(snapshot.github.prs, snapshot.github.login);
    const stored = shared(TICKET_SYNC);
    const scope = JSON.stringify([this.scope, this.config.tickets.sync]);
    const save = (t) =>
      holdsLease() && setShared(TICKET_SYNC, { scope, targets: t });
    if (stored?.scope !== scope) return save(targets);
    const { next, moved } = await syncTicketMoves({
      targets,
      previous: stored.targets,
      assigned: snapshot.tickets.assigned.filter(
        (k) => snapshot.tickets.issues[k]?.assignedToMe,
      ),
      issues: snapshot.tickets.issues,
      sync: this.config.tickets.sync,
      system: tickets,
      exec,
      holdsLease,
      record: (line, e) =>
        this.log.record(e ? line + "=" + failureKind(e) : line),
    });
    save(next);
    for (const { key, to } of moved) {
      const issue = snapshot.tickets.issues[key];
      snapshot.tickets.issues[key] = {
        ...issue,
        status: {
          name: to.name,
          statusCategory: to.category
            ? { key: to.category }
            : issue.status?.statusCategory,
        },
      };
      if (to.category === "done")
        snapshot.tickets.assigned = snapshot.tickets.assigned.filter(
          (k) => k !== key,
        );
    }
  }
  scanWorkspaces(cx) {
    if (shared(DEMANDS) || this.scanning) return;
    const now = Date.now();
    const ps = panes();
    const due = new Map();
    for (const s of spaces()) {
      const { on, cwd } = workspacePlace(s, ps);
      const known = this.repositories.get(placeKey(on, cwd));
      if (cwd && !(now - known?.at < this.workspaceEvery))
        due.set(placeKey(on, cwd), { on, cwd });
    }
    const publish = () => {
      const list = localWorkspaces(spaces(), panes(), this.repositories);
      if (JSON.stringify(shared(WORKSPACES)) !== JSON.stringify(list))
        setShared(WORKSPACES, list);
    };
    if (!due.size) return publish();
    this.scanning = true;
    cx.spawn(async () => {
      try {
        await Promise.all(
          [...due].map(async ([key, { on, cwd }]) => {
            const r = await exec("git", ["remote", "get-url", "origin"], {
              cwd,
              on,
              timeout: 10000,
            }).catch(() => null);
            this.repositories.set(key, {
              at: now,
              repository: r?.code === 0 ? githubRepository(r.stdout) : null,
            });
          }),
        );
        publish();
      } finally {
        this.scanning = false;
      }
    });
  }
  tick(cx) {
    const w = window();
    if (!w || !this.config.github?.cwd) return;
    this.scanWorkspaces(cx);
    const now = Date.now();
    const scope = this.scope;
    const raw = shared(SNAPSHOT);
    const current = raw?.scope === scope ? raw : empty(scope);
    const demands = [
      ...new Map(workspaceDemands().map((d) => [d.key, d])).values(),
    ];
    const manual = (shared(REFRESH) ?? 0) > current.refreshHandled;
    if (shared(PAUSED) && !manual) return;
    // Leaving the window is a good moment to refresh: the data is fresh on return.
    const onBlur = !w.active && this.lastActive;
    this.lastActive = w.active;
    const wait = onBlur ? this.onLeave : this.every;
    const ghDue = refreshDue(current.github, now, wait, manual);
    const tickets = ticketSystem(this.config);
    const ticketsDue =
      !!tickets && refreshDue(current.tickets, now, wait, manual);
    const linksDue = workspaceRefreshDue(current, demands, now, this.every);
    const lease = shared(LEASE);
    if (activeRun === this.owner && lease?.owner === this.owner) {
      setShared(LEASE, { owner: this.owner, expires: now + LEASE_MS });
      return;
    }
    if (!ghDue && !ticketsDue && !linksDue) return;
    if (!manual && now - failedAt < this.retry) return;
    if (activeRun || (lease?.expires > now && lease.owner !== this.owner))
      return;
    activeRun = this.owner;
    setShared(LEASE, { owner: this.owner, expires: now + LEASE_MS });
    const owner = this.owner;
    const refreshAt = shared(REFRESH) ?? 0;
    cx.spawn(async (cx) => {
      let snapshot = {
        ...current,
        refreshHandled: Math.max(current.refreshHandled ?? 0, refreshAt),
        github: { ...current.github },
        tickets: { ...current.tickets, issues: { ...current.tickets.issues } },
        workspacePrs: { ...current.workspacePrs },
        workspaceTickets: { ...current.workspaceTickets },
        metrics: { githubCalls: 0, ticketCalls: 0, checked: now },
      };
      const retryingExec = withRetries(exec);
      const githubExec = this.log.instrument((...args) => {
        snapshot.metrics.githubCalls++;
        return retryingExec(...viaShell(this.config.shell, ...args));
      });
      const ticketsExec = this.log.instrument((...args) => {
        snapshot.metrics.ticketCalls++;
        return retryingExec(...viaShell(this.config.shell, ...args));
      });
      // Writes are not retried: a timed-out move may have landed, and the next sync retries it anyway.
      const ticketsWriteExec = this.log.instrument((...args) => {
        snapshot.metrics.ticketCalls++;
        return exec(...viaShell(this.config.shell, ...args));
      });
      try {
        // Start both providers together; publish only a completed source snapshot.
        const ghTask = async () => {
          if (!ghDue) return;
          const previous =
            snapshot.github.login ?? snapshot.github.expectedLogin;
          snapshot.github.lastAttempt = now;
          try {
            const data = await discoverGitHub(
              githubExec,
              this.config.github,
              previous,
              snapshot.github.prs,
            );
            snapshot.github = {
              ...data,
              lastAttempt: now,
              lastSuccess: Date.now(),
              error: null,
            };
          } catch (e) {
            const error = safeError(e);
            this.log.record("github.sync error=" + failureKind(e));
            snapshot.github = { ...snapshot.github, error };
            if (error === "Unexpected GitHub work identity") {
              snapshot.github = {
                prs: [],
                login: null,
                expectedLogin: previous,
                lastAttempt: now,
                error,
                identityMismatch: true,
              };
              for (const d of demands)
                if (workContext(d, this.config.github))
                  delete snapshot.workspacePrs[d.key];
            }
          }
        };
        const ticketsTask = async () => {
          if (!ticketsDue) return;
          snapshot.tickets.lastAttempt = now;
          try {
            const issues = await tickets.assigned(ticketsExec);
            const assigned = new Set(issues.map((i) => i.key));
            // PRs name tickets assigned to others too; the detail panel shows those as well.
            const named = [
              ...new Set(snapshot.github.prs.flatMap((p) => prKeys(p))),
            ].filter((k) => !assigned.has(k));
            const linked = named.length
              ? await tickets.lookup(ticketsExec, named, true).catch((e) => {
                  this.log.record("tickets.linked error=" + failureKind(e));
                  return [];
                })
              : [];
            snapshot.tickets = {
              assigned: [...assigned],
              issues: Object.fromEntries(
                [...issues, ...linked].map((i) => [i.key, i]),
              ),
              lastAttempt: now,
              lastSuccess: Date.now(),
              error: null,
            };
          } catch (e) {
            this.log.record("tickets.sync error=" + failureKind(e));
            snapshot.tickets.error = safeError(e);
          }
        };
        await Promise.all([ghTask(), ticketsTask()]);
        if (tickets && !this.config.tickets.sync && shared(TICKET_SYNC))
          setShared(TICKET_SYNC, null);
        if (
          tickets &&
          this.config.tickets.sync &&
          (ghDue || ticketsDue) &&
          snapshot.github.lastSuccess &&
          snapshot.tickets.lastSuccess &&
          snapshot.github.login &&
          !snapshot.github.error &&
          !snapshot.tickets.error
        )
          await this.syncTickets(
            snapshot,
            tickets,
            { read: ticketsExec, write: ticketsWriteExec },
            owner,
          );
        const keep = new Set(demands.map((d) => d.key));
        for (const key of Object.keys(snapshot.workspacePrs))
          if (!keep.has(key)) delete snapshot.workspacePrs[key];
        const ticketKeys = new Set(
          tickets ? demands.map((d) => d.ticket).filter(Boolean) : [],
        );
        for (const key of Object.keys(snapshot.workspaceTickets))
          if (!ticketKeys.has(key)) delete snapshot.workspaceTickets[key];

        const missingTickets = [...ticketKeys].filter(
          (k) =>
            !snapshot.tickets.issues[k] &&
            (manual ||
              ticketsDue ||
              refreshDue(snapshot.workspaceTickets[k], now, this.every)),
        );
        const links = async () => {
          const dueWork = [],
            fallback = [];
          for (const d of demands) {
            const isWork = workContext(d, this.config.github);
            const match =
              isWork && snapshot.github.login
                ? matchingPR(
                    snapshot.github.prs.filter((p) => p.state === "OPEN"),
                    d.repository,
                    d.branch,
                  )
                : null;
            if (match) {
              snapshot.workspacePrs[d.key] = {
                url: match.url,
                ...badgeFor(
                  match,
                  snapshot.github.login,
                  snapshot.github.teams,
                  unseenEvents(
                    match,
                    snapshot.github.login,
                    snapshot.github.teams,
                    shared(SEEN)?.[match.id],
                    shared(SEEN_EVENTS)?.[match.id],
                    this.config.github.recentDays,
                  ),
                  this.config.github.recentDays,
                ),
                checked: now,
                stale: !!snapshot.github.error,
              };
              continue;
            }
            const old = snapshot.workspacePrs[d.key];
            if (!refreshDue(old, now, this.every, manual)) continue;
            if (isWork) {
              if (snapshot.github.login && !snapshot.github.error)
                dueWork.push(d);
              else
                snapshot.workspacePrs[d.key] = {
                  ...old,
                  checked: now,
                  error: "Work identity unavailable",
                };
            } else fallback.push(d);
          }
          if (dueWork.length) {
            try {
              const found = await lookupWorktrees(
                githubExec,
                this.config.github,
                snapshot.github.login,
                dueWork,
                snapshot.github.teams,
              );
              for (const d of dueWork) {
                const result = found[d.key];
                snapshot.workspacePrs[d.key] = result
                  ? { ...result, checked: now }
                  : {
                      ...snapshot.workspacePrs[d.key],
                      checked: now,
                      error: "Worktree PR lookup incomplete",
                    };
              }
            } catch (e) {
              this.log.record("github.worktrees error=" + failureKind(e));
              for (const d of dueWork)
                snapshot.workspacePrs[d.key] = {
                  ...snapshot.workspacePrs[d.key],
                  checked: now,
                  error: safeError(e),
                };
            }
          }
          // Keep the existing per-worktree auth for personal or remote checkouts.
          // Dedupe the demands by their stable local repo/branch key.
          let i = 0;
          const worker = async () => {
            while (i < fallback.length) {
              const d = fallback[i++];
              try {
                snapshot.workspacePrs[d.key] = {
                  ...(await legacyWorktreePR(githubExec, d)),
                  checked: now,
                };
              } catch (e) {
                snapshot.workspacePrs[d.key] = {
                  ...snapshot.workspacePrs[d.key],
                  checked: now,
                  error: safeError(e),
                };
              }
            }
          };
          await Promise.all([worker(), worker()]);
        };
        const ticketLinks = async () => {
          if (!missingTickets.length) return;
          try {
            const items = await tickets.lookup(ticketsExec, missingTickets);
            for (const key of missingTickets)
              snapshot.workspaceTickets[key] = {
                ...snapshot.workspaceTickets[key],
                checked: now,
                error: "Ticket not returned",
              };
            for (const issue of items)
              snapshot.workspaceTickets[issue.key] = {
                ...tickets.badge(issue),
                checked: now,
              };
          } catch (e) {
            this.log.record("tickets.bulk error=" + failureKind(e));
            for (const key of missingTickets)
              snapshot.workspaceTickets[key] = {
                ...snapshot.workspaceTickets[key],
                checked: now,
                error: safeError(e),
              };
          }
        };
        await Promise.all([links(), ticketLinks()]);
        snapshot.metrics.duration = Date.now() - now;
        if (shared(LEASE)?.owner === owner) setShared(SNAPSHOT, snapshot);
        this.log.record(
          "sync duration_ms=" +
            (Date.now() - now) +
            " github_calls=" +
            snapshot.metrics.githubCalls +
            " ticket_calls=" +
            snapshot.metrics.ticketCalls +
            " prs=" +
            snapshot.github.prs.length +
            " tickets=" +
            snapshot.tickets.assigned.length +
            " github_status=" +
            (snapshot.github.error ? "stale" : "ok") +
            " tickets_status=" +
            (snapshot.tickets.error ? "stale" : "ok") +
            " graphql_cost=" +
            (snapshot.github.cost ?? 0),
        );
      } catch (e) {
        failedAt = Date.now();
        this.log.record("sync error=" + failureKind(e));
        throw e;
      } finally {
        if (shared(LEASE)?.owner === owner) setShared(LEASE, null);
        if (activeRun === owner) activeRun = null;
        await this.log.flush();
        cx.notify();
      }
    });
  }
}
