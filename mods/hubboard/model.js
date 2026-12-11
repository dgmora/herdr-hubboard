export function classifyAuthor(p) {
  const result = (column, ...reasons) => ({ column, reasons });
  if (p.state === "MERGED") return result("Done");
  if (p.state !== "OPEN") return result("Completed", p.state);
  const conflicted =
    p.mergeable === "CONFLICTING" || p.mergeStateStatus === "DIRTY";
  if (p.mergeQueueEntry) return result("Ready to merge", "Merging");
  if (p.isDraft)
    return conflicted
      ? result("Needs me", "Merge conflicts")
      : result("In progress");
  const requests = p.reviewRequests?.nodes ?? [];
  const opinions = p.latestOpinionatedReviews?.nodes ?? [];
  const asked = new Set(
    requests
      .map((r) => r.requestedReviewer?.login?.toLowerCase())
      .filter(Boolean),
  );
  const changes = opinions.filter((r) => r.state === "CHANGES_REQUESTED");
  const owed = changes.filter(
    (r) => !asked.has(r.author?.login?.toLowerCase()),
  );
  const checks = p.checks ?? [];
  const failed = new Set([
    "FAILURE",
    "ERROR",
    "TIMED_OUT",
    "STARTUP_FAILURE",
    "CANCELLED",
    "ACTION_REQUIRED",
    "STALE",
  ]);
  const bad = checks.filter(
    (c) => c.isRequired && failed.has(c.conclusion ?? c.state),
  );
  const pending = checks.some(
    (c) =>
      c.isRequired &&
      (c.status
        ? c.status !== "COMPLETED"
        : ["PENDING", "EXPECTED"].includes(c.state)),
  );
  const optional = checks.filter(
    (c) => c.isRequired === false && failed.has(c.conclusion ?? c.state),
  );
  const blockers = [];
  if (owed.length)
    blockers.push(
      "Changes requested: " +
        owed.map((r) => r.author?.login ?? "unknown reviewer").join(", "),
    );
  if (bad.length)
    blockers.push(
      "Required CI failed: " + bad.map((c) => c.name ?? c.context).join(", "),
    );
  if (conflicted) blockers.push("Merge conflicts");
  if (p.mergeStateStatus === "BEHIND" && !p.isMergeQueueEnabled)
    blockers.push("Update branch required");
  const waiting = [];
  if (requests.length)
    waiting.push(
      changes.some((r) => asked.has(r.author?.login?.toLowerCase()))
        ? "Re-review requested"
        : "Review requested",
    );
  if (p.reviewDecision === "REVIEW_REQUIRED" && !requests.length)
    waiting.push("Approval required");
  if (
    pending ||
    (p.statusCheckRollup?.state === "PENDING" && !p.checks?.length)
  )
    waiting.push("CI running");
  const warnings = optional.length ? ["Optional checks failed"] : [];
  if (blockers.length)
    return result("Needs me", ...blockers, ...waiting, ...warnings);
  if (
    p.reviewRequests?.pageInfo?.hasNextPage ||
    p.latestOpinionatedReviews?.pageInfo?.hasNextPage ||
    p.checksIncomplete
  )
    return result(
      "Blocked / unknown",
      "Incomplete review or check data",
      ...waiting,
      ...warnings,
    );
  if (p.reviewDecision === "CHANGES_REQUESTED" && !changes.length)
    return result(
      "Blocked / unknown",
      "Change request could not be attributed",
      ...warnings,
    );
  if (p.autoMergeRequest)
    return result("Waiting", "Auto-merge enabled", ...waiting, ...warnings);
  if (waiting.length) return result("Waiting", ...waiting, ...warnings);
  const optionalOnly =
    p.mergeStateStatus === "UNSTABLE" &&
    checks.length > 0 &&
    checks.every(
      (c) =>
        c.isRequired === false ||
        ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.conclusion ?? c.state),
    );
  if (
    p.mergeable === "MERGEABLE" &&
    (p.mergeStateStatus === "CLEAN" || optionalOnly)
  )
    return result("Ready to merge", ...warnings);
  return result(
    "Blocked / unknown",
    p.mergeStateStatus === "UNSTABLE"
      ? "Non-passing checks; inspect requirements"
      : p.mergeStateStatus === "BLOCKED"
        ? "Merge requirements not satisfied"
        : "Mergeability not established",
    ...warnings,
  );
}

