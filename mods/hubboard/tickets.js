// Ticket systems the board can read. Each adapter normalizes issues to
// { key, summary, status: { name, statusCategory: { key } }, created, description, comment }.

import { jiraQuery, jiraBulk, ISSUE_FIELDS } from "./providers.js";
import { jiraBadge } from "./model.js";

const ADAPTERS = {
  jira: (c) => ({
    name: "Jira",
    assigned: (exec) => jiraQuery(exec, c.site),
    lookup: (exec, keys, full) =>
      jiraBulk(exec, c.site, keys, full ? ISSUE_FIELDS : undefined),
    badge: jiraBadge,
    url: (key) => "https://" + c.site + "/browse/" + key,
    commentUrl: (key, id) =>
      "https://" + c.site + "/browse/" + key + "?focusedCommentId=" + id,
  }),
};

export function ticketSystem(config) {
  const c = config?.tickets;
  return c && ADAPTERS[c.provider]?.(c);
}
