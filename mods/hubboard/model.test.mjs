import test from "node:test";
import assert from "node:assert/strict";
import {
  openCommand,
  bindingLabel,
  fuzzyFilter,
  classifyAuthor,
  classifyReviewer,
  requestedFromMe,
  prEvents,
  unseenEvents,
  githubRepository,
  matchingPR,
  jiraPage,
  jiraMarkdown,
  refreshDue,
  workspaceRefreshDue,
  badgeFor,
  workCards,
  ticketOnlyColumn,
  ticketTargets,
  syncPatterns,
  pickTransition,
  inStatus,
  syncTickets,
  sourcesDue,
  canMoveTickets,
  fillArgv,
  mergedSpaces,
} from "./model.js";

test("fillArgv fills PR fields and expands withArgs only when args are given", () => {
  const spec = {
    argv: ["claude", '/review {repo}#{number} "{args}"'],
    withArgs: "do max {args} rounds on {branch}.",
  };
  const pr = {
    number: 7,
    headRepository: { nameWithOwner: "o/r" },
    headRefName: "b",
  };
  assert.deepEqual(fillArgv(spec, pr, "3"), [
    "claude",
    '/review o/r#7 "do max 3 rounds on b."',
  ]);
  assert.deepEqual(fillArgv(spec, pr), ["claude", '/review o/r#7 ""']);
  assert.deepEqual(fillArgv({ argv: ["{nope}"] }, pr), ["{nope}"]);
});

test("workCards pairs my open PRs with assigned tickets and keeps the rest alone", () => {
  const a = { key: "AB-1" },
    b = { key: "AB-2" },
    c = { key: "AB-3" };
  const open = (headRefName, title) => ({ state: "OPEN", headRefName, title });
  const p1 = open("feature/AB-9/x", "AB-1 one"),
    p2 = open("fix/ab-1/y", "two"),
    p3 = open("chore/none", "three"),
    p4 = open("feature/AB-2/z", ""),
    merged = { state: "MERGED", headRefName: "feature/AB-3/w", title: "" };
  assert.deepEqual(workCards([p1, p2, p3, p4, merged], [a, b, c]), [
    { pr: p1, ticket: a },
    { pr: p2, ticket: a },
    { pr: p3, ticket: undefined },
    { pr: p4, ticket: b },
    { pr: merged, ticket: undefined },
    { ticket: c },
  ]);
});

test("ticketOnlyColumn splits untouched from started tickets", () => {
  const at = (key) => ({
    assignee: { displayName: "Me" },
    status: { statusCategory: { key } },
  });
  assert.equal(ticketOnlyColumn(at("new")), "To do");
  assert.equal(ticketOnlyColumn(at("indeterminate")), "In progress");
});