export const orgsOf = (github) =>
  github?.orgs ?? (github?.org ? [github.org] : []);
export const inOrgs = (repository, orgs) =>
  !orgs.length ||
  orgs.some((o) => repository?.toLowerCase().startsWith(o.toLowerCase() + "/"));

// Team requests count only while recent and unapproved: a team can have dozens of stale requests open,
// and one teammate approving is enough.
export function requestedFromMe(
  p,
  login,
  teams = [],
  now = Date.now(),
  days = 14,
) {
  const mine = new Set(teams.map((t) => t.toLowerCase()));
  const recent =
    p.reviewDecision !== "APPROVED" &&
    now - Date.parse(p.activity?.requestedAt ?? p.updatedAt ?? 0) <
      days * 86400000;
  return (p.reviewRequests?.nodes ?? []).some(
    ({ requestedReviewer: r }) =>
      r?.login?.toLowerCase() === login.toLowerCase() ||
      (r?.slug && mine.has(r.slug.toLowerCase()) && recent),
  );
}

export function classifyReviewer(p, login, teams = [], days = 14) {
  if (
    p.state !== "OPEN" ||
    p.author?.login?.toLowerCase() === login.toLowerCase()
  )
    return null;
  const requested = requestedFromMe(p, login, teams, Date.now(), days);
  const latest = p.viewerLatestReview;
  const submitted = latest?.submittedAt && latest.state !== "PENDING";
  const opinion = (p.latestOpinionatedReviews?.nodes ?? []).find(
    (r) => r.author?.login?.toLowerCase() === login.toLowerCase(),
  );
  if (!requested && !submitted && !opinion) return null;
  const result = (column, reason) => ({ column, reasons: [reason] });
  if (p.isDraft) return result("Waiting on author", "Draft");
  if (requested)
    return result(
      submitted || opinion ? "To re-review" : "To review",
      submitted || opinion ? "Re-review requested" : "Review requested",
    );
  if (p.reviewRequests?.pageInfo?.hasNextPage)
    return result("Unknown", "Review requests incomplete");
  if (
    opinion?.state === "CHANGES_REQUESTED" ||
    latest?.state === "CHANGES_REQUESTED"
  )
    return result("Waiting on author", "Waiting for author");
  return result("Reviewed", "No active review request");
}

// What in a PR is waiting for me. Each event carries the time it happened, so marking a PR
// seen at a time hides everything up to it and anything newer brings the card back.
export function prEvents(p, login, teams = [], days = 14) {
  const a = p.activity;
  if (!a || p.state !== "OPEN") return [];
  const me = login.toLowerCase(),
    author = p.author?.login?.toLowerCase() === me;
  const lastMine =
    a.global
      .filter((e) => e.who === me)
      .map((e) => e.at)
      .sort()
      .at(-1) ?? "";
  const approvedAt =
    p.viewerLatestReview?.state === "APPROVED"
      ? p.viewerLatestReview.submittedAt
      : "";
  const events = [];
  if (
    !author &&
    !p.isDraft &&
    requestedFromMe(p, login, teams, Date.now(), days) &&
    lastMine <= (a.requestedAt ?? "")
  )
    events.push({
      kind: "review",
      at: a.requestedAt ?? "",
      text: "Review requested",
    });
  for (const e of a.global)
    if (e.who !== me && e.at > lastMine && e.text && (author || e.mentions))
      events.push({ ...e, kind: author ? "comment" : "mention" });
  for (const t of a.threads) {
    const last = t.comments.at(-1);
    if (
      last.who !== me &&
      last.at > approvedAt &&
      (author || t.comments.some((c) => c.who === me || c.mentions))
    )
      events.push({ ...last, kind: "thread", path: t.path });
  }
  return events;
}
export const eventId = (e) => e.url ?? e.kind + "@" + e.at;
// seenAt hides everything up to a time; dismissed hides single events by id.
export function unseenEvents(
  p,
  login,
  teams,
  seenAt,
  dismissed = [],
  days = 14,
) {
  return prEvents(p, login, teams, days).filter(
    (e) => (!seenAt || e.at > seenAt) && !dismissed.includes(eventId(e)),
  );
}
export function eventSummary(events) {
  const n = (kind) => events.filter((e) => e.kind === kind).length;
  const plural = (count, one, many) => (count === 1 ? one : count + " " + many);
  return [
    n("review") && "Review requested",
    n("thread") && plural(n("thread"), "Thread reply", "thread replies"),
    n("mention") && plural(n("mention"), "Mentioned", "mentions"),
    n("comment") && plural(n("comment"), "New comment", "new comments"),
  ].filter(Boolean);
}

