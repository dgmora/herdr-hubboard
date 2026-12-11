import {
  badgeFor,
  jiraPage,
  normalizeIssue,
  requestedFromMe,
  orgsOf,
  inOrgs,
} from "./model.js";
import { failureKind } from "./logging.js";

const SUMMARY = `
fragment Summary on PullRequest {
  id number title url state isDraft createdAt updatedAt mergedAt headRefName headRefOid
  author { login }
  repository { nameWithOwner }
  headRepository { nameWithOwner }
  reviewDecision
  autoMergeRequest { enabledAt }
  mergeQueueEntry { id }
  reviewRequests(first:50) {
    nodes { requestedReviewer { ... on User { login } ... on Team { slug } } }
    pageInfo { hasNextPage }
  }
  latestOpinionatedReviews(first:50) {
    nodes { author { login } state }
    pageInfo { hasNextPage }
  }
  viewerLatestReview { state submittedAt }
  statusCheckRollup { state }
}
`;
const ACTIVITY = `
  timelineItems(last:100,itemTypes:[REVIEW_REQUESTED_EVENT,PULL_REQUEST_REVIEW,ISSUE_COMMENT]) { nodes { __typename
    ... on ReviewRequestedEvent { createdAt requestedReviewer { ... on User { login } ... on Team { slug } } }
    ... on PullRequestReview { id author { __typename login } submittedAt state body url comments { totalCount } }
    ... on IssueComment { author { __typename login } createdAt body url } } }
  reviewThreads(last:50) { nodes { isResolved isOutdated path
    comments(last:20) { nodes { author { __typename login } createdAt body url pullRequestReview { id } } } } }
`;
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
// Keeps only what the event rules need: who spoke when, and whether they named me or my team.
export function activity(d, login, orgs, teams) {
  const me = login.toLowerCase(),
    mine = new Set(teams.map((t) => t.toLowerCase()));
  const mention = new RegExp(
    "@(" +
      [login, ...orgs.flatMap((o) => teams.map((t) => o + "/" + t))]
        .map(escapeRegExp)
        .join("|") +
      ")(?![\\w/-])",
    "i",
  );
  const authored = (n) => Boolean(n?.author?.login);
  const entry = (n, at) => ({
    who: n.author.login.toLowerCase(),
    at,
    text: String(n.body ?? "")
      .trim()
      .slice(0, 1200),
    url: n.url,
    mentions: mention.test(n.body ?? ""),
  });
  const timeline = d.timelineItems?.nodes ?? [];
  const requests = timeline.filter(
    (n) =>
      n?.__typename === "ReviewRequestedEvent" &&
      (n.requestedReviewer?.login?.toLowerCase() === me ||
        mine.has(n.requestedReviewer?.slug?.toLowerCase())),
  );
  const threads = (d.reviewThreads?.nodes ?? []).filter(Boolean);
  const open = new Set(
    threads
      .filter(
        (t) =>
          !t.isResolved &&
          !t.isOutdated &&
          t.comments?.nodes?.at(-1)?.author?.login?.toLowerCase() !== me,
      )
      .map((t) => t.comments?.nodes?.[0]?.pullRequestReview?.id),
  );
  const botChatter = (n) =>
    n.__typename === "IssueComment" &&
    n.author.__typename === "Bot" &&
    !mention.test(n.body ?? "");
  const handled = (n) =>
    n.__typename === "PullRequestReview" &&
    n.comments?.totalCount > 0 &&
    !open.has(n.id);
  return {
    requestedAt: requests.at(-1)?.createdAt ?? null,
    global: timeline
      .filter(
        (n) =>
          authored(n) &&
          (n.__typename === "IssueComment" ||
            (n.__typename === "PullRequestReview" && n.state !== "PENDING")) &&
          !handled(n) &&
          !botChatter(n),
      )
      .map((n) => entry(n, n.createdAt ?? n.submittedAt)),
    threads: threads
      .filter((t) => !t.isResolved && !t.isOutdated)
      .map((t) => ({
        path: t.path,
        comments: (t.comments?.nodes ?? [])
          .filter(authored)
          .map((c) => entry(c, c.createdAt)),
      }))
      .filter((t) => t.comments.length),
  };
}
// Mergeability is computed on demand by GitHub and only author cards use it.
const MERGE = "mergeable mergeStateStatus isMergeQueueEnabled";
const page = (fields) =>
  "nodes { ... on PullRequest { ...Summary " +
  fields +
  " } } pageInfo { hasNextPage endCursor } issueCount";