test("ticketOnlyColumn puts unassigned tickets I reported in Reported", () => {
  assert.equal(
    ticketOnlyColumn({ status: { statusCategory: { key: "new" } } }),
    "Reported",
  );
});
const pr = {
  state: "OPEN",
  author: { login: "me" },
  mergeable: "MERGEABLE",
  mergeStateStatus: "BLOCKED",
  reviewDecision: "CHANGES_REQUESTED",
  reviewRequests: { nodes: [] },
  latestOpinionatedReviews: {
    nodes: [{ author: { login: "alice" }, state: "CHANGES_REQUESTED" }],
  },
};
const request = (login) => ({ requestedReviewer: { login } });
test("author handoff", () => {
  assert.equal(classifyAuthor(pr).column, "Needs me");
  assert.equal(
    classifyAuthor({ ...pr, reviewRequests: { nodes: [request("alice")] } })
      .column,
    "Waiting",
  );
  assert.equal(
    classifyAuthor({ ...pr, reviewRequests: { nodes: [request("bob")] } })
      .column,
    "Needs me",
  );
  assert.equal(
    classifyAuthor({
      ...pr,
      reviewRequests: { nodes: [request("alice")] },
      checks: [{ name: "test", isRequired: true, conclusion: "FAILURE" }],
    }).column,
    "Needs me",
  );
});
test("review handoff ignores revision changes", () => {
  const other = {
    ...pr,
    author: { login: "alice" },
    viewerLatestReview: {
      state: "CHANGES_REQUESTED",
      submittedAt: "2026-01-01",
    },
    headRefOid: "new",
  };
  assert.equal(classifyReviewer(other, "me").column, "Waiting on author");
  assert.equal(
    classifyReviewer(
      { ...other, reviewRequests: { nodes: [request("me")] } },
      "me",
    ).column,
    "To re-review",
  );
  assert.equal(
    classifyReviewer(
      {
        ...other,
        viewerLatestReview: null,
        reviewRequests: { nodes: [request("me")] },
      },
      "me",
    ).column,
    "To review",
  );
  assert.equal(
    classifyReviewer(
      { ...other, isDraft: true, reviewRequests: { nodes: [request("me")] } },
      "me",
    ).column,
    "Waiting on author",
  );
});
test("recent team requests count as mine", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  const p = {
    reviewRequests: { nodes: [{ requestedReviewer: { slug: "tester-team" } }] },
  };
  assert.equal(
    requestedFromMe(
      { ...p, activity: { requestedAt: "2026-12-07T11:00:00Z" } },
      "me",
      ["Tester-Team"],
      now,
    ),
    true,
  );
  assert.equal(
    requestedFromMe(
      { ...p, activity: { requestedAt: "2026-11-01T11:00:00Z" } },
      "me",
      ["tester-team"],
      now,
    ),
    false,
  );
  assert.equal(
    requestedFromMe(
      { ...p, updatedAt: "2026-12-06T11:00:00Z" },
      "me",
      ["other-team"],
      now,
    ),
    false,
  );
  assert.equal(
    requestedFromMe(
      {
        ...p,
        reviewDecision: "APPROVED",
        activity: { requestedAt: "2026-12-07T11:00:00Z" },
      },
      "me",
      ["tester-team"],
      now,
    ),
    false,
  );
});
test("events waiting for a reviewer", () => {
  const say = (who, at, extra = {}) => ({
    who,
    at,
    text: "text",
    url: "u",
    mentions: false,
    ...extra,
  });
  const base = {
    id: "P",
    state: "OPEN",
    author: { login: "alice" },
    reviewRequests: { nodes: [request("me")] },
    activity: { requestedAt: "2026-12-02", global: [], threads: [] },
  };
  const kinds = (p) => prEvents(p, "me").map((e) => e.kind);
  assert.deepEqual(kinds(base), ["review"]);
  assert.deepEqual(
    kinds({
      ...base,
      activity: { ...base.activity, global: [say("me", "2026-12-03")] },
    }),
    [],
  );
  assert.deepEqual(
    kinds({
      ...base,
      activity: { ...base.activity, global: [say("me", "2026-12-01")] },
    }),
    ["review"],
  );
  const threads = [
    {
      path: "a",
      comments: [say("me", "2026-12-03"), say("alice", "2026-12-04")],
    },
    {
      path: "b",
      comments: [say("bob", "2026-12-03"), say("alice", "2026-12-04")],
    },
    {
      path: "c",
      comments: [say("alice", "2026-12-03"), say("me", "2026-12-04")],
    },
    { path: "d", comments: [say("bob", "2026-12-03", { mentions: true })] },
  ];
  const replied = {
    ...base,
    reviewRequests: { nodes: [] },
    activity: {
      requestedAt: null,
      global: [
        say("me", "2026-12-05"),
        say("alice", "2026-12-06", { mentions: true }),
        say("bob", "2026-12-06"),
      ],
      threads,
    },
  };
  assert.deepEqual(
    prEvents(replied, "me").map((e) => e.path ?? e.kind),
    ["mention", "a", "d"],
  );
  assert.deepEqual(
    unseenEvents(replied, "me", [], "2026-12-05").map((e) => e.kind),
    ["mention"],
  );
  const approved = {
    ...replied,
    viewerLatestReview: { state: "APPROVED", submittedAt: "2026-12-05" },
  };
  assert.deepEqual(
    prEvents(approved, "me").map((e) => e.path ?? e.kind),
    ["mention"],
  );
});
test("events waiting for an author", () => {
  const say = (who, at) => ({
    who,
    at,
    text: "text",
    url: "u",
    mentions: false,
  });
  const own = {
    id: "P",
    state: "OPEN",
    author: { login: "me" },
    reviewRequests: { nodes: [] },
    activity: {
      requestedAt: null,
      global: [
        say("alice", "2026-12-01"),
        say("me", "2026-12-02"),
        say("bob", "2026-12-03"),
      ],
      threads: [
        { path: "a", comments: [say("alice", "2026-12-01")] },
        {
          path: "b",
          comments: [say("alice", "2026-12-01"), say("me", "2026-12-02")],
        },
      ],
    },
  };
  assert.deepEqual(
    prEvents(own, "me").map((e) => e.who + ":" + e.kind),
    ["bob:comment", "alice:thread"],
  );
});
test("optional checks and merge readiness", () => {
  const clean = {
    ...pr,
    reviewDecision: "APPROVED",
    latestOpinionatedReviews: { nodes: [] },
    mergeStateStatus: "CLEAN",
  };
  assert.equal(
    classifyAuthor({
      ...clean,
      checks: [{ isRequired: false, conclusion: "FAILURE" }],
    }).column,
    "Ready to merge",
  );
  assert.equal(
    classifyAuthor({ ...clean, mergeable: "UNKNOWN" }).column,
    "Blocked / unknown",
  );
  assert.equal(
    classifyAuthor({ ...clean, checksIncomplete: true }).column,
    "Blocked / unknown",
  );
});
test("repo identity and forks", () => {
  assert.equal(githubRepository("github-work:acme/api.git"), "acme/api");
  const p = {
    headRepository: { nameWithOwner: "other/api" },
    headRefName: "topic",
  };
  assert.equal(matchingPR([p], "acme/api", "topic"), null);
  assert.equal(matchingPR([p], "other/api", "topic"), p);
});
test("Jira pagination and rich text", () => {
  assert.equal(
    jiraPage({
      data: {
        issues: [{ key: "SHOP-1", summary: "x", status: { name: "To Do" } }],
        pageInfo: { hasNextPage: true, endCursor: "next" },
      },
    }).next,
    "next",
  );
  assert.throws(() =>
    jiraPage({ data: { issues: [], pageInfo: { hasNextPage: true } } }),
  );
  assert.equal(
    jiraMarkdown({
      type: "paragraph",
      content: [{ type: "text", text: "hello" }],
    }),
    "hello",
  );
});