export function ticketKeys(text) {
  return [
    ...new Set(
      (String(text ?? "").match(/\b[A-Z][A-Z0-9]*-\d+\b/gi) ?? []).map((k) =>
        k.toUpperCase(),
      ),
    ),
  ];
}

export function githubRepository(url) {
  const m = String(url ?? "")
    .trim()
    .match(
      /^(?:https:\/\/github\.com\/|ssh:\/\/(?:git@)?(?:github\.com|github-work)\/|(?:git@)?(?:github\.com|github-work):)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i,
    );
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

export function matchingPR(prs, repo, branch) {
  if (!repo || !branch) return null;
  const matches = prs.filter(
    (p) =>
      p.headRefName === branch &&
      p.headRepository?.nameWithOwner?.toLowerCase() === repo.toLowerCase(),
  );
  return matches.length === 1 ? matches[0] : null;
}

export function badgeFor(pr, viewer, teams = [], events = [], days = 14) {
  if (pr.state === "MERGED") return { color: "purple", status: "Merged" };
  if (pr.state === "CLOSED") return { color: "gray", status: "Closed" };
  const mine = pr.author?.login?.toLowerCase() === viewer?.toLowerCase();
  let a = mine
    ? classifyAuthor(pr)
    : classifyReviewer(pr, viewer ?? "", teams, days);
  if (mine && events.length)
    a = {
      column: "Needs me",
      reasons: [...eventSummary(events), ...a.reasons],
    };
  if (!a) return { color: "orange", status: "Open" };
  return {
    color: a.reasons.includes("Merge conflicts")
      ? "red"
      : ({
          "Needs me": "orange",
          "Ready to merge": "green",
          "In progress": "gray",
          "To review": "orange",
          "To re-review": "orange",
          Reviewed: "green",
          "Blocked / unknown": "gray",
          Unknown: "gray",
        }[a.column] ?? "orange"),
    status: a.reasons.join(" · "),
  };
}

export function jiraBadge(issue) {
  const status = issue?.status;
  return {
    status: status?.name,
    color:
      status?.name === "In Review"
        ? "orange"
        : { new: "gray", indeterminate: "blue", done: "purple" }[
            status?.statusCategory?.key
          ],
  };
}

export function normalizeIssue(raw) {
  if (!raw?.key) return null;
  const issue = {
    ...raw.fields,
    ...raw,
    key: raw.key,
    status: raw.status ?? raw.fields?.status,
    summary: raw.summary ?? raw.fields?.summary,
  };
  delete issue.fields;
  // Shared state rejects values nested over 16 levels, which Jira documents easily exceed.
  if (issue.description) issue.description = jiraMarkdown(issue.description);
  if (issue.comment)
    issue.comment = {
      total: issue.comment.total,
      comments: (issue.comment.comments ?? []).map((c) => ({
        id: c.id,
        created: c.created,
        author: { displayName: c.author?.displayName },
        body: jiraMarkdown(c.body),
      })),
    };
  if (issue.parent) issue.parent = { key: issue.parent.key };
  if (issue.subtasks)
    issue.subtasks = issue.subtasks.map((x) => ({ key: x.key }));
  if (issue.issuelinks)
    issue.issuelinks = issue.issuelinks.map((x) => ({
      key: x.inwardIssue?.key ?? x.outwardIssue?.key,
    }));
  return issue;
}

export function jiraPage(payload) {
  const d = payload?.data;
  const items = d?.issues ?? d?.items ?? (Array.isArray(d) ? d : null);
  if (!Array.isArray(items)) throw Error("Unexpected Jira query response");
  const info = d?.pageInfo ?? payload?.pageInfo ?? payload?.meta?.pageInfo;
  const next = info?.hasNextPage
    ? (info.endCursor ?? info.nextCursor ?? info.nextPageToken)
    : undefined;
  if (info?.hasNextPage && !next) throw Error("Jira pagination cursor missing");
  if (!info && items.length >= 100)
    throw Error("Jira pagination metadata missing");
  const issues = items.map((x) => normalizeIssue(x?.data ?? x));
  if (issues.some((i) => !i || !i.status))
    throw Error("Jira query returned incomplete issues");
  return { issues, next };
}

// Jira text is escaped so it cannot add its own links, images or HTML;
// only https links from the document's link marks become Markdown links.
const escapeMarkdown = (text) =>
  String(text).replace(/[\\`*_[\]<>#|~!]/g, "\\$&");
const safeLink = (href) =>
  /^https:\/\/[^\s]+$/.test(href ?? "")
    ? href.replace(/[()<>]/g, encodeURIComponent)
    : null;
function inline(node) {
  if (node.type === "hardBreak") return "  \n";
  if (node.type === "mention")
    return escapeMarkdown(node.attrs?.text ?? "@someone");
  if (node.type === "emoji")
    return node.attrs?.text ?? escapeMarkdown(node.attrs?.shortName ?? "");
  if (node.type === "status")
    return "`" + String(node.attrs?.text ?? "").replace(/`/g, "") + "`";
  if (node.type === "inlineCard") {
    const url = safeLink(node.attrs?.url);
    return url ? "<" + url + ">" : "";
  }
  if (node.type !== "text") return (node.content ?? []).map(inline).join("");
  let text = node.text ?? "";
  const marks = node.marks ?? [];
  if (marks.some((m) => m.type === "code"))
    return "`" + text.replace(/`/g, "'") + "`";
  // Markdown ignores emphasis that starts or ends with a space; Jira often includes one.
  const [, lead, core, trail] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!core) return text;
  text = escapeMarkdown(core);
  for (const mark of marks) {
    if (mark.type === "strong") text = "**" + text + "**";
    else if (mark.type === "em") text = "*" + text + "*";
    else if (mark.type === "strike") text = "~~" + text + "~~";
    else if (mark.type === "link") {
      const url = safeLink(mark.attrs?.href);
      if (url) text = "[" + text + "](" + url + ")";
    }
  }
  return lead + text + trail;
}
function block(node, depth = 0) {
  const kids = (n) => n.content ?? [];
  const text = (n) => kids(n).map(inline).join("");
  switch (node.type) {
    case "doc":
      return kids(node)
        .map((n) => block(n, depth))
        .filter(Boolean)
        .join("\n\n");
    case "paragraph":
      return text(node);
    case "heading":
      return (
        "#".repeat(Math.min(6, Math.max(1, node.attrs?.level ?? 1))) +
        " " +
        text(node)
      );
    case "bulletList":
    case "orderedList":
      return kids(node)
        .map(
          (item, i) =>
            "  ".repeat(depth) +
            (node.type === "orderedList" ? i + 1 + ". " : "- ") +
            kids(item)
              .map((n) =>
                n.type.endsWith("List")
                  ? "\n" + block(n, depth + 1)
                  : block(n, depth + 1),
              )
              .join(""),
        )
        .join("\n");
    case "codeBlock": {
      const fence = "````";
      return (
        fence +
        "\n" +
        kids(node)
          .map((n) => n.text ?? "")
          .join("")
          .replaceAll(fence, "'''") +
        "\n" +
        fence
      );
    }
    case "blockquote":
    case "panel":
      return kids(node)
        .map((n) => block(n, depth))
        .join("\n\n")
        .split("\n")
        .map((l) => "> " + l)
        .join("\n");
    case "rule":
      return "---";
    case "table": {
      const rows = kids(node).map((r) =>
        kids(r).map((c) =>
          kids(c)
            .map((n) => block(n, depth))
            .join(" ")
            .replace(/\n/g, " "),
        ),
      );
      if (!rows.length) return "";
      return [rows[0], rows[0].map(() => "---"), ...rows.slice(1)]
        .map((r) => "| " + r.join(" | ") + " |")
        .join("\n");
    }
    case "mediaSingle":
    case "mediaGroup":
    case "media":
      return "*\\[attachment\\]*";
    default:
      return node.content
        ? kids(node)
            .map((n) => block(n, depth))
            .join("\n\n")
        : inline(node);
  }
}
export function jiraMarkdown(value) {
  if (!value) return "";
  if (typeof value === "string") return escapeMarkdown(value);
  return block(value);
}

const rateLimited = (record) =>
  !!record?.error?.toLowerCase().includes("rate limit");

// Moves need both sources fetched in one round, so with sync on a scheduled refresh of
// either brings the other along. Retries after an error don't, so a source that keeps
// failing doesn't refetch the healthy one every minute.
export function sourcesDue(current, own, syncing) {
  const scheduled = (k) => own[k] && !current[k]?.error;
  const together = syncing && (scheduled("github") || scheduled("tickets"));
  const due = (k) => own[k] || (together && !rateLimited(current[k]));
  return { github: due("github"), tickets: due("tickets") };
}

export const canMoveTickets = (snapshot, due) =>
  due.github &&
  due.tickets &&
  !!snapshot.github.login &&
  !snapshot.github.error &&
  !snapshot.tickets.error;

export function refreshDue(record, now, interval, manual = false) {
  const wait = record?.error
    ? record.error.toLowerCase().includes("rate limit")
      ? 900000
      : 60000
    : interval;
  return (
    manual ||
    !record ||
    now - (record.lastAttempt ?? record.checked ?? 0) >= wait
  );
}
export function workspaceRefreshDue(snapshot, demands, now, interval) {
  return demands.some(
    (d) =>
      refreshDue(snapshot.workspacePrs[d.key], now, interval) ||
      (d.ticket &&
        !snapshot.tickets.issues[d.ticket] &&
        refreshDue(snapshot.workspaceTickets[d.ticket], now, interval)),
  );
}
export function age(iso, now = Date.now()) {
  const m = Math.floor((now - Date.parse(iso)) / 60000);
  return m < 60
    ? m + "m"
    : m < 1440
      ? Math.floor(m / 60) + "h"
      : Math.floor(m / 1440) + "d";
}

// Case-insensitive subsequence match: the indexes of name's matched letters, or null.
export function fuzzyMatch(query, name) {
  const q = query.toLowerCase(),
    n = name.toLowerCase(),
    hits = [];
  for (let i = 0; i < n.length && hits.length < q.length; i++)
    if (n[i] === q[hits.length]) hits.push(i);
  return hits.length === q.length ? hits : null;
}

// Matching names, tightest match first, then earliest, then original order.
export function fuzzyFilter(query, names) {
  const span = (m) => (m.hits.length ? m.hits.at(-1) - m.hits[0] : 0);
  return names
    .map((name, order) => ({ name, order, hits: fuzzyMatch(query, name) }))
    .filter((m) => m.hits)
    .sort(
      (a, b) =>
        span(a) - span(b) ||
        (a.hits[0] ?? 0) - (b.hits[0] ?? 0) ||
        a.order - b.order,
    );
}

export function prKeys(pr) {
  return ticketKeys([pr.headRefName, pr.title].filter(Boolean).join(" "));
}

export function ticketOnlyColumn(issue) {
  if (!issue.assignee) return "Reported";
  return issue.status?.statusCategory?.key === "new" ? "To do" : "In progress";
}

// My open PRs carry the first assigned ticket they name; tickets no open PR names stand alone.
export function workCards(prs, issues) {
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const paired = new Set();
  const cards = prs.map((pr) => {
    const ticket =
      pr.state === "OPEN"
        ? prKeys(pr)
            .map((k) => byKey.get(k))
            .find(Boolean)
        : undefined;
    if (ticket) paired.add(ticket.key);
    return { pr, ticket };
  });
  return [
    ...cards,
    ...issues.filter((i) => !paired.has(i.key)).map((ticket) => ({ ticket })),
  ];
}

export function openCommand(platform, target) {
  if (platform === "linux") return ["xdg-open", [target]];
  if (platform === "windows") return ["explorer.exe", [target]];
  return ["/usr/bin/open", [target]];
}

export function bindingLabel(keys, action) {
  return keys
    .find((b) => b.action === action)
    ?.keys.replace(/(^|-)(\w)/g, (_m, sep, c) => sep + c.toUpperCase());
}

export function fillArgv(spec, pr, args = "") {
  const values = {
    url: pr.url ?? "",
    repo: pr.headRepository?.nameWithOwner ?? "",
    number: String(pr.number ?? ""),
    branch: pr.headRefName ?? "",
    title: pr.title ?? "",
    args,
  };
  const fill = (s) =>
    s.replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m));
  if (args && spec.withArgs) values.args = fill(spec.withArgs);
  return spec.argv.map(fill);
}

