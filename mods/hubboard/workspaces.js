import { ticketKeys } from "./model.js";

export function placeKey(on, cwd) {
  return JSON.stringify([on, cwd]);
}

export function workspacePlace(space, panes) {
  const tabs = new Set((space.tabs ?? []).map((t) => t.id));
  const pane = panes.find((p) => tabs.has(p.tab) && p.cwd);
  return {
    on: space.machine ?? null,
    cwd: pane?.cwd || space.folder,
    branch: pane ? pane.branch : space.branch,
  };
}

export function localWorkspaces(spaces, panes, repositories) {
  return spaces.flatMap((s) => {
    const { on, cwd, branch } = workspacePlace(s, panes);
    const repository = repositories.get(placeKey(on, cwd))?.repository;
    if (!branch || !repository) return [];
    const key = JSON.stringify([on, repository, branch]);
    return [{ key, space: s.id, repository, branch, cwd, on }];
  });
}

export function withTickets(workspaces) {
  return workspaces.map((w) => ({
    ...w,
    ticket: w.ticket || ticketKeys(w.branch)[0] || null,
  }));
}