async function gh(exec, config, query) {
  const result = await exec(
    "gh",
    ["api", "graphql", "--hostname", "github.com", "-f", "query=" + query],
    { cwd: config.cwd, timeout: 30000 },
  );
  if (result.code !== 0) {
    if (/rate limit|HTTP 429/i.test(result.stderr ?? ""))
      throw Error("GitHub rate limited");
    throw Error(
      "GitHub work query failed (check credentials and work directory)",
    );
  }
  const parsed = JSON.parse(result.stdout);
  if (
    parsed.errors?.some(
      (e) => e.type === "RATE_LIMITED" || /rate limit/i.test(e.message ?? ""),
    )
  )
    throw Error("GitHub rate limited");
  if (parsed.errors?.length || !parsed.data)
    throw Error("GitHub GraphQL response incomplete");
  return parsed.data;
}

function identity(data, config, previous) {
  const login = data.viewer?.login;
  if (
    !login ||
    orgsOf(config).some((_, i) => data["org" + i]?.viewerIsAMember !== true) ||
    login.toLowerCase() === config.excludedLogin?.toLowerCase() ||
    (config.login && login.toLowerCase() !== config.login.toLowerCase()) ||
    (previous && login.toLowerCase() !== previous.toLowerCase())
  )
    throw Error("Unexpected GitHub work identity");
  return login;
}
const viewer = (config) =>
  "viewer { login }" +
  orgsOf(config)
    .map(
      (o, i) =>
        " org" +
        i +
        ":organization(login:" +
        JSON.stringify(o) +
        ") { viewerIsAMember }",
    )
    .join("");