test("incomplete Jira rows do not clear a good snapshot", () => {
  assert.throws(() => jiraPage({ data: { issues: [{ key: "SHOP-1" }] } }));
});
test("multiple reviewers retain independent responsibility", () => {
  const multiple = {
    ...pr,
    latestOpinionatedReviews: {
      nodes: [
        ...pr.latestOpinionatedReviews.nodes,
        { author: { login: "bob" }, state: "CHANGES_REQUESTED" },
      ],
    },
    reviewRequests: { nodes: [request("alice")] },
  };
  assert.equal(classifyAuthor(multiple).column, "Needs me");
  assert.equal(
    classifyAuthor({
      ...multiple,
      reviewRequests: { nodes: [request("alice"), request("bob")] },
    }).column,
    "Waiting",
  );
});

test("optional failure on a mergeable unstable PR", () => {
  const p = {
    ...pr,
    reviewDecision: "APPROVED",
    latestOpinionatedReviews: { nodes: [] },
    mergeStateStatus: "UNSTABLE",
    checks: [{ name: "optional", isRequired: false, conclusion: "FAILURE" }],
  };
  assert.equal(classifyAuthor(p).column, "Ready to merge");
  assert.equal(
    classifyAuthor({ ...p, checksIncomplete: true }).column,
    "Blocked / unknown",
  );
});
test("matched ticket is not a missing sidebar lookup", () => {
  const now = 1000000,
    snapshot = {
      workspacePrs: { x: { checked: now } },
      workspaceTickets: {},
      tickets: { issues: { "SHOP-1": { key: "SHOP-1" } } },
    };
  assert.equal(
    workspaceRefreshDue(
      snapshot,
      [{ key: "x", ticket: "SHOP-1" }],
      now,
      300000,
    ),
    false,
  );
  assert.equal(
    workspaceRefreshDue(
      snapshot,
      [{ key: "x", ticket: "SHOP-2" }],
      now,
      300000,
    ),
    true,
  );
  assert.equal(
    refreshDue(
      { lastAttempt: now, error: "GitHub rate limited" },
      now + 60000,
      300000,
    ),
    false,
  );
});
test("Jira documents become escaped Markdown", () => {
  const doc = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Plan" }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "see " },
          {
            type: "text",
            text: "docs",
            marks: [{ type: "link", attrs: { href: "https://example.com/a" } }],
          },
          { type: "text", text: " and " },
          { type: "text", text: "bold", marks: [{ type: "strong" }] },
        ],
      },
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "one" }] },
            ],
          },
        ],
      },
    ],
  };
  assert.equal(
    jiraMarkdown(doc),
    "## Plan\n\nsee [docs](https://example.com/a) and **bold**\n\n- one",
  );
  const out = jiraMarkdown({
    type: "paragraph",
    content: [
      {
        type: "text",
        text: "[x](javascript:alert(1)) <img src=x> ![p](https://t/p.png)",
      },
      {
        type: "text",
        text: "file",
        marks: [{ type: "link", attrs: { href: "file:///etc/passwd" } }],
      },
    ],
  });
  assert.ok(!/(^|[^\\])\[x\]\(/.test(out), "text cannot form a link");
  assert.ok(!/(^|[^\\])</.test(out), "text cannot open an HTML tag");
  assert.ok(!out.includes("](file:"), "only https links are emitted");
});

