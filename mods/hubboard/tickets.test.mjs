import test from "node:test";
import assert from "node:assert/strict";
import { ticketSystem } from "./tickets.js";

test("ticketSystem picks the configured provider", () => {
  assert.equal(ticketSystem({}), undefined);
  assert.equal(ticketSystem({ tickets: { provider: "nope" } }), undefined);
  const jira = ticketSystem({
    tickets: { provider: "jira", site: "acme.atlassian.net" },
  });
  assert.equal(jira.name, "Jira");
  assert.equal(jira.url("SHOP-1"), "https://acme.atlassian.net/browse/SHOP-1");
  assert.equal(
    jira.commentUrl("SHOP-1", "7"),
    "https://acme.atlassian.net/browse/SHOP-1?focusedCommentId=7",
  );
});