export async function discoverGitHub(exec, config, previous, priorPRs = []) {
  const orgs = orgsOf(config);
  if (!config?.cwd || !orgs.every((o) => /^[-a-z0-9]+$/i.test(o)))
    throw Error("Work GitHub context missing");
  let login = previous;
  let cost = 0,
    remaining = null;
  if (!login) {
    const data = await gh(
      exec,
      config,
      "query {" + viewer(config) + " rateLimit { cost remaining }}",
    );
    login = identity(data, config);
    cost += data.rateLimit?.cost ?? 0;
    remaining = data.rateLimit?.remaining;
  }
  const scope = orgs.map((o) => "org:" + o + " ").join("");
  const common = "is:pr is:open " + scope;
  // Use the verified login, not @me, in the GraphQL search string.
  // review-requested includes team requests; only recent ones can count (see requestedFromMe).
  const day = (days) =>
    new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const since = day(config.recentDays ?? 14);
  const pending = {
    authored: { query: common + "author:" + login, fields: MERGE },
    reviewing: { query: common + "review-involves:" + login, fields: "" },
    requested: {
      query: common + "review-requested:" + login + " updated:>=" + since,
      fields: "",
    },
    merged: {
      query:
        "is:pr is:merged " + scope + "author:" + login + " merged:>=" + since,
      fields: "",
    },
  };
  const items = new Map();
  let teams = [];
  for (let n = 0; Object.keys(pending).length; n++) {
    if (n >= 25) throw Error("GitHub search page limit reached");
    const searches = Object.entries(pending)
      .map(
        ([name, s]) =>
          name +
          ":search(type:ISSUE,first:100,query:" +
          JSON.stringify(s.query) +
          (s.cursor ? ",after:" + JSON.stringify(s.cursor) : "") +
          "){" +
          page(s.fields) +
          "}",
      )
      .join("\n");
    const teamField =
      n === 0
        ? orgs
            .map(
              (o, i) =>
                " teams" +
                i +
                ":organization(login:" +
                JSON.stringify(o) +
                "){teams(first:100,userLogins:[" +
                JSON.stringify(login) +
                "]){nodes{slug}}}",
            )
            .join("")
        : "";
    const data = await gh(
      exec,
      config,
      "query {" +
        viewer(config) +
        teamField +
        " " +
        searches +
        " rateLimit { cost remaining } }" +
        SUMMARY,
    );
    login = identity(data, config, login);
    if (n === 0)
      teams = orgs.flatMap((_, i) =>
        (data["teams" + i]?.teams?.nodes ?? []).map((t) => t.slug),
      );
    cost += data.rateLimit?.cost ?? 0;
    remaining = data.rateLimit?.remaining;
    for (const name of Object.keys(pending)) {
      const conn = data[name];
      if (
        !conn ||
        conn.issueCount > 1000 ||
        !Array.isArray(conn.nodes) ||
        conn.nodes.some((p) => !p?.id)
      )
        throw Error("GitHub search results incomplete");
      for (const pr of conn.nodes) items.set(pr.id, pr);
      if (conn.pageInfo.hasNextPage) {
        if (
          !conn.pageInfo.endCursor ||
          conn.pageInfo.endCursor === pending[name].cursor
        )
          throw Error("GitHub pagination stalled");
        pending[name].cursor = conn.pageInfo.endCursor;
      } else delete pending[name];
    }
  }
  // Search indexing can lag. Verify previously seen PRs before dropping them.
  const missing = priorPRs.filter(
    (p) => p.state === "OPEN" && !items.has(p.id),
  );
  for (let i = 0; i < missing.length; i += 40) {
    const ids = missing.slice(i, i + 40).map((p) => p.id);
    const data = await gh(
      exec,
      config,
      "query {" +
        viewer(config) +
        " missing:nodes(ids:" +
        JSON.stringify(ids) +
        "){... on PullRequest {...Summary " +
        MERGE +
        "}} rateLimit{cost remaining}}" +
        SUMMARY,
    );
    identity(data, config, login);
    cost += data.rateLimit?.cost ?? 0;
    remaining = data.rateLimit?.remaining;
    if (!Array.isArray(data.missing) || data.missing.length !== ids.length)
      throw Error("GitHub reconciliation incomplete");
    for (const pr of data.missing) {
      if (
        !pr?.id ||
        pr.state !== "OPEN" ||
        !inOrgs(pr.repository?.nameWithOwner, orgs)
      )
        continue;
      if (
        pr.author?.login?.toLowerCase() === login.toLowerCase() ||
        pr.viewerLatestReview?.submittedAt ||
        pr.latestOpinionatedReviews?.nodes?.some(
          (r) => r.author?.login?.toLowerCase() === login.toLowerCase(),
        ) ||
        requestedFromMe(pr, login, teams, Date.now(), config.recentDays)
      )
        items.set(pr.id, pr);
    }
  }
  // isRequired needs the PR ID, which is not yet known at search time.
  const checks = [...items.values()].filter(
    (p) =>
      p.state === "OPEN" &&
      p.author?.login?.toLowerCase() === login.toLowerCase() &&
      ["FAILURE", "ERROR", "PENDING", "EXPECTED"].includes(
        p.statusCheckRollup?.state,
      ),
  );
  for (let i = 0; i < checks.length; i += 15) {
    const group = checks.slice(i, i + 15);
    const fields = group
      .map((p, j) => {
        const id = JSON.stringify(p.id);
        return (
          "p" +
          j +
          ":node(id:" +
          id +
          "){... on PullRequest {statusCheckRollup {contexts(first:100){pageInfo{hasNextPage} nodes { ... on CheckRun { name status conclusion isRequired(pullRequestId:" +
          id +
          ") } ... on StatusContext { context state isRequired(pullRequestId:" +
          id +
          ") } } }}}}"
        );
      })
      .join("\n");
    try {
      const data = await gh(
        exec,
        config,
        "query {" +
          viewer(config) +
          " " +
          fields +
          " rateLimit { cost remaining }}",
      );
      identity(data, config, login);
      cost += data.rateLimit?.cost ?? 0;
      remaining = data.rateLimit?.remaining;
      group.forEach((p, j) => {
        const c = data["p" + j]?.statusCheckRollup?.contexts;
        p.checks = c?.nodes?.filter(Boolean) ?? [];
        p.checksIncomplete =
          !c ||
          c.pageInfo?.hasNextPage ||
          c.nodes?.some((c) => !c || typeof c.isRequired !== "boolean");
      });
    } catch (error) {
      if (
        error.message === "Unexpected GitHub work identity" ||
        error.message === "GitHub rate limited"
      )
        throw error;
      for (const pr of group) pr.checksIncomplete = true;
    }
  }
  // Cards without activity fall back to the review state alone.
  const all = [...items.values()];
  const open = all.filter((p) => p.state === "OPEN");
  for (let i = 0; i < open.length; i += 15) {
    const group = open.slice(i, i + 15);
    const fields = group
      .map(
        (p, j) =>
          "d" +
          j +
          ":node(id:" +
          JSON.stringify(p.id) +
          "){... on PullRequest {" +
          ACTIVITY +
          "}}",
      )
      .join("\n");
    try {
      const data = await gh(
        exec,
        config,
        "query {" +
          viewer(config) +
          " " +
          fields +
          " rateLimit { cost remaining }}",
      );
      identity(data, config, login);
      cost += data.rateLimit?.cost ?? 0;
      remaining = data.rateLimit?.remaining;
      group.forEach((p, j) => {
        if (data["d" + j])
          p.activity = activity(data["d" + j], login, orgsOf(config), teams);
      });
    } catch (error) {
      if (
        error.message === "Unexpected GitHub work identity" ||
        error.message === "GitHub rate limited"
      )
        throw error;
    }
  }
  return { login, teams, prs: all, cost, remaining };
}