test("fuzzyFilter matches subsequences ignoring case, tightest first", () => {
  const names = ["q", "sync", "syncPause", "syncResume", "help"];
  assert.deepEqual(
    fuzzyFilter("SP", names).map((m) => m.name),
    ["syncPause"],
  );
  assert.deepEqual(
    fuzzyFilter("sy", names).map((m) => m.name),
    ["sync", "syncPause", "syncResume"],
  );
  assert.deepEqual(fuzzyFilter("syncr", names)[0].hits, [0, 1, 2, 3, 4]);
  assert.deepEqual(fuzzyFilter("zz", names), []);
  assert.equal(fuzzyFilter("", names).length, names.length);
});

test("an unseen comment on my PR makes its badge need me", () => {
  const waiting = {
    ...pr,
    reviewDecision: "REVIEW_REQUIRED",
    latestOpinionatedReviews: { nodes: [] },
    reviewRequests: { nodes: [{ requestedReviewer: { slug: "team" } }] },
  };
  assert.equal(badgeFor(waiting, "me").status, "Review requested");
  assert.deepEqual(
    badgeFor(waiting, "me", [], [{ kind: "thread", at: "t1" }]),
    {
      color: "orange",
      status: "Thread reply · Review requested",
    },
  );
});

test("unseenEvents hides one dismissed event and keeps the rest", async () => {
  const { unseenEvents, eventId } = await import("./model.js");
  const at = (n) => "2026-12-0" + n + "T00:00:00Z";
  const comment = (n) => ({ who: "bob", at: at(n), text: "hi", url: "u" + n });
  const pr = {
    state: "OPEN",
    author: { login: "me" },
    activity: { global: [comment(1), comment(2)], threads: [] },
  };
  const [first, second] = unseenEvents(pr, "me", [], null);
  assert.deepEqual(
    unseenEvents(pr, "me", [], null, [eventId(first)]).map((e) => e.url),
    [second.url],
  );
});

test("jiraMarkdown keeps spaces outside emphasis", async () => {
  const { jiraMarkdown } = await import("./model.js");
  const doc = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "The tool ", marks: [{ type: "strong" }] },
          { type: "text", text: "runs" },
        ],
      },
    ],
  };
  assert.equal(jiraMarkdown(doc), "**The tool** runs");
});
test("a branch behind its base needs updating only without a merge queue", () => {
  const behind = { ...pr, mergeStateStatus: "BEHIND" };
  assert.ok(classifyAuthor(behind).reasons.includes("Update branch required"));
  assert.ok(
    !classifyAuthor({ ...behind, isMergeQueueEnabled: true }).reasons.includes(
      "Update branch required",
    ),
  );
});

