import test from "node:test";
import assert from "node:assert/strict";
import {
  createLogger,
  operationFor,
  failureKind,
  renderSteps,
} from "./logging.js";

test("one log line per request, batched locally without secrets or payloads", async () => {
  const writes = [];
  const log = createLogger(async (cmd, args) => {
    writes.push({ cmd, args });
    return { code: 0 };
  }, "/config");
  const request = log.instrument(async () => ({
    code: 1,
    stderr: "HTTP 403: secret-token and private payload",
    stdout: "private response",
  }));
  await request(
    "fish",
    ["api", "graphql", "query=authored:search secret-query"],
    {},
  );
  await request("twg", ["jira", "workitem", "query", "secret-JQL"], {});
  await log.flush();
  assert.equal(writes.length, 1);
  const lines = writes[0].args.slice(4);
  assert.equal(lines.length, 2);
  assert.match(
    lines[0],
    /github.search duration_ms=\d+ exit=1 http=403 reason=permission/,
  );
  assert.match(lines[1], /jira.search/);
  assert.doesNotMatch(lines.join(" "), /secret|private/);
});

test("GraphQL failure with zero exit and failed spawn are visible", async () => {
  const lines = [];
  const log = createLogger(async (_cmd, args) => {
    lines.push(...args.slice(4));
    return { code: 0 };
  }, "/config");
  const exec = log.instrument(async () => ({
    code: 0,
    stdout: JSON.stringify({
      errors: [
        {
          message:
            "Field 'bogusField' doesn't exist on type 'PullRequest' private",
        },
      ],
    }),
  }));
  await exec("fish", ["graphql", "query=pr:node"]);
  await assert.rejects(
    log.instrument(async () => {
      throw Error("timed out secret");
    })("fish", ["graphql"]),
    /timed out/,
  );
  await log.flush();
  assert.match(lines[0], /graphql-unknown-field:bogusField/);
  assert.match(lines[1], /error=timeout/);
  assert.doesNotMatch(lines.join(" "), /secret|private/);
  assert.equal(
    failureKind("Unexpected GitHub work identity"),
    "identity-mismatch",
  );
  assert.equal(failureKind(new Error("interrupted")), "interrupted");
});

test("failed local log append does not interrupt work", async () => {
  let attempts = 0;
  const log = createLogger(
    async () => ({ code: ++attempts === 1 ? 1 : 0 }),
    "/config",
  );
  log.record("sync done");
  await log.flush();
  await log.flush();
  await log.flush();
  assert.equal(attempts, 2);
});

test("render steps add up per step, folding columns together", () => {
  const steps = [
    { phase: "cards", at: 102 },
    { phase: "groups", at: 110 },
    { phase: "column:To do", at: 111 },
    { phase: "column:Done", at: 131 },
    { phase: "detail", at: 150 },
  ];
  assert.equal(
    renderSteps(100, steps, 155),
    "start:2 cards:8 groups:1 columns:39 detail:5",
  );
});

test("operationFor tells listing ticket moves from making one", () => {
  const args = ["jira", "workitem", "transition", "--id", "ENG-1"];
  assert.equal(operationFor("twg", args), "jira.transitions");
  assert.equal(
    operationFor("twg", [...args, "--transition-id", "31"]),
    "jira.move",
  );
  assert.equal(
    failureKind(Error("Jira transition needs fields")),
    "needs-fields",
  );
});