// My in-progress epics are replaced by their not-started children, which land in Backlog / To Do.
export async function jiraQuery(exec, site) {
  const mine = await jiraSearch(
    exec,
    site,
    '(assignee = currentUser() AND statusCategory != Done) OR (reporter = currentUser() AND assignee IS EMPTY AND statusCategory = "To Do") ORDER BY priority DESC, updated DESC',
  );
  for (const i of mine) if (i.assignee) i.assignedToMe = true;
  const epics = mine.filter(
    (i) =>
      i.issuetype?.name === "Epic" &&
      i.status?.statusCategory?.key === "indeterminate",
  );
  if (!epics.length) return mine;
  const children = await jiraSearch(
    exec,
    site,
    "parent in (" +
      epics.map((e) => e.key).join(",") +
      ') AND statusCategory = "To Do" ORDER BY priority DESC, updated DESC',
  );
  const skip = new Set(epics.map((e) => e.key));
  const items = new Map(
    mine.filter((i) => !skip.has(i.key)).map((i) => [i.key, i]),
  );
  for (const c of children) items.set(c.key, items.get(c.key) ?? c);
  return [...items.values()];
}

export const ISSUE_FIELDS =
  "summary,status,priority,issuetype,created,updated,description,comment,assignee,parent,subtasks,issuelinks";