test("conflicted draft needs me", () => {
  const draft = { ...pr, isDraft: true };
  assert.equal(
    classifyAuthor({ ...draft, mergeable: "CONFLICTING" }).column,
    "Needs me",
  );
  assert.equal(classifyAuthor(draft).column, "In progress");
});

test("merge conflicts badge red, even on a draft", () => {
  const conflicted = { ...pr, isDraft: true, mergeable: "CONFLICTING" };
  assert.deepEqual(badgeFor(conflicted, pr.author.login), {
    color: "red",
    status: "Merge conflicts",
  });
});

test("a pull request in the merge queue is merging even with reviews still requested", () => {
  const p = {
    state: "OPEN",
    mergeQueueEntry: { id: "q" },
    reviewRequests: { nodes: [{ requestedReviewer: { login: "someone" } }] },
  };
  assert.deepEqual(classifyAuthor(p), {
    column: "Ready to merge",
    reasons: ["Merging"],
  });
});

test("openCommand picks the system opener", () => {
  assert.deepEqual(openCommand("linux", "u"), ["xdg-open", ["u"]]);
  assert.deepEqual(openCommand("macos", "u"), ["/usr/bin/open", ["u"]]);
  assert.deepEqual(openCommand("windows", "u"), ["explorer.exe", ["u"]]);
});

test("bindingLabel shows the key bound to an action", () => {
  const keys = [
    { section: "global", keys: "cmd-shift-b", action: "hubboard.toggle-board" },
  ];
  assert.equal(bindingLabel(keys, "hubboard.toggle-board"), "Cmd-Shift-B");
  assert.equal(bindingLabel(keys, "other"), undefined);
});

const authored = (title, state, isDraft = false, login = "me", extra = {}) => ({
  title,
  state,
  isDraft,
  author: { login },
  updatedAt: "2026-12-11T10:00:00Z",
  reviewDecision: "REVIEW_REQUIRED",
  ...extra,
});

test("ticketTargets follows the least advanced of my PRs naming a ticket", () => {
  const at = (updatedAt) => ({ updatedAt });
  const targets = ticketTargets(
    [
      authored("SHOP-1 a", "OPEN", true),
      authored("SHOP-1 b", "OPEN", false, "me", at("2026-12-11T12:00:00Z")),
      authored("SHOP-2 a", "OPEN"),
      authored("SHOP-2 b", "MERGED"),
      authored("SHOP-3", "OPEN", false, "me", { reviewDecision: "APPROVED" }),
      authored("SHOP-4", "OPEN", false, "me", { mergeQueueEntry: { id: 1 } }),
      authored("SHOP-8", "OPEN", false, "me", { reviewDecision: null }),
      authored("SHOP-5 SHOP-6", "MERGED"),
      authored("SHOP-6 b", "CLOSED"),
      authored("SHOP-7", "OPEN", false, "someone"),
    ],
    "Me",
  );
  assert.deepEqual(
    Object.fromEntries(Object.entries(targets).map(([k, t]) => [k, t.target])),
    {
      "SHOP-1": "draft",
      "SHOP-2": "ready",
      "SHOP-3": "approved",
      "SHOP-4": "approved",
      "SHOP-5": "merged",
      "SHOP-6": "merged",
      "SHOP-8": "approved",
    },
  );
  assert.equal(targets["SHOP-1"].changedAt, "2026-12-11T12:00:00Z");
});

test("syncPatterns layers project and global config over the defaults", () => {
  assert.deepEqual(syncPatterns(true, "SHOP-1"), {
    draft: ["progress"],
    ready: ["review"],
    approved: ["deploy"],
    merged: ["done"],
  });
  const sync = {
    merged: "Done",
    projects: { BUG: { ready: [], merged: "Ready to Deploy" } },
  };
  assert.deepEqual(syncPatterns(sync, "SHOP-1").merged, ["Done"]);
  assert.deepEqual(syncPatterns(sync, "BUG-1").ready, []);
  assert.deepEqual(syncPatterns(sync, "BUG-1").merged, ["Ready to Deploy"]);
});

