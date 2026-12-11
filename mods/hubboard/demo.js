// Made-up data for screenshots and for trying the board without credentials.

const ago = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
const user = (login) => ({ login });
let n = 0;
function pr(fields) {
  n++;
  return {
    id: "demo-pr-" + n,
    number: 400 + n * 7,
    url: "https://github.com/" + fields.repo + "/pull/" + (400 + n * 7),
    state: "OPEN",
    isDraft: false,
    author: user("sam"),
    repository: { nameWithOwner: fields.repo },
    reviewRequests: { nodes: [], pageInfo: { hasNextPage: false } },
    latestOpinionatedReviews: { nodes: [], pageInfo: { hasNextPage: false } },
    checks: [{ name: "test", isRequired: true, conclusion: "SUCCESS" }],
    updatedAt: ago(2),
    ...fields,
  };
}
const asked = (...logins) => ({
  nodes: logins.map((l) => ({ requestedReviewer: user(l) })),
  pageInfo: { hasNextPage: false },
});
const said = (who, hours, text) => ({
  who,
  at: ago(hours),
  text,
  url: "https://github.com/acme",
  mentions: false,
});

function issue(key, summary, status, category, extra = {}) {
  return {
    key,
    summary,
    status: { name: status, statusCategory: { key: category } },
    issuetype: { name: "Story" },
    created: ago(24 * (10 + key.length)),
    assignee: { displayName: "Sam" },
    description: extra.description ?? "",
    comment: { total: 0, comments: [] },
    ...extra,
  };
}

export function demoSnapshot(scope) {
  n = 0;
  const prs = [
    pr({
      repo: "acme/storefront",
      title: "SHOP-142 Show delivery estimates at checkout",
      headRefName: "feature/SHOP-142/delivery-estimates",
      createdAt: ago(50),
      reviewDecision: "CHANGES_REQUESTED",
      latestOpinionatedReviews: {
        nodes: [{ author: user("priya"), state: "CHANGES_REQUESTED" }],
        pageInfo: { hasNextPage: false },
      },
      activity: {
        global: [said("priya", 3, "Can we cache the carrier lookup?")],
        threads: [],
      },
    }),
    pr({
      repo: "acme/payments",
      title: "SHOP-151 Retry declined card payments once",
      headRefName: "fix/SHOP-151/retry-declines",
      createdAt: ago(30),
      reviewDecision: "APPROVED",
      mergeable: "MERGEABLE",
      mergeStateStatus: "CLEAN",
    }),
    pr({
      repo: "acme/storefront",
      title: "SHOP-160 Lazy-load product images",
      headRefName: "feature/SHOP-160/lazy-images",
      createdAt: ago(8),
      reviewDecision: "REVIEW_REQUIRED",
      reviewRequests: asked("lee"),
    }),
    pr({
      repo: "acme/mobile",
      title: "Upgrade the navigation library",
      headRefName: "chore/nav-upgrade",
      createdAt: ago(4),
      isDraft: true,
    }),
    pr({
      repo: "acme/storefront",
      title: "SHOP-133 Remember the last used address",
      headRefName: "feature/SHOP-133/last-address",
      state: "MERGED",
      createdAt: ago(120),
      mergedAt: ago(20),
    }),
    pr({
      repo: "acme/payments",
      title: "Add refunds to the admin export",
      author: user("priya"),
      createdAt: ago(26),
      reviewDecision: "REVIEW_REQUIRED",
      reviewRequests: asked("sam"),
    }),
    pr({
      repo: "acme/mobile",
      title: "Dark mode for the order history",
      author: user("lee"),
      createdAt: ago(70),
      reviewDecision: "REVIEW_REQUIRED",
      reviewRequests: asked("sam"),
      viewerLatestReview: { state: "COMMENTED", submittedAt: ago(40) },
    }),
    pr({
      repo: "acme/storefront",
      title: "Split the search service into its own module",
      author: user("noor"),
      createdAt: ago(100),
      reviewDecision: "CHANGES_REQUESTED",
      viewerLatestReview: {
        state: "CHANGES_REQUESTED",
        submittedAt: ago(30),
      },
      latestOpinionatedReviews: {
        nodes: [{ author: user("sam"), state: "CHANGES_REQUESTED" }],
        pageInfo: { hasNextPage: false },
      },
    }),
  ];
  const issues = [
    issue(
      "SHOP-142",
      "Show delivery estimates at checkout",
      "In Progress",
      "indeterminate",
    ),
    issue(
      "SHOP-151",
      "Retry declined card payments once",
      "In Review",
      "indeterminate",
    ),
    issue("SHOP-160", "Lazy-load product images", "In Review", "indeterminate"),
    issue("SHOP-171", "Gift messages on orders", "To Do", "new", {
      description:
        "Let shoppers add a short **gift message** that prints on the packing slip.",
    }),
    issue("SHOP-174", "Wishlist sharing links", "To Do", "new"),
    issue(
      "SHOP-168",
      "Checkout fails for postcodes with spaces",
      "To Do",
      "new",
      {
        assignee: null,
      },
    ),
  ];
  return {
    scope,
    github: {
      login: "sam",
      teams: [],
      prs,
      lastAttempt: Date.now(),
      lastSuccess: Date.now(),
      error: null,
    },
    tickets: {
      assigned: issues.map((i) => i.key),
      issues: Object.fromEntries(issues.map((i) => [i.key, i])),
      lastAttempt: Date.now(),
      lastSuccess: Date.now(),
      error: null,
    },
    workspacePrs: {},
    workspaceTickets: {},
    refreshHandled: 0,
    metrics: { githubCalls: 0, ticketCalls: 0, checked: Date.now() },
  };
}