const SYNC_PATTERNS = {
  draft: ["progress"],
  ready: ["review"],
  approved: ["deploy"],
  merged: ["done"],
};
const STAGES = Object.keys(SYNC_PATTERNS);

function prStage(p) {
  if (p.state === "MERGED") return "merged";
  if (p.state !== "OPEN") return null;
  if (p.isDraft) return "draft";
  // GitHub reports no decision when the repository requires no review.
  return !p.reviewDecision ||
    p.reviewDecision === "APPROVED" ||
    p.mergeQueueEntry
    ? "approved"
    : "ready";
}

// A ticket follows the least advanced of my PRs naming it, and remembers when the latest
// of them last changed.
export function ticketTargets(prs, login) {
  const targets = {};
  for (const p of prs) {
    if (p.author?.login?.toLowerCase() !== login?.toLowerCase()) continue;
    const stage = prStage(p);
    if (!stage) continue;
    for (const k of prKeys(p)) {
      const t = (targets[k] ??= { target: stage, changedAt: "" });
      if (STAGES.indexOf(stage) < STAGES.indexOf(t.target)) t.target = stage;
      if ((p.updatedAt ?? "") > t.changedAt) t.changedAt = p.updatedAt;
    }
  }
  return targets;
}

export function syncPatterns(sync, key) {
  const base = typeof sync === "object" ? sync : {};
  const own = base.projects?.[key.split("-")[0]] ?? {};
  return Object.fromEntries(
    Object.entries(SYNC_PATTERNS).map(([s, d]) => [
      s,
      [own[s] ?? base[s] ?? d].flat().filter((p) => typeof p === "string" && p),
    ]),
  );
}