test("pickTransition takes the first pattern with a single match, ignoring case", () => {
  const t = (name) => ({ id: name, name });
  const cx = [
    t("Code Review 🔍"),
    t("Ready to Deploy 🚀"),
    t("Done ✔️"),
    t("Won't Do ⛔"),
  ];
  assert.equal(
    pickTransition(cx, ["deploy", "done"]).name,
    "Ready to Deploy 🚀",
  );
  assert.equal(pickTransition(cx, ["REVIEW"]).name, "Code Review 🔍");
  assert.equal(
    pickTransition([t("In Review"), t("Peer Review")], ["review"]),
    null,
  );
  assert.equal(pickTransition([t("Done")], ["review"]), null);
  assert.equal(inStatus("In Progress 🛠️", ["progress"]), true);
});

const fakeJira = (transitions, error) => {
  const calls = [];
  return {
    calls,
    transitions: async (exec, key) => {
      calls.push([exec, "list", key]);
      return transitions;
    },
    transition: async (exec, key, id) => {
      calls.push([exec, "move", key, id]);
      if (error) throw error;
    },
  };
};

const mineIssue = (key, status, updated = "2026-12-11T09:00:00.000+0000") => ({
  key,
  assignedToMe: true,
  status: { name: status },
  updated,
});

// ENG-1's PR is ready for review.
async function runSync(system, overrides = {}) {
  const lines = [];
  const tickets = await syncTickets({
    prs: [authored("ENG-1", "OPEN")],
    login: "me",
    tickets: {
      assigned: ["ENG-1"],
      issues: { "ENG-1": mineIssue("ENG-1", "In Progress") },
    },
    sync: true,
    system,
    exec: { read: "read", write: "write" },
    holdsLease: () => true,
    record: (line) => lines.push(line),
    ...overrides,
  });
  return { tickets, lines };
}

test("syncTickets lists moves with the read exec, moves with the write exec and updates the ticket", async () => {
  const jira = fakeJira([
    { id: "31", name: "In Review", category: "indeterminate" },
  ]);
  const { tickets } = await runSync(jira);
  assert.deepEqual(jira.calls, [
    ["read", "list", "ENG-1"],
    ["write", "move", "ENG-1", "31"],
  ]);
  assert.equal(tickets.issues["ENG-1"].status.name, "In Review");
  assert.deepEqual(tickets.assigned, ["ENG-1"]);
});

test("syncTickets moves a ticket back when its PR returns to draft", async () => {
  const jira = fakeJira([{ id: "21", name: "In Progress" }]);
  const { tickets } = await runSync(jira, {
    prs: [authored("ENG-1", "OPEN", true)],
    tickets: {
      assigned: ["ENG-1"],
      issues: { "ENG-1": mineIssue("ENG-1", "In Review") },
    },
  });
  assert.equal(tickets.issues["ENG-1"].status.name, "In Progress");
});

test("syncTickets drops a ticket moved to a done status from the assigned ones", async () => {
  const { tickets } = await runSync(
    fakeJira([{ id: "41", name: "Done", category: "done" }]),
    { prs: [authored("ENG-1", "MERGED")] },
  );
  assert.deepEqual(tickets.assigned, []);
});

test("syncTickets logs a move that fails or has no match and keeps the ticket as it was", async () => {
  const failing = await runSync(
    fakeJira([{ id: "31", name: "In Review" }], Error("boom")),
  );
  assert.equal(failing.tickets.issues["ENG-1"].status.name, "In Progress");
  assert.deepEqual(failing.lines, ["tickets.move error"]);
  const unmatched = await runSync(fakeJira([{ id: "41", name: "Done" }]));
  assert.deepEqual(unmatched.lines, [
    "tickets.move skipped=no-match target=ready",
  ]);
});

test("syncTickets leaves alone tickets already in place, held by others or without a PR", async () => {
  const jira = fakeJira([{ id: "41", name: "Done" }]);
  await runSync(jira, {
    prs: [authored("ENG-1", "OPEN"), authored("ENG-8", "OPEN", true)],
    tickets: {
      assigned: ["ENG-1", "ENG-8", "ENG-9"],
      issues: {
        "ENG-1": mineIssue("ENG-1", "Code Review"),
        "ENG-8": { key: "ENG-8", status: { name: "To Do" } },
        "ENG-9": mineIssue("ENG-9", "To Do"),
      },
    },
  });
  assert.deepEqual(jira.calls, []);
});

