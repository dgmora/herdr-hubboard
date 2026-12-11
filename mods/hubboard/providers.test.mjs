import test from "node:test";
import assert from "node:assert/strict";
import {
  activity,
  discoverGitHub,
  jiraQuery,
  lookupWorktrees,
} from "./providers.js";
import { classifyAuthor } from "./model.js";

const config = { orgs: ["work-org"], cwd: "/work", excludedLogin: "personal" };
const viewer = {
  viewer: { login: "work-user" },
  org0: { viewerIsAMember: true },
  rateLimit: { cost: 1, remaining: 4900 },
};
const response = (data) => ({ code: 0, stdout: JSON.stringify({ data }) });
const empty = { nodes: [], pageInfo: { hasNextPage: false }, issueCount: 0 };
const pr = {
  id: "P1",
  number: 1,
  title: "SHOP-1 Test",
  url: "https://github.com/work-org/api/pull/1",
  state: "OPEN",
  author: { login: "work-user" },
  repository: { nameWithOwner: "work-org/api" },
  headRepository: { nameWithOwner: "work-org/api" },
  headRefName: "topic",
  mergeable: "MERGEABLE",
  mergeStateStatus: "BLOCKED",
  reviewDecision: "CHANGES_REQUESTED",
  reviewRequests: {
    nodes: [{ requestedReviewer: { login: "alice" } }],
    pageInfo: { hasNextPage: false },
  },
  latestOpinionatedReviews: {
    nodes: [{ author: { login: "alice" }, state: "CHANGES_REQUESTED" }],
    pageInfo: { hasNextPage: false },
  },
  statusCheckRollup: { state: "FAILURE" },
};
const query = (args) => args.find((a) => a.startsWith("query=")).slice(6);

test("work login, aliased discovery and required-check hydration", async () => {
  const calls = [];
  const exec = async (cmd, args, options) => {
    calls.push(query(args));
    assert.equal(cmd, "gh");
    assert.equal(options.cwd, config.cwd);
    const q = query(args);
    if (q.includes("p0:node"))
      return response({
        ...viewer,
        p0: {
          statusCheckRollup: {
            contexts: {
              nodes: [
                {
                  name: "test",
                  isRequired: true,
                  status: "COMPLETED",
                  conclusion: "FAILURE",
                },
              ],
              pageInfo: { hasNextPage: false },
            },
          },
        },
      });
    if (q.includes("authored:search"))
      return response({
        ...viewer,
        authored: { ...empty, nodes: [pr], issueCount: 1 },
        reviewing: empty,
        requested: empty,
        merged: empty,
      });
    return response(viewer);
  };
  const result = await discoverGitHub(exec, config);
  assert.equal(calls.length, 4);
  assert.ok(calls[3].includes("d0:node") && calls[3].includes("reviewThreads"));
  assert.ok(
    calls[1].includes("author:work-user") &&
      calls[1].includes("review-involves:work-user") &&
      calls[1].includes("is:merged"),
  );
  assert.equal(classifyAuthor(result.prs[0]).column, "Needs me");
});

test("reject personal token before discovering any work data", async () => {
  let calls = 0;
  await assert.rejects(
    discoverGitHub(async () => {
      calls++;
      return response({ ...viewer, viewer: { login: "personal" } });
    }, config),
    /Unexpected GitHub work identity/,
  );
  assert.equal(calls, 1);
});

test("searches every listed organization, or all of GitHub without one", async () => {
  const searched = async (orgs) => {
    const queries = [];
    await discoverGitHub(
      async (_cmd, args) => {
        queries.push(query(args));
        return response({
          viewer: viewer.viewer,
          org0: { viewerIsAMember: true },
          org1: { viewerIsAMember: true },
          authored: empty,
          reviewing: empty,
          requested: empty,
          merged: empty,
        });
      },
      { ...config, orgs },
    );
    return queries[1];
  };
  const both = await searched(["work-org", "other-org"]);
  assert.ok(both.includes("org:work-org org:other-org author:work-user"));
  assert.ok(both.includes("teams1:organization"));
  const none = await searched([]);
  assert.ok(!none.includes("org:") && !none.includes("organization("));
});

test("search pagination and direct reconciliation", async () => {
  const queries = [];
  const clean = { ...pr, statusCheckRollup: { state: "SUCCESS" } };
  const exec = async (_cmd, args) => {
    const q = query(args);
    queries.push(q);
    if (q.includes("missing:nodes"))
      return response({ ...viewer, missing: [clean] });
    if (q.includes("after:")) return response({ ...viewer, authored: empty });
    return response({
      ...viewer,
      authored: {
        nodes: [],
        pageInfo: { hasNextPage: true, endCursor: "cursor" },
        issueCount: 1,
      },
      reviewing: empty,
      requested: empty,
      merged: empty,
    });
  };
  const result = await discoverGitHub(exec, config, "work-user", [clean]);
  assert.equal(result.prs[0].id, "P1");
  assert.equal(queries.length, 4);
  assert.ok(queries[1].includes('after:"cursor"'));
});

