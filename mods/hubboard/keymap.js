// One table drives both key dispatch and the help dialog.
export const KEYS = [
  {
    keys: ["h", "j", "k", "l"],
    action: "move",
    help: "Move between cards; in the panel, j / k move between comments",
  },
  {
    keys: ["0", "$"],
    action: "line",
    help: "First / last card in the row of this section",
  },
  {
    keys: ["gg", "shift-g"],
    action: "edge",
    help: "Top / bottom of the column, across sections",
  },
  { keys: ["[", "]"], action: "section", help: "Previous / next section" },
  {
    keys: ["ctrl-d", "ctrl-u"],
    action: "page",
    help: "Scroll the open ticket half a page down / up",
  },
  {
    keys: ["o"],
    action: "open",
    help: "Open the card in the panel; in the panel, open the selected comment",
  },
  {
    keys: ["x"],
    action: "seen",
    help: "Mark a review seen: it waits for you again only when something new happens. In the panel, marks only the selected comment",
  },
  {
    keys: ["shift-x"],
    action: "ignore",
    help: "Ignore a review for good, or stop ignoring it",
  },
  {
    keys: ["shift-o"],
    action: "browser",
    help: "Open in the browser: the PR, or the ticket when there is none",
  },
  {
    keys: ["gs"],
    action: "space",
    help: "Go to the card's workspace, or create one",
  },
  { keys: ["gp"], action: "browserPR", help: "Open the PR in the browser" },
  {
    keys: ["gt"],
    action: "browserTicket",
    help: "Open the ticket in the browser",
  },
  {
    keys: ["y"],
    action: "yank",
    help: "Copy the PR's URL, or the ticket's when there is none",
  },
  { keys: ["shift-y"], action: "yankTicket", help: "Copy the ticket's URL" },
  {
    keys: ["tab"],
    action: "detailTab",
    help: "Switch the panel between the PR and its ticket",
  },
  {
    keys: ["enter"],
    action: "enter",
    help: "Open the card, or clear a finished search",
  },
  {
    keys: ["f"],
    action: "hints",
    help: "Label everything clickable; type a label to click it",
  },
  {
    keys: ["a"],
    action: "attention",
    help: "Toggle the Needs attention filter",
  },
  {
    keys: ["m"],
    action: "layout",
    help: "Switch between the sectioned and merged layout",
  },
  { keys: ["/"], action: "search", help: "Search" },
  { keys: ["n", "shift-n"], action: "match", help: "Next / previous match" },
  { keys: [":"], action: "cmdline", help: "Command line" },
  { keys: ["r"], action: "sync", help: "Sync now" },
  { keys: ["?"], action: "help", help: "Show this help" },
  {
    keys: ["escape"],
    action: "escape",
    help: "Close hints, search or the details panel",
  },
];
const COMMANDS = [
  { names: ["q", "q!"], action: "quit", help: "Leave the board" },
  { names: ["noh"], action: "noh", help: "Clear the search highlight" },
  { names: ["sync"], action: "sync", help: "Sync now" },
  { names: ["syncPause"], action: "syncPause", help: "Pause automatic syncs" },
  {
    names: ["syncResume"],
    action: "syncResume",
    help: "Resume automatic syncs",
  },
  { names: ["help"], action: "help", help: "Show this help" },
];
export const COMMAND_NAMES = COMMANDS.flatMap((c) => c.names);
export const COMMAND_HELP = new Map(
  COMMANDS.flatMap((c) => c.names.map((n) => [n, c.help])),
);
export const KEY_ACTION = new Map(
  KEYS.flatMap((b) => (b.action ? b.keys.map((k) => [k, b.action]) : [])),
);
export const COMMAND_ACTION = new Map(
  COMMANDS.flatMap((c) => c.names.map((n) => [n, c.action])),
);
export const HELP_GROUPS = [
  {
    name: "board",
    rows: KEYS.map((b) => ({
      keys: b.keys.map(keyLabel).join(", "),
      help: b.help,
    })),
  },
  {
    name: "commands",
    rows: COMMANDS.map((c) => ({
      keys: c.names.map((n) => ":" + n).join(", "),
      help: c.help,
      search: c.names.join(" "),
    })),
  },
];
export const HINT_KEYS = "asdfjklgh";
function hintLabels(count) {
  const keys = [...HINT_KEYS];
  if (count <= keys.length) return keys.slice(0, count);
  return keys.flatMap((a) => keys.map((b) => a + b)).slice(0, count);
}
function keyLabel(k) {
  return k
    .split("-")
    .map(
      (part) =>
        ({ escape: "Esc", enter: "Enter", shift: "Shift", ctrl: "Ctrl" })[
          part
        ] ?? (part.length === 1 ? part : part),
    )
    .join("-")
    .replace(/^Shift-(\w)$/, (_m, c) => c.toUpperCase());
}

export { hintLabels };