test("syncTickets leaves a ticket edited after its PRs last changed", async () => {
  const jira = fakeJira([{ id: "31", name: "In Review" }]);
  await runSync(jira, {
    tickets: {
      assigned: ["ENG-1"],
      issues: {
        "ENG-1": mineIssue("ENG-1", "QA", "2026-12-11T11:30:00.000+0100"),
      },
    },
  });
  assert.deepEqual(jira.calls, []);
});

test("syncTickets stops when another window takes the lease", async () => {
  const jira = fakeJira([{ id: "31", name: "In Review" }]);
  await runSync(jira, { holdsLease: () => false });
  assert.deepEqual(jira.calls, []);
});

test("pickTransition matches whole words only", () => {
  const t = (name) => ({ id: name, name });
  assert.equal(
    pickTransition([t("Abandoned"), t("Done")], ["done"]).name,
    "Done",
  );
  assert.equal(
    pickTransition([t("Deployed"), t("Ready to Deploy 🚀")], ["deploy"]).name,
    "Ready to Deploy 🚀",
  );
});

test("pickTransition falls through to the next pattern when one is ambiguous", () => {
  const t = (name) => ({ id: name, name });
  assert.equal(
    pickTransition(
      [t("Ready to Deploy"), t("Deploy now"), t("Done")],
      ["deploy", "done"],
    ).name,
    "Done",
  );
});

test("syncPatterns ignores patterns that are not text", () => {
  assert.deepEqual(syncPatterns({ ready: [1, "", "Review"] }, "ENG-1").ready, [
    "Review",
  ]);
  assert.deepEqual(syncPatterns({ ready: 1 }, "ENG-1").ready, []);
});

test("sourcesDue brings the other source along on a scheduled refresh with sync on", () => {
  const ok = { github: {}, tickets: {} };
  const only = { github: true, tickets: false };
  assert.deepEqual(sourcesDue(ok, only, true), { github: true, tickets: true });
  assert.deepEqual(sourcesDue(ok, only, false), only);
  const limited = { github: {}, tickets: { error: "Jira rate limited" } };
  assert.deepEqual(sourcesDue(limited, only, true), only);
});

test("sourcesDue does not bring the other source along on an error retry", () => {
  const failing = { github: {}, tickets: { error: "Jira unauthorized" } };
  const retry = { github: false, tickets: true };
  assert.deepEqual(sourcesDue(failing, retry, true), retry);
});

test("canMoveTickets needs both sources fetched and fine in the same round", () => {
  const snapshot = { github: { login: "me" }, tickets: {} };
  const both = { github: true, tickets: true };
  assert.equal(canMoveTickets(snapshot, both), true);
  assert.equal(canMoveTickets(snapshot, { ...both, tickets: false }), false);
  assert.equal(
    canMoveTickets({ ...snapshot, tickets: { error: "x" } }, both),
    false,
  );
});

test("mergedSpaces closes idle hidden spaces whose branch had my PR merged", () => {
  const pr = (id, branch, state, login = "me") => ({
    id,
    headRefName: branch,
    headRepository: { nameWithOwner: "acme/api" },
    state,
    author: { login },
  });
  const prs = [
    pr("1", "done", "MERGED"),
    pr("2", "shown", "MERGED"),
    pr("3", "busy", "MERGED"),
    pr("4", "reopened", "MERGED"),
    pr("5", "reopened", "OPEN"),
    pr("6", "theirs", "MERGED", "other"),
    pr("7", "handled", "MERGED"),
  ];
  const branches = ["done", "shown", "busy", "reopened", "theirs", "handled"];
  const workspaces = branches.map((b) => ({
    space: b,
    repository: "ACME/api",
    branch: b,
  }));
  const spaces = branches.map((b) => ({
    id: b,
    active: b === "shown",
    status: b === "busy" ? "working" : "idle",
  }));
  assert.deepEqual(mergedSpaces(prs, "Me", workspaces, spaces, { 7: true }), [
    { space: "done", pr: "1" },
  ]);
});