async function jiraSearch(exec, site, jql) {
  const items = new Map();
  let after;
  for (let i = 0; i < 25; i++) {
    const args = [
      "jira",
      "workitem",
      "query",
      "--jql",
      jql,
      "--site",
      site,
      "--fields",
      ISSUE_FIELDS,
      "--limit",
      "100",
      "--output",
      "json",
      "--output-summary",
      "none",
    ];
    if (after) args.push("--after", after);
    const r = await exec("twg", args, { timeout: 20000 });
    if (r.code !== 0)
      throw Error(
        /rate limit|HTTP 429/i.test(r.stderr ?? "")
          ? "Jira rate limited"
          : "Jira query failed",
      );
    const payload = JSON.parse(r.stdout);
    if (payload.resultInfo?.partial) throw Error("Jira query partial");
    const p = jiraPage(payload);
    for (const issue of p.issues) items.set(issue.key, issue);
    if (!p.next) return [...items.values()];
    if (after === p.next) throw Error("Jira pagination stalled");
    after = p.next;
  }
  throw Error("Jira page limit reached");
}

export async function jiraBulk(exec, site, keys, fields = "status,summary") {
  const issues = [];
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100);
    const r = await exec(
      "twg",
      [
        "jira",
        "workitem",
        "bulk-get",
        ...chunk,
        "--site",
        site,
        "--fields",
        fields,
        "--output",
        "json",
        "--output-summary",
        "none",
      ],
      { timeout: 15000 },
    );
    if (r.code !== 0 && r.code !== 3)
      throw Error("Jira workspace lookup failed");
    const data = JSON.parse(r.stdout).data?.items;
    if (!Array.isArray(data)) throw Error("Unexpected Jira bulk response");
    for (const item of data)
      if (item.ok && chunk.includes(item.input))
        issues.push(normalizeIssue({ ...item.data, key: item.input }));
  }
  return issues;
}
const CATEGORY = {
  "to do": "new",
  new: "new",
  "in progress": "indeterminate",
  indeterminate: "indeterminate",
  done: "done",
};

function twgError(message, kind) {
  return Object.assign(Error(message), { kind });
}

function twgJson(args) {
  return [...args, "--output", "json", "--output-summary", "none"];
}

export async function jiraTransitions(exec, site, key) {
  const r = await exec(
    "twg",
    twgJson(["jira", "workitem", "transition", "--id", key, "--site", site]),
    { timeout: 15000 },
  );
  if (r.code !== 0)
    throw twgError("Jira transitions lookup failed", failureKind(r.stderr));
  const list = JSON.parse(r.stdout).data?.transitions;
  if (!Array.isArray(list)) throw Error("Unexpected Jira transitions response");
  return list.map((t) => ({
    id: t.id,
    name: t.toName,
    category: CATEGORY[String(t.category?.key ?? t.category).toLowerCase()],
  }));
}

export async function jiraTransition(exec, site, key, id) {
  const r = await exec(
    "twg",
    twgJson([
      "jira",
      "workitem",
      "transition",
      "--id",
      key,
      "--transition-id",
      id,
      "--site",
      site,
    ]),
    { timeout: 15000 },
  );
  if (r.code === 0) return;
  const kind = failureKind(r.stderr);
  throw twgError(
    "Jira transition failed",
    kind === "failed" &&
      /field.*required|required field|resolution/i.test(r.stderr ?? "")
      ? "needs-fields"
      : kind,
  );
}

