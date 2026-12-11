import { test } from "node:test";
import assert from "node:assert/strict";
import { localWorkspaces, withTickets, placeKey } from "./workspaces.js";

const repos = new Map([
  [placeKey(null, "/src/api"), { repository: "acme/api" }],
  [placeKey(null, "/src/web"), { repository: "acme/web" }],
]);

test("localWorkspaces uses the first terminal's folder and branch", () => {
  const spaces = [
    { id: "s1", folder: "/src/web", branch: "main", tabs: [{ id: "t1" }] },
  ];
  const panes = [{ tab: "t1", cwd: "/src/api", branch: "fix-login" }];
  assert.deepEqual(localWorkspaces(spaces, panes, repos), [
    {
      key: JSON.stringify([null, "acme/api", "fix-login"]),
      space: "s1",
      repository: "acme/api",
      branch: "fix-login",
      cwd: "/src/api",
      on: null,
    },
  ]);
});

test("localWorkspaces falls back to the space folder and skips unknown repos", () => {
  const spaces = [
    { id: "s1", folder: "/src/web", branch: "main", tabs: [] },
    { id: "s2", folder: "/tmp", branch: "main", tabs: [] },
  ];
  assert.deepEqual(
    localWorkspaces(spaces, [], repos).map((w) => [w.space, w.repository]),
    [["s1", "acme/web"]],
  );
});

test("withTickets reads a key from any branch shape and keeps a published one", () => {
  const keys = withTickets([
    { branch: "shop-12-fix" },
    { branch: "feature/SHOP-34/title" },
    { branch: "no-ticket" },
    { branch: "x", ticket: "OPS-1" },
  ]).map((w) => w.ticket);
  assert.deepEqual(keys, ["SHOP-12", "SHOP-34", null, "OPS-1"]);
});