test("activity keeps human discussion, bot reviews, mentions and my latest request", () => {
  const human = (login) => ({ __typename: "User", login });
  const a = activity(
    {
      timelineItems: {
        nodes: [
          {
            __typename: "ReviewRequestedEvent",
            createdAt: "t1",
            requestedReviewer: { slug: "testers" },
          },
          {
            __typename: "ReviewRequestedEvent",
            createdAt: "t2",
            requestedReviewer: { slug: "others" },
          },
          {
            __typename: "IssueComment",
            author: { __typename: "Bot", login: "ci" },
            createdAt: "t3",
            body: "coverage",
            url: "u",
          },
          {
            __typename: "PullRequestReview",
            author: human("Alice"),
            submittedAt: "t4",
            state: "PENDING",
            body: "",
            url: "u",
          },
          {
            __typename: "IssueComment",
            author: human("Alice"),
            createdAt: "t5",
            body: "cc @work-org/testers",
            url: "u",
          },
          {
            __typename: "IssueComment",
            author: human("Bob"),
            createdAt: "t6",
            body: "@Work-User-2 and @work-user!",
            url: "u",
          },
          {
            __typename: "PullRequestReview",
            author: { __typename: "Bot", login: "github-actions" },
            submittedAt: "t7",
            state: "COMMENTED",
            body: "changes required",
            url: "u",
          },
        ],
      },
      reviewThreads: {
        nodes: [
          {
            isResolved: true,
            isOutdated: false,
            path: "a",
            comments: {
              nodes: [
                { author: human("bob"), createdAt: "t1", body: "x", url: "u" },
              ],
            },
          },
          {
            isResolved: false,
            isOutdated: true,
            path: "b",
            comments: {
              nodes: [
                { author: human("bob"), createdAt: "t1", body: "x", url: "u" },
              ],
            },
          },
          {
            isResolved: false,
            isOutdated: false,
            path: "c",
            comments: {
              nodes: [
                {
                  author: { __typename: "Bot", login: "github-actions" },
                  createdAt: "t1",
                  body: "x",
                  url: "u",
                },
              ],
            },
          },
        ],
      },
    },
    "work-user",
    ["work-org"],
    ["testers"],
  );
  assert.equal(a.requestedAt, "t1");
  assert.deepEqual(
    a.global.map((e) => e.who + ":" + e.mentions),
    ["alice:true", "bob:true", "github-actions:false"],
  );
  assert.deepEqual(
    a.threads.map((t) => t.path),
    ["c"],
  );
});

test("a review whose threads are outdated or answered by me is handled", () => {
  const bot = { __typename: "Bot", login: "github-actions" };
  const me = { __typename: "User", login: "work-user" };
  const comment = (author, review) => ({
    author,
    createdAt: "t1",
    body: "x",
    url: "u",
    pullRequestReview: { id: review },
  });
  const thread = (isOutdated, ...nodes) => ({
    isResolved: false,
    isOutdated,
    path: "p",
    comments: { nodes },
  });
  const review = {
    __typename: "PullRequestReview",
    id: "r1",
    author: bot,
    submittedAt: "t1",
    state: "COMMENTED",
    body: "summary",
    url: "u",
    comments: { totalCount: 2 },
  };
  const threads = [
    thread(true, comment(bot, "r1")),
    thread(false, comment(bot, "r1"), comment(me, "r2")),
  ];
  const global = (nodes) =>
    activity(
      { timelineItems: { nodes: [review] }, reviewThreads: { nodes } },
      "work-user",
      ["work-org"],
      [],
    ).global;
  assert.deepEqual(global(threads), []);
  assert.equal(
    global([...threads, thread(false, comment(bot, "r1"))]).length,
    1,
  );
});

test("supplemental worktree lookup deduplicates separate local clones", async () => {
  let calls = 0;
  const exec = async (_cmd, args) => {
    calls++;
    const q = query(args);
    assert.ok(q.includes("r0:repository"));
    assert.ok(!q.includes("r1:repository"));
    return response({
      ...viewer,
      r0: {
        pullRequests: {
          nodes: [{ ...pr, state: "MERGED" }],
          pageInfo: { hasNextPage: false },
        },
      },
    });
  };
  const result = await lookupWorktrees(exec, config, "work-user", [
    { key: "clone1", repository: "work-org/api", branch: "topic" },
    { key: "clone2", repository: "work-org/api", branch: "topic" },
  ]);
  assert.equal(calls, 1);
  assert.equal(result.clone1.url, pr.url);
  assert.equal(result.clone2.status, "Merged");
});