export async function lookupWorktrees(
  exec,
  config,
  login,
  demands,
  teams = [],
) {
  const found = {};
  const unique = new Map();
  for (const d of demands) {
    const k = JSON.stringify([d.repository.toLowerCase(), d.branch]);
    const entry = unique.get(k) ?? { ...d, keys: [] };
    entry.keys.push(d.key);
    unique.set(k, entry);
  }
  const work = [...unique.values()];
  for (let i = 0; i < work.length; i += 15) {
    const group = work.slice(i, i + 15);
    const fields = group
      .map((d, j) => {
        const [owner, name] = d.repository.split("/");
        return (
          "r" +
          j +
          ":repository(owner:" +
          JSON.stringify(owner) +
          ",name:" +
          JSON.stringify(name) +
          "){pullRequests(first:10,headRefName:" +
          JSON.stringify(d.branch) +
          ",orderBy:{field:UPDATED_AT,direction:DESC}){nodes{...Summary}pageInfo{hasNextPage}}}"
        );
      })
      .join("\n");
    const data = await gh(
      exec,
      config,
      "query {" + viewer(config) + " " + fields + " }" + SUMMARY,
    );
    identity(data, config, login);
    group.forEach((d, j) => {
      const conn = data["r" + j]?.pullRequests;
      if (!conn || conn.pageInfo?.hasNextPage) return;
      const matches = conn.nodes.filter(
        (p) =>
          p?.headRefName === d.branch &&
          p.headRepository?.nameWithOwner?.toLowerCase() ===
            d.repository.toLowerCase(),
      );
      const open = matches.filter((p) => p.state === "OPEN");
      if (open.length > 1) return;
      const p = open[0] ?? matches[0];
      const badge = p
        ? { url: p.url, ...badgeFor(p, login, teams, [], config.recentDays) }
        : { url: null };
      for (const key of d.keys) found[key] = badge;
    });
  }
  return found;
}

const transient = (error) =>
  ["timeout", "network"].includes(failureKind(error));

// Only timeouts and network errors are retried: other failures, and answers such as
// "no pull requests found", would just fail again.
export function withRetries(exec, sleep, retries = 3, pause = 1000) {
  return async (...args) => {
    for (let attempt = 0; ; attempt++) {
      if (attempt) await sleep(pause);
      try {
        const r = await exec(...args);
        if (r.code === 0 || attempt >= retries || !transient(r.stderr))
          return r;
      } catch (error) {
        if (attempt >= retries || !transient(error)) throw error;
      }
    }
  };
}

// A login shell gives the CLIs the user's PATH and per-directory environment.
export function viaShell(shell, command, args, options) {
  if (!shell || options?.on) return [command, args, options];
  return shell.endsWith("fish")
    ? [shell, ["-lc", "exec $argv", command, ...args], options]
    : [shell, ["-lc", 'exec "$@"', "sh", command, ...args], options];
}

export async function legacyWorktreePR(exec, demand) {
  const args = [
    "pr",
    "view",
    "--json",
    "url,state,isDraft,reviewDecision,statusCheckRollup,mergeable,mergeStateStatus",
  ];
  const options = { cwd: demand.cwd, on: demand.on, timeout: 10000 };
  const r = await exec("gh", args, options);
  if (r.code !== 0) {
    if (/no pull requests found for branch/i.test(r.stderr))
      return { url: null };
    throw Error("Workspace PR lookup failed");
  }
  const p = JSON.parse(r.stdout);
  if (!/^https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+$/.test(p.url))
    throw Error("Unexpected PR URL");
  if (p.state === "MERGED")
    return { url: p.url, color: "purple", status: "Merged" };
  if (p.state === "CLOSED")
    return { url: p.url, color: "gray", status: "Closed" };
  if (
    p.statusCheckRollup?.some((c) =>
      ["FAILURE", "ERROR", "TIMED_OUT", "STARTUP_FAILURE"].includes(
        c.conclusion || c.state,
      ),
    )
  )
    return { url: p.url, color: "red", status: "Failing checks" };
  if (p.mergeable === "CONFLICTING" || p.mergeStateStatus === "DIRTY")
    return { url: p.url, color: "red", status: "Merge conflicts" };
  if (p.isDraft) return { url: p.url, color: "gray", status: "Draft" };
  if (p.reviewDecision === "APPROVED")
    return { url: p.url, color: "green", status: "Approved" };
  return { url: p.url, color: "orange", status: "Awaiting approval" };
}