const matches = (name, pattern) =>
  new RegExp(
    "(^|\\W)" + pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|\\W)",
    "i",
  ).test(String(name ?? ""));

export const inStatus = (name, patterns) =>
  patterns.some((p) => matches(name, p));

export function pickTransition(transitions, patterns) {
  for (const p of patterns) {
    const found = transitions.filter((t) => matches(t.name, p));
    if (found.length === 1) return found[0];
  }
  return null;
}

function movedTo(tickets, key, to) {
  const issue = tickets.issues[key];
  return {
    ...tickets,
    assigned:
      to.category === "done"
        ? tickets.assigned.filter((k) => k !== key)
        : tickets.assigned,
    issues: {
      ...tickets.issues,
      [key]: {
        ...issue,
        status: {
          name: to.name,
          statusCategory: to.category
            ? { key: to.category }
            : issue.status?.statusCategory,
        },
      },
    },
  };
}

// Jira writes offsets as +0100, which not every Date.parse accepts.
const jiraTime = (s) =>
  Date.parse(String(s).replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));

export async function syncTickets({
  prs,
  login,
  tickets,
  sync,
  system,
  exec,
  holdsLease,
  record,
}) {
  const targets = ticketTargets(prs, login);
  for (const key of tickets.assigned) {
    const { target, changedAt } = targets[key] ?? {};
    const issue = tickets.issues[key];
    if (!target || !issue?.assignedToMe) continue;
    // Someone touched the ticket after its PRs last changed, so their status wins.
    if (jiraTime(issue.updated) > Date.parse(changedAt)) continue;
    const patterns = syncPatterns(sync, key)[target];
    if (!patterns.length || inStatus(issue.status?.name, patterns)) continue;
    if (!holdsLease()) break;
    try {
      const to = pickTransition(
        await system.transitions(exec.read, key),
        patterns,
      );
      if (!to) {
        record("tickets.move skipped=no-match target=" + target);
        continue;
      }
      await system.transition(exec.write, key, to.id);
      tickets = movedTo(tickets, key, to);
      record("tickets.move ok target=" + target);
    } catch (e) {
      record("tickets.move error", e);
    }
  }
  return tickets;
}

// Spaces whose branch had my PR merged, none reopened, left alone while shown or while an agent works or waits.
export function mergedSpaces(prs, login, workspaces, spaces, closed = {}) {
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const onBranch = (w) =>
    prs.filter(
      (p) =>
        p.headRefName === w.branch &&
        p.headRepository?.nameWithOwner?.toLowerCase() ===
          w.repository?.toLowerCase(),
    );
  const result = [];
  for (const w of workspaces) {
    const s = byId.get(w.space);
    if (!s || s.active || ["working", "blocked"].includes(s.status)) continue;
    const prsHere = onBranch(w);
    if (prsHere.some((p) => p.state === "OPEN")) continue;
    const merged = prsHere.find(
      (p) =>
        p.state === "MERGED" &&
        p.author?.login?.toLowerCase() === login?.toLowerCase() &&
        !closed[p.id],
    );
    if (merged) result.push({ space: s.id, pr: merged.id });
  }
  return result;
}