test("Jira cursor pagination", async () => {
  const calls = [];
  const exec = async (_cmd, args) => {
    calls.push(args);
    const second = args.includes("--after");
    return {
      code: 0,
      stdout: JSON.stringify({
        data: {
          issues: [
            {
              key: second ? "SHOP-2" : "SHOP-1",
              summary: "ticket",
              status: { name: "To Do" },
            },
          ],
        },
        pageInfo: { hasNextPage: !second, nextCursor: second ? null : "next" },
      }),
    };
  };
  const issues = await jiraQuery(exec, "site.example");
  assert.equal(calls.length, 2);
  assert.deepEqual(
    issues.map((i) => i.key),
    ["SHOP-1", "SHOP-2"],
  );
});

test("jiraQuery marks my tickets, even when they are also my epic's children", async () => {
  const issue = (key, extra) => ({ key, summary: "t", ...extra });
  const exec = async (_cmd, args) => {
    const jql = args[args.indexOf("--jql") + 1];
    const issues = jql.startsWith("parent in")
      ? [
          issue("SHOP-9", { status: { name: "To Do" } }),
          issue("SHOP-10", { status: { name: "To Do" } }),
        ]
      : [
          issue("SHOP-1", {
            issuetype: { name: "Epic" },
            assignee: { displayName: "Me" },
            status: {
              name: "In Progress",
              statusCategory: { key: "indeterminate" },
            },
          }),
          issue("SHOP-9", {
            assignee: { displayName: "Me" },
            status: { name: "To Do" },
          }),
        ];
    return { code: 0, stdout: JSON.stringify({ data: { issues } }) };
  };
  const issues = await jiraQuery(exec, "site.example");
  assert.deepEqual(
    issues.map((i) => [i.key, !!i.assignedToMe]),
    [
      ["SHOP-9", true],
      ["SHOP-10", false],
    ],
  );
});

test("viaShell wraps local commands in a login shell", async () => {
  const { viaShell } = await import("./providers.js");
  assert.deepEqual(viaShell(undefined, "gh", ["pr"], {}), ["gh", ["pr"], {}]);
  assert.deepEqual(viaShell("/bin/zsh", "gh", ["pr"], { on: "m" }), [
    "gh",
    ["pr"],
    { on: "m" },
  ]);
  assert.deepEqual(viaShell("fish", "twg", ["a"], {})[1], [
    "-lc",
    "exec $argv",
    "twg",
    "a",
  ]);
  assert.deepEqual(viaShell("/bin/zsh", "gh", ["a b"], {})[1], [
    "-lc",
    'exec "$@"',
    "sh",
    "gh",
    "a b",
  ]);
});

test("withRetries retries timeouts and network errors up to three times", async () => {
  const { withRetries } = await import("./providers.js");
  const run = (results) => {
    let calls = 0;
    const exec = withRetries(
      async () => {
        const r = results[calls++];
        if (r instanceof Error) throw r;
        return r;
      },
      async () => {},
    );
    return exec().then(
      (r) => [r.code, calls],
      (e) => [e.message, calls],
    );
  };
  const timeout = { code: 1, stderr: "request timed out" };
  assert.deepEqual(
    await run([timeout, Error("connection reset"), { code: 0 }]),
    [0, 3],
  );
  assert.deepEqual(await run([timeout, timeout, timeout, timeout]), [1, 4]);
  assert.deepEqual(
    await run([{ code: 1, stderr: "no pull requests found" }]),
    [1, 1],
  );
  assert.deepEqual(await run([{ code: 3, stderr: "partial" }]), [3, 1]);
  assert.deepEqual(await run([{ code: 1, stderr: "HTTP 429" }]), [1, 1]);
  assert.deepEqual(await run([Error("boom")]), ["boom", 1]);
  assert.deepEqual(
    await run([
      { code: 1, stderr: "Could not resolve to a Repository with the name" },
    ]),
    [1, 1],
  );
});

test("jiraTransitions reads the status category as a name, a key or an object", async () => {
  const { jiraTransitions } = await import("./providers.js");
  const transitions = [
    { id: "1", toName: "Done", category: "Done" },
    { id: "2", toName: "Closed", category: "done" },
    { id: "3", toName: "Review", category: { key: "indeterminate" } },
  ];
  const exec = async () => ({
    code: 0,
    stdout: JSON.stringify({ data: { transitions } }),
  });
  assert.deepEqual(
    (await jiraTransitions(exec, "site", "ENG-1")).map((t) => t.category),
    ["done", "done", "indeterminate"],
  );
});
