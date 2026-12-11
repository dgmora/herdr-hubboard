import { View, div, svg, image } from "gpui-kit";
import {
  h_flex,
  v_flex,
  InputState,
  Input,
  ScrollHandle,
  TextView,
  Popup,
} from "gpui-base";
import {
  exec,
  openOverlay,
  shared,
  setShared,
  theme,
  run,
  spaces,
  layout,
  appHome,
  agents,
  checking,
  focused,
  settings,
  panes,
  keys,
  window,
} from "herdr";
import {
  age,
  fuzzyFilter,
  prKeys,
  ticketOnlyColumn,
  eventId,
  workCards,
  openCommand,
  bindingLabel,
} from "./model.js";
import { ticketSystem } from "./tickets.js";
import {
  workspaceDemands,
  REFRESH,
  CONFIG,
  LEASE,
  SEEN,
  SEEN_EVENTS,
  IGNORED,
  visibleSnapshot,
  findNode,
  boardCards,
  attentionCount,
  ATTENTION,
  boardShown,
  showBoard,
  PAUSED,
} from "./sync.js";

const AGENT_PICK = "agents.pick";
// One table drives both key dispatch and the help dialog.
const KEYS = [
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
const COMMAND_NAMES = COMMANDS.flatMap((c) => c.names);
const COMMAND_HELP = new Map(
  COMMANDS.flatMap((c) => c.names.map((n) => [n, c.help])),
);
const KEY_ACTION = new Map(
  KEYS.flatMap((b) => (b.action ? b.keys.map((k) => [k, b.action]) : [])),
);
const COMMAND_ACTION = new Map(
  COMMANDS.flatMap((c) => c.names.map((n) => [n, c.action])),
);
const HELP_GROUPS = [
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
const HINT_KEYS = "asdfjklgh";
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
const AUTHORS = [
  "In progress",
  "Needs me",
  "Waiting",
  "Ready to merge",
  "Done",
  "Blocked / unknown",
];
const CARD_GAP = 8;
const STACKED_UNDER = {
  Done: "Ready to merge",
  Reported: "To do",
  Ignored: "Waiting",
};
const REVIEWERS = [
  "To review",
  "To re-review",
  "Waiting on author",
  "Ignored",
  "Reviewed",
  "Unknown",
];
const WORK = ["To do", "Reported", ...AUTHORS];
const MERGED = WORK.flatMap((c) => (c === "Waiting" ? [c, "Ignored"] : [c]));
const MERGED_COLUMN = { "To review": "Needs me", "To re-review": "Needs me" };
const MORE_TOGGLES = {
  "work-done-more": "showAllDone",
  "work-reported-more": "showReported",
};
const ONLY_WHEN_USED = ["Reported", "Blocked / unknown", "Unknown", "Ignored"];
const STATUS_TONE = {
  "To do": "ansi12",
  "In progress": "ansi13",
  Done: "muted",
  Reported: "dim",
  "Needs me": "blocked",
  Waiting: "ansi11",
  "Waiting on author": "ansi12",
  "Ready to merge": "ansi10",
  "Blocked / unknown": "ansi9",
  "To review": "ansi11",
  "To re-review": "ansi11",
  Reviewed: "ansi10",
  Unknown: "dim",
  Ignored: "dim",
};
const tone = (t, col) => t[STATUS_TONE[col] ?? "ansi14"];
function mix(a, b, amount) {
  return (
    "#" +
    [1, 3, 5]
      .map((i) => {
        const from = parseInt(a.slice(i, i + 2), 16),
          to = parseInt(b.slice(i, i + 2), 16);
        return Math.round(from + (to - from) * amount)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}
const ink = (t) => mix(t.foreground, t.canvas, 0.22);
const panelBg = (t) => mix(t.canvas, t.foreground, 0.03);
const line = (t) => mix(t.canvas, t.foreground, 0.1);
const cardBg = (t) => mix(t.canvas, t.foreground, 0.065);
const pill = (label, color, bg) =>
  div()
    .flex_none()
    .px(6)
    .rounded(4)
    .text_size(10.5)
    .font_semibold()
    .text_color(color)
    .bg(mix(bg, color, 0.16))
    .child(String(label));
const button = (id, label, action, t, selected = false) =>
  div()
    .id(id)
    .px(9)
    .py(6)
    .rounded(5)
    .flex_none()
    .text_color(selected ? t.foreground : t.muted)
    .when(selected, (e) => e.bg(t.selected))
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .on_click(action)
    .child(label);
const text = (value, t) =>
  div()
    .text_color(t.foreground)
    .text_size(13)
    .child(String(value ?? ""));
const caption = (value, t) =>
  div()
    .text_size(11)
    .text_color(t.muted)
    .child(String(value ?? ""));
// Aliases key on "owner/name" or the bare name, case ignored.
let repoAliases = [];
function repoName(pr) {
  const full = pr.repository?.nameWithOwner ?? "",
    short = full.split("/").at(-1);
  const names = [full, short].map((n) => n.toLowerCase());
  return (
    repoAliases.find(([k]) => names.includes(k.toLowerCase()))?.[1] ?? short
  );
}
const SHORTCODES = {
  white_check_mark: "✅",
  heavy_check_mark: "✔️",
  x: "❌",
  warning: "⚠️",
  exclamation: "❗",
  question: "❓",
  hourglass_flowing_sand: "⏳",
  hourglass: "⌛",
  rocket: "🚀",
  tada: "🎉",
  bug: "🐛",
  bulb: "💡",
  memo: "📝",
  lock: "🔒",
  mag: "🔍",
  eyes: "👀",
  thumbsup: "👍",
  "+1": "👍",
  thumbsdown: "👎",
  "-1": "👎",
  fire: "🔥",
  sparkles: "✨",
  red_circle: "🔴",
  orange_circle: "🟠",
  yellow_circle: "🟡",
  green_circle: "🟢",
  large_blue_circle: "🔵",
  blue_circle: "🔵",
  white_circle: "⚪",
  black_circle: "⚫",
  no_entry: "⛔",
  rotating_light: "🚨",
  robot: "🤖",
};
// GitHub bodies: shortcodes become emoji, HTML tags go (the view shows raw HTML as text).
function githubText(text) {
  return String(text ?? "")
    .replace(/:([a-z0-9_+-]+):/g, (m, code) => SHORTCODES[code] ?? m)
    .replace(/<\/?[a-z][^>]*>/gi, "");
}
function cardText(item) {
  const p = item.data;
  return item.kind === "ticket"
    ? [p.key ?? "", p.summary ?? p.key ?? ""]
    : [
        repoName(p) + " #" + p.number,
        p.title ?? "",
        ...(item.ticket ? [item.ticket.key, item.ticket.summary ?? ""] : []),
      ];
}
// Words wrap like plain text; matched runs inside a word get the fill.
let searchTone = "ansi11";
function matchStarts(text, query) {
  const lower = text.toLowerCase(),
    starts = [];
  if (!query) return starts;
  for (
    let at = lower.indexOf(query);
    at >= 0;
    at = lower.indexOf(query, at + 1)
  )
    starts.push(at);
  return starts;
}
function searchFill(t, current) {
  return mix(cardBg(t), t[searchTone] ?? t.ansi11, current ? 0.75 : 0.4);
}
// Wrapping text is drawn as escaped Markdown so its highlight leaves the line breaks where plain text puts them.
function highlightWrapped(id, text, query, current, t, color) {
  const starts = matchStarts(text, query);
  if (!starts.length) return text;
  let source = "";
  const offsets = [];
  for (const ch of text) {
    offsets.push(source.length);
    source += /[!-/:-@[-`{-~]/.test(ch) ? "\\" + ch : ch;
  }
  offsets.push(source.length);
  const fill = searchFill(t, current);
  return starts.reduce(
    (view, at) =>
      view.highlight_range(offsets[at], offsets[at + query.length], fill),
    TextView.markdown(id, source).raw_html(false).text_color(color),
  );
}
function highlight(text, query, current, t) {
  const starts = matchStarts(text, query);
  if (!starts.length) return text;
  const marked = new Set();
  for (const at of starts)
    for (let i = 0; i < query.length; i++) marked.add(at + i);
  const fill = searchFill(t, current);
  let offset = 0;
  return h_flex()
    .flex_wrap()
    .items_center()
    .children(
      text.split(" ").map((word) => {
        const start = offset;
        offset += word.length + 1;
        const runs = [];
        Array.from(word).forEach((ch, i) => {
          const on = marked.has(start + i);
          if (runs.at(-1)?.on === on) runs.at(-1).text += ch;
          else runs.push({ text: ch, on });
        });
        if (start + word.length < text.length)
          runs.push({ text: " ", on: false });
        return h_flex().children(
          runs.map((r) =>
            div()
              .whitespace_nowrap()
              .when(r.on, (e) => e.rounded(2).bg(fill).text_color(t.foreground))
              .child(r.text),
          ),
        );
      }),
    );
}
function openURL(url, cx) {
  if (typeof url !== "string" || !/^https:\/\/[^\s]+$/.test(url)) return;
  cx.spawn(async () => {
    await exec(...openCommand(window()?.platform, url));
  });
}
const BADGE_TONE = {
  gray: "muted",
  blue: "ansi4",
  orange: "ansi3",
  green: "ansi2",
  red: "ansi1",
  purple: "#8957e5", // GitHub's merged purple, not a theme key
};
function ticketPills(pr, t, bg, badgeFor) {
  const snapshot = visibleSnapshot();
  return prKeys(pr).map((key) => {
    const issue = snapshot?.tickets?.issues?.[key];
    const badge = issue ? badgeFor(issue) : snapshot?.workspaceTickets?.[key];
    return pill(
      key,
      t[BADGE_TONE[badge?.color]] ?? BADGE_TONE[badge?.color] ?? t.dim,
      bg,
    );
  });
}
function linkMatches(item, demands) {
  const p = item.data,
    ticket = item.kind === "ticket" ? p.key : item.ticket?.key;
  return demands.filter(
    (d) =>
      (ticket && d.ticket === ticket) ||
      (item.kind === "pr" &&
        d.branch === p.headRefName &&
        d.repository?.toLowerCase() ===
          p.headRepository?.nameWithOwner?.toLowerCase()),
  );
}
function when(ms) {
  if (!ms) return "never";
  const minutes = Math.floor((Date.now() - ms) / 60000);
  return (
    new Date(ms).toLocaleTimeString() +
    " (" +
    (minutes === 0 ? "just now" : minutes + "m ago") +
    ")"
  );
}
function statusLabel(s) {
  if (!s?.lastSuccess) return s?.error ?? "Not synced";
  const minutes = Math.floor((Date.now() - s.lastSuccess) / 60000);
  return (
    (s.error ? "Stale · " + s.error + " · " : "") +
    (minutes === 0 ? "Just synced" : minutes + "m ago")
  );
}

function syncAge(snapshot) {
  const times = [
    snapshot?.github?.lastSuccess,
    snapshot?.tickets?.lastSuccess,
  ].filter(Boolean);
  if (!times.length) return "–";
  const minutes = Math.floor((Date.now() - Math.min(...times)) / 60000);
  return minutes < 1
    ? "<1m"
    : minutes < 60
      ? minutes + "m"
      : Math.floor(minutes / 60) + "h";
}

const AGENT_RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const AGENT_TONE = {
  blocked: "ansi9",
  working: "ansi13",
  done: "ansi10",
  idle: "ansi12",
};

function workspacesIcon(t, space, bg) {
  const agent = agents()
    .filter((a) => a.space === space)
    .reduce(
      (top, a) =>
        !top || AGENT_RANK[a.status] > AGENT_RANK[top.status] ? a : top,
      null,
    );
  const color = agent ? t[AGENT_TONE[agent.status]] : t.muted;
  const { icon, tint } = agent?.program ?? {};
  return div()
    .flex_none()
    .p(2)
    .rounded(4)
    .bg(mix(bg, color, 0.16))
    .text_color(color)
    .child(
      icon && !tint
        ? image(icon).size(14)
        : svg(
            agent ? (icon ?? "icons/agent.svg") : "mods/hubboard/herdr.svg",
          ).size(14),
    );
}

const toggleHint = () => {
  const key = bindingLabel(keys(), "hubboard.toggle-board");
  return key ? " · " + key : "";
};
const recentDays = () => shared(CONFIG)?.github?.recentDays ?? 14;

export function nav() {
  const t = theme(),
    selected = boardShown(),
    snapshot = visibleSnapshot(),
    count = attentionCount(snapshot);
  const syncing = shared(LEASE)?.expires > Date.now();
  const paused = !!shared(PAUSED);
  const narrow = (findNode(layout(), "sidebar")?.size?.px ?? 268) < 160;
  const tab = (id, active, tip, icon, label, onClick) =>
    h_flex()
      .id(id)
      .flex_1()
      .min_w(0)
      .h(26)
      .px(5)
      .gap(6)
      .items_center()
      .rounded(6)
      .when(active, (e) => e.bg(t.selected))
      .text_color(active ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .tooltip(tip)
      .on_click(onClick)
      .when(narrow, (e) => e.justify_center())
      .child(div().text_size(15).child(icon))
      .when(!narrow, (e) => e.child(div().flex_1().truncate().child(label)));
  return h_flex()
    .size_full()
    .bg(t.chrome)
    .border_t(1)
    .border_color(t.border)
    .px(narrow ? 2 : 8)
    .pt(4)
    .pb(5)
    .gap(2)
    .items_center()
    .text_size(12.5)
    .child(
      tab(
        "work-view-workspaces",
        !selected,
        "Workspaces" + toggleHint(),
        "›_",
        "Workspaces",
        () => showBoard(false),
      ),
    )
    .child(
      tab(
        "work-view-board",
        selected,
        "Work board" + toggleHint(),
        "▦",
        "Board",
        () => showBoard(true),
      )
        .when(count > 0, (e) =>
          e.child(
            div()
              .flex_none()
              .min_w(16)
              .h(16)
              .px(4)
              .rounded_full()
              .bg(t.ansi3)
              .text_color(t.chrome)
              .text_size(10)
              .font_semibold()
              .flex()
              .items_center()
              .justify_center()
              .child(String(count)),
          ),
        )
        .when(!narrow, (e) =>
          e.child(
            syncing
              ? div()
                  .flex_none()
                  .text_size(11)
                  .text_color(t.muted)
                  .frames(
                    ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
                    80,
                  )
              : div()
                  .flex_none()
                  .text_size(10.5)
                  .text_color(t.muted)
                  .child(syncAge(snapshot)),
          ),
        ),
    )
    .child(
      div()
        .id("work-sync-pause")
        .flex_none()
        .px(5)
        .h(18)
        .flex()
        .items_center()
        .rounded(4)
        .border(1)
        .border_color(paused ? t.ansi3 : t.border)
        .bg(t.selected)
        .text_size(10)
        .text_color(paused ? t.ansi3 : t.foreground)
        .hover((s) => s.bg(t.hover))
        .cursor_pointer()
        .tooltip(paused ? "Resume sync" : "Pause sync")
        .on_click(() => setShared(PAUSED, !paused))
        .child(paused ? "▶" : "⏸"),
    );
}

// One retained view per card, so moving the selection redraws two cards instead of the whole board.
// Props hold plain data, so a card finds its board through this registry.
const boards = new Map();
let nextBoard = 0;
class CardView extends View {
  init(props) {
    this.board = props.board;
    this.id = props.id;
  }
  render() {
    return boards.get(this.board)?.cardElement(this.id) ?? div();
  }
}

export class WorkBoard {
  init(config, cx) {
    this.config = config;
    searchTone = config?.searchHighlight ?? searchTone;
    this.doneCount = config?.doneCount ?? 5;
    this.section = "All";
    this.actionOnly = false;
    this.merged = config?.layout === "merged";
    this.showReviewed = false;
    this.query = "";
    this.focus = cx.focus_handle();
    this.cmd = null;
    // Bindings, not key_down: the text field claims Tab before key_down sees it.
    cx.bind_keys(
      [
        ["tab", "work_cmd_next"],
        ["shift-tab", "work_cmd_prev"],
      ].flatMap(([keystroke, action]) => [
        { keystroke, action, context: "WorkCmdline" },
        { keystroke, action, context: "WorkCmdline > Input" },
      ]),
    );
    // The window takes Tab for focus cycling before the board's key_down sees it.
    cx.bind_keys([
      { keystroke: "tab", action: "work_detail_tab", context: "WorkBoard" },
    ]);
    this.input = InputState.new({});
    this.input.on("change", (_e, cx) => {
      if (this.cmd === ":") {
        // Typing (not a Tab fill) restarts completion from the new text.
        if (this.input.value() !== this.completions()[this.compIdx]?.name) {
          this.compBase = this.input.value();
          this.compIdx = -1;
        }
        this.refresh(cx);
        return;
      }
      if (this.cmd !== "/") return;
      // incsearch: highlight as you type and move to the next match from where / was pressed.
      this.query = this.input.value().toLowerCase();
      this.selected = this.searchOrigin;
      this.stepMatch(1, cx);
      if (!this.hits().length) this.selected = this.searchOrigin;
      this.refresh(cx);
    });
    // The field may eat Escape by blurring itself: treat losing focus as cancel.
    this.input.on("blur", (_e, cx) => {
      if (this.cmd) this.closeCmd(cx, true);
    });
    this.input.on("submit", (_e, cx) => {
      const kind = this.cmd,
        value = this.input.value().trim();
      this.closeCmd(cx, false);
      if (kind === ":") this.runCommand(value, cx);
      else if (this.query && !this.hits().length) {
        this.message = "E486: Pattern not found: " + this.query;
        this.query = "";
      } else if (this.query) this.cue(cx);
    });
    this.heights = new Map();
    this.measured = { sections: new Map(), columns: new Map() };
    this.cardColumns = new Map();
    this.cardViews = new Map();
    this.boardId = nextBoard++;
    boards.set(this.boardId, this);
    this.cardInputs = new Map();
    this.pendingCards = new Set();
    this.detailScroll = ScrollHandle.new();
    this.mainScroll = ScrollHandle.new();
    // Handles cannot be made during render; columns borrow one each, in drawing order.
    // Focus cannot move during render, so watch for the board appearing.
    if (!checking())
      cx.timer.every(250, (cx) => {
        this.syncCards(cx);
        const shown = boardShown();
        const space = focused()?.space;
        if (shown && this.wasShown && space !== this.space) showBoard(false);
        this.space = space;
        const helpClosed = shared("hubboard.help-closed");
        if (shown && (!this.wasShown || helpClosed !== this.helpClosed))
          this.focus.focus();
        if (shown && !this.wasShown) {
          this.selectFirst = true;
          this.refresh(cx);
        } else if (shown && this.selectFirst && this.visible().length) {
          // Groups are filled while rendering, so the pick waits a tick.
          this.selectFirst = false;
          if (!this.visible().some((i) => i.id === this.selected)) {
            this.selected = this.visible()[0].id;
            this.detail = null;
          }
          this.reveal(this.selected);
          this.refresh(cx);
        }
        this.helpClosed = helpClosed;
        if (!shown && shared(AGENT_PICK)) setShared(AGENT_PICK, null);
        this.wasShown = shown;
      });
  }
  close() {
    for (const view of this.cardViews.values()) view.release();
    boards.delete(this.boardId);
    this.input?.release();
    this.focus?.release();
    this.detailScroll?.release();
    this.mainScroll?.release();
  }
  select(item, cx) {
    this.selected = item.id;
    this.detail = item.id;
    this.detailTab = "pr";
    this.detailEvent = null;
    this.input.blur();
    this.focus.focus();
    this.refresh(cx);
  }
  // Stamps or clears the PR in a per-PR map, dropping PRs that are no longer open.
  // Selects the card's neighbour, since the card is about to move to another column.
  leave(item) {
    const cols = this.navColumns(),
      at = cols.findIndex((c) => c.items.includes(item));
    if (at < 0) return;
    const col = cols[at],
      row = col.items.indexOf(item),
      sameSection = (c) => c.section === col.section,
      side =
        cols.slice(at + 1).find(sameSection) ??
        cols.slice(0, at).findLast(sameSection),
      next =
        col.items[row + 1] ??
        col.items[row - 1] ??
        side?.items[Math.min(row, side.items.length - 1)] ??
        (cols[at + 1] ?? cols[at - 1])?.items[0];
    this.selected = next?.id ?? null;
  }
  mark(key, item, on, cx) {
    if (item?.kind !== "pr" || item.data.author?.login === this.login) return;
    if (!(key === SEEN && (shared(SEEN) ?? {})[item.data.id])) this.leave(item);
    const open = new Set(
      (visibleSnapshot()?.github?.prs ?? []).map((p) => p.id),
    );
    const kept = Object.entries(shared(key) ?? {}).filter(
      ([id]) => open.has(id) && id !== item.data.id,
    );
    setShared(key, {
      ...Object.fromEntries(kept),
      ...(on && { [item.data.id]: new Date().toISOString() }),
    });
    this.refresh(cx);
  }
  // Hides one comment; the PR keeps waiting while others remain.
  dismissEvent(event, cx) {
    const pr = this.detailPR;
    if (!pr) return;
    const open = new Set(
      (visibleSnapshot()?.github?.prs ?? []).map((p) => p.id),
    );
    const all = Object.fromEntries(
      Object.entries(shared(SEEN_EVENTS) ?? {}).filter(([id]) => open.has(id)),
    );
    all[pr.id] = [...(all[pr.id] ?? []), eventId(event)];
    setShared(SEEN_EVENTS, all);
    const left = (this.detailEvents?.length ?? 1) - 1;
    this.detailEvent = left ? Math.min(this.detailEvent, left - 1) : null;
    this.refresh(cx);
  }
  toggleIgnored(item, cx) {
    const on = item?.data.column !== "Ignored";
    this.mark(IGNORED, item, on, cx);
  }
  visible() {
    return (this.groups ?? []).flat();
  }
  current() {
    return this.visible().find((i) => i.id === this.selected);
  }
  url(item) {
    return item.kind === "ticket"
      ? this.ticketURL(item.data.key)
      : item.data.url;
  }
  ticketPills(pr, t, bg) {
    const tickets = this.tickets;
    return tickets ? ticketPills(pr, t, bg, tickets.badge) : [];
  }
  get tickets() {
    return ticketSystem(this.config);
  }
  ticketURL(key) {
    return (key && this.tickets?.url(key)) || null;
  }
  ticketKey(item) {
    return item.kind === "ticket"
      ? item.data.key
      : (item.ticket?.key ?? prKeys(item.data)[0]);
  }
  step(delta, cx) {
    const items = this.visible();
    if (!items.length) return;
    const at = items.findIndex((i) => i.id === this.selected);
    this.selected =
      items[
        at < 0
          ? delta > 0
            ? 0
            : items.length - 1
          : (at + delta + items.length) % items.length
      ].id;
    this.refresh(cx);
  }
  reveal(id) {
    const groups = this.groups ?? [];
    const gi = groups.findIndex(
      (g, i) => g.some((c) => c.id === id) || this.groupMore?.[i] === id,
    );
    if (gi < 0) return;
    const span = this.cardY(id, this.groupSections[gi]);
    if (!span) return;
    const s = this.mainScroll,
      view = s.viewport_size().height,
      off = s.offset().y;
    const [top, bottom] = span;
    if (top >= off && bottom <= off + view) return;
    this.mainAnchor = Math.max(
      0,
      top < off || bottom - top > view ? top - 12 : bottom + 12 - view,
    );
    s.scroll_to_item(0);
  }
  // ponytail: assumes a section's columns sit on one line; a wrapped row scrolls to the wrong height.
  cardY(id, section) {
    const z = settings().zoom ?? 1,
      m = this.measured,
      titles = [...new Set(this.groupSections)];
    const at = this.cardColumns.get(id);
    if (!at || !m.heading || !m.header) return null;
    const h = (px) => (px ?? 0) / z;
    let y = 12;
    for (const title of titles.slice(0, titles.indexOf(section)))
      y += h(m.sections.get(title)) + 18;
    const sectionTop = y;
    y += 12 + h(m.heading) + 10;
    if (at.under) y += h(m.columns.get(at.under)) + 8;
    y += 8 + h(m.header) + 8;
    const col = at.items,
      row = col.findIndex((i) => i.id === id);
    for (const item of col.slice(0, row))
      y += h(this.heights.get(item.id)) + CARD_GAP;
    const bottom = y + h(this.heights.get(id));
    return [row === 0 && !at.under ? sectionTop : y, bottom];
  }
  jumpSection(delta, cx) {
    const groups = this.groups ?? [],
      sections = this.groupSections ?? [];
    const titles = [...new Set(sections)].filter((t) =>
      groups.some((g, i) => sections[i] === t && g.length),
    );
    if (!titles.length) return;
    const at = titles.indexOf(
      sections[groups.findIndex((g) => g.some((i) => i.id === this.selected))],
    );
    const title =
      titles[at < 0 ? 0 : Math.max(0, Math.min(titles.length - 1, at + delta))];
    this.selected = groups.find(
      (g, i) => sections[i] === title && g.length,
    )[0].id;
    this.reveal(this.selected);
    this.refresh(cx);
  }
  cue(cx) {
    this.flash = this.selected;
    const id = this.flash;
    cx.timer.after(1200, (cx) => {
      if (this.flash === id) {
        this.flash = null;
        this.refresh(cx);
      }
    });
  }
  blink(id, cx) {
    this.yanked = id;
    this.refresh(cx);
    cx.timer.after(80, (cx) => {
      if (this.yanked === id) {
        this.yanked = null;
        this.refresh(cx);
      }
    });
  }
  clearSearch(cx) {
    this.query = "";
    this.refresh(cx);
  }
  openCmd(kind, cx) {
    this.cmd = kind;
    this.message = null;
    this.searchOrigin = this.selected;
    this.previousQuery = this.query;
    this.compBase = "";
    this.compIdx = -1;
    this.input.set_value("");
    this.input.focus();
    this.refresh(cx);
  }
  closeCmd(cx, cancel) {
    if (cancel && this.cmd === "/") {
      this.query = this.previousQuery;
      this.selected = this.searchOrigin;
    }
    this.cmd = null;
    this.input.blur();
    this.focus.focus();
    this.refresh(cx);
  }
  completions() {
    return fuzzyFilter(this.compBase ?? "", COMMAND_NAMES);
  }
  // Tab / Shift-Tab cycle like Neovim's wildmenu, wrapping back to the typed text.
  complete(step, cx) {
    const list = this.completions();
    if (!list.length) return;
    const n = list.length + 1;
    this.compIdx = ((this.compIdx + 1 + step + n) % n) - 1;
    this.input.set_value(
      this.compIdx < 0 ? this.compBase : list[this.compIdx].name,
    );
    this.refresh(cx);
  }
  runCommand(command, cx) {
    const name = COMMAND_NAMES.find(
        (n) => n.toLowerCase() === command.toLowerCase(),
      ),
      action = COMMAND_ACTION.get(name);
    if (action) this.act(action, name, cx);
    else if (command) this.message = "Not an editor command: " + command;
    this.refresh(cx);
  }
  openAgent() {
    const agent = agents().find((a) => a.address === shared(AGENT_PICK));
    setShared(AGENT_PICK, null);
    if (!agent) return;
    showBoard(false);
    run("agent.focus", { terminal: agent.address });
  }
  hits() {
    return this.query ? this.visible().filter((i) => this.matches(i)) : [];
  }
  stepMatch(delta, cx) {
    const hits = this.hits(),
      items = this.visible();
    if (!hits.length) return;
    const at = items.findIndex((i) => i.id === this.selected);
    const ahead = hits.filter((h) =>
      delta > 0 ? items.indexOf(h) > at : items.indexOf(h) < at,
    );
    this.selected = (
      delta > 0 ? (ahead[0] ?? hits[0]) : (ahead.at(-1) ?? hits.at(-1))
    ).id;
    this.reveal(this.selected);
    this.refresh(cx);
  }
  key(k, ch, cx) {
    if (this.message) {
      this.message = null;
      this.refresh(cx);
    }
    if (shared(AGENT_PICK)) {
      if (k === "enter") {
        this.openAgent();
        return true;
      }
      if (k === "escape") {
        setShared(AGENT_PICK, null);
        return true;
      }
    }
    if (this.pendingG && ["g", "p", "t", "s"].includes(k)) {
      this.pendingG = false;
      this.refresh(cx);
      this.act(
        { g: "edge", p: "browserPR", t: "browserTicket", s: "space" }[k],
        "g" + k,
        cx,
      );
      return true;
    }
    if (this.pendingG && ["backspace", "escape"].includes(k)) {
      this.pendingG = false;
      this.refresh(cx);
      return true;
    }
    const hadG = this.pendingG;
    this.pendingG = k === "g";
    if (this.pendingG || hadG) this.refresh(cx);
    if (this.pendingG) return true;
    // Punctuation arrives with layout-specific modifiers; match it by the character it types.
    const action = KEY_ACTION.get(["/", ":", "?", "$"].includes(ch) ? ch : k);
    if (!action) return false;
    this.refresh(cx);
    this.act(action, k, cx);
    return true;
  }
  act(action, k, cx) {
    const item = this.current();
    const events = this.detail ? (this.detailEvents ?? []) : [];
    const event = events[this.detailEvent];
    if (this.detail && action === "move") {
      if (["j", "k"].includes(k) && events.length)
        this.stepEvent(k === "j" ? 1 : -1, events.length, cx);
      return;
    }
    if (this.detail && ["line", "edge", "section"].includes(action)) return;
    if (event && action === "open")
      return openURL(event.url ?? item?.data.url, cx);
    if (event && !event.ticket && action === "seen")
      return this.dismissEvent(event, cx);
    if (event && action === "yank") {
      const url = event.url ?? item?.data.url;
      if (!url) return;
      cx.write_to_clipboard(url);
      return this.blink("event-" + this.detailEvent, cx);
    }
    if (MORE_TOGGLES[this.selected] && ["open", "enter"].includes(action))
      return this.toggleMore(this.selected, cx);
    switch (action) {
      case "move":
        this.move(k, cx);
        break;
      case "line":
        this.lineEdge(k === "0" ? -1 : 1, cx);
        break;
      case "edge":
        this.edge(k === "gg" ? -1 : 1, cx);
        break;
      case "page":
        if (this.detail) this.pageDetail(k === "ctrl-d" ? 1 : -1, cx);
        break;
      case "section":
        if (!this.merged) this.jumpSection(k === "]" ? 1 : -1, cx);
        break;
      case "open":
        if (item) this.select(item, cx);
        break;
      case "browser":
        if (item) openURL(this.url(item), cx);
        break;
      case "space": {
        const link = item && linkMatches(item, workspaceDemands())[0];
        if (link) this.jump(link);
        else if (item) this.newSpace(item, cx);
        break;
      }
      case "browserPR":
        if (item?.kind === "pr") openURL(item.data.url, cx);
        break;
      case "browserTicket": {
        const ticket = item && this.ticketURL(this.ticketKey(item));
        if (ticket) openURL(ticket, cx);
        break;
      }
      case "yank":
      case "yankTicket": {
        const url =
          item &&
          (action === "yank"
            ? this.url(item)
            : this.ticketURL(this.ticketKey(item)));
        if (!url) break;
        cx.write_to_clipboard(url);
        this.blink(item.id, cx);
        break;
      }
      case "detailTab":
        if (!this.detail) break;
        this.detailTab = this.detailTab === "ticket" ? "pr" : "ticket";
        this.detailEvent = null;
        this.refresh(cx);
        break;
      case "seen":
        this.mark(SEEN, item, true, cx);
        break;
      case "ignore":
        this.toggleIgnored(item, cx);
        break;
      case "enter":
        if (this.query) this.clearSearch(cx);
        else if (item) this.select(item, cx);
        break;
      case "hints":
        this.hinting = true;
        this.hintTyped = "";
        this.refresh(cx);
        break;
      case "search":
        this.openCmd("/", cx);
        break;
      case "cmdline":
        this.openCmd(":", cx);
        break;
      case "match":
        if (!this.query) break;
        this.stepMatch(k === "n" ? 1 : -1, cx);
        if (!this.hits().length)
          this.message = "E486: Pattern not found: " + this.query;
        else this.cue(cx);
        break;
      case "sync":
        setShared(REFRESH, Date.now());
        break;
      case "syncPause":
        setShared(PAUSED, true);
        break;
      case "syncResume":
        setShared(PAUSED, false);
        break;
      case "attention":
        this.actionOnly = !this.actionOnly;
        this.refresh(cx);
        break;
      case "layout":
        this.merged = !this.merged;
        this.refresh(cx);
        break;
      case "help":
        openOverlay({
          mod: "hubboard",
          kind: "dialog",
          width: 620,
          height: 640,
          props: { role: "help", groups: HELP_GROUPS },
        });
        break;
      case "quit":
        showBoard(false);
        break;
      case "noh":
        this.clearSearch(cx);
        break;
      case "escape":
        if (this.query) this.query = "";
        else if (this.detail) this.detail = null;
        this.refresh(cx);
        break;
    }
  }
  // Shift+label on a ticket or PR card opens it in the browser.
  hintKey(k, cx) {
    const shift = k.startsWith("shift-");
    if (shift) k = k.slice(6);
    if (k === "escape" || !HINT_KEYS.includes(k) || k.length !== 1) {
      this.hinting = false;
      this.refresh(cx);
      return;
    }
    this.hintTyped += k;
    const exact = this.labels.indexOf(this.hintTyped);
    if (exact >= 0) {
      const action = this.targets[exact];
      this.hinting = false;
      if (shift && action?.url) openURL(action.url, cx);
      else action?.(null, cx);
    } else if (!this.labels.some((l) => l.startsWith(this.hintTyped)))
      this.hinting = false;
    this.refresh(cx);
  }
  // Registers a clickable element for f-hints and, while hinting, labels it.
  hintable(el, action, t) {
    const i = this.targets.length;
    this.targets.push(action);
    return this.hintLabel(el, i, t);
  }
  hintLabel(el, i, t) {
    const label = this.hinting ? this.labels[i] : null;
    if (!label || !label.startsWith(this.hintTyped)) return el;
    const badge = h_flex()
      .flex_none()
      .px(3)
      .rounded(3)
      .bg(t.ansi11)
      .border_1()
      .border_color(t.ansi3)
      .text_size(10)
      .font_bold()
      .text_color(t.background)
      .shadow_sm()
      .child(div().opacity(0.45).child(this.hintTyped.toUpperCase()))
      .child(label.slice(this.hintTyped.length).toUpperCase());
    // Straddles the top-left corner, so it neither hides the element nor sits
    // flush on its edge. A popup paints above every border and card around it.
    return v_flex()
      .flex_none()
      .relative()
      .child(el)
      .child(
        Popup.new("hint-" + i, div().size(0))
          .absolute()
          .top(-8)
          .left(-8)
          .anchor("top_left")
          .content(badge),
      );
  }
  // A clickable spot inside a card that must not also select the card.
  // `slot` is the hint target the board already registered for a card's link.
  cardLink(id, el, action, t, slot) {
    const click = (_e, cx) => {
      cx.stop_propagation();
      action(cx);
    };
    const link = div().id(id).cursor_pointer().on_click(click).child(el);
    return slot == null
      ? this.hintable(link, (_e, cx) => action(cx), t)
      : this.hintLabel(link, slot, t);
  }
  attentionToggle(t, count) {
    const on = this.actionOnly,
      color = t.ansi11,
      bg = on ? mix(t.chrome, color, 0.16) : t.chrome;
    const action = (_e, cx) => this.act("attention", null, cx);
    return this.hintable(
      h_flex()
        .id("filter-attention")
        .flex_none()
        .gap(7)
        .items_center()
        .pl(10)
        .pr(5)
        .py(4)
        .rounded_full()
        .border_1()
        .border_color(on ? color : line(t))
        .bg(bg)
        .text_color(on ? color : t.muted)
        .hover((s) => s.border_color(color).text_color(color))
        .cursor_pointer()
        .tooltip("Only what needs you · a")
        .on_click(action)
        .child(div().flex_none().size(6).rounded_full().bg(color))
        .child("Needs attention")
        .child(pill(count, count ? color : t.dim, bg).rounded_full()),
      action,
      t,
    );
  }
  btn(id, label, action, t, selected = false) {
    return this.hintable(button(id, label, action, t, selected), action, t);
  }
  // Vim's bottom line: the search being typed, the active pattern, or the last error.
  statusLine(t) {
    const typing = this.cmd === "/";
    if (!typing && !this.query && !this.message) return null;
    const hits = this.hits(),
      at = hits.findIndex((i) => i.id === this.selected);
    return h_flex()
      .h(28)
      .px(14)
      .gap(2)
      .items_center()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(Boolean(this.message) && !typing, (e) =>
        e.child(div().text_color(t.blocked).child(this.message)),
      )
      .when(typing, (e) =>
        e
          .child(div().text_color(t.foreground).child("/"))
          .child(
            Input.new(this.input)
              .flex_1()
              .h_full()
              .text_size(13)
              .text_color(t.foreground),
          ),
      )
      .when(!typing && !this.message, (e) =>
        e
          .child(
            div()
              .text_color(t.dim)
              .child("/" + this.query),
          )
          .child(
            div()
              .ml(12)
              .child(caption("[" + (at + 1) + "/" + hits.length + "]", t)),
          ),
      );
  }
  whichKey(prefix, t) {
    const rows = KEYS.flatMap(({ keys, help }) =>
      keys
        .filter((k) => k.length > prefix.length && k.startsWith(prefix))
        .map((k) => ({ key: k.slice(prefix.length), help })),
    );
    return v_flex()
      .absolute()
      .bottom(12)
      .right(12)
      .p(12)
      .gap(4)
      .rounded(6)
      .bg(t.popover)
      .border_1()
      .border_color(t.border)
      .text_size(13)
      .child(
        div()
          .pb(4)
          .text_color(t.accent)
          .child("+" + prefix),
      )
      .children(
        rows.map(({ key, help }) =>
          h_flex()
            .gap(8)
            .child(div().w(16).text_color(t.dim).child(key))
            .child(div().text_color(t.dim).child("→"))
            .child(div().text_color(t.foreground).child(help)),
        ),
      )
      .child(
        h_flex()
          .pt(6)
          .gap(12)
          .justify_center()
          .text_size(11.5)
          .text_color(t.dim)
          .child("esc close")
          .child("⌫ back"),
      );
  }
  commandLine(t) {
    if (this.cmd !== ":") return null;
    return h_flex()
      .absolute()
      .top(64)
      .left(0)
      .right(0)
      .justify_center()
      .child(
        div()
          .relative()
          .w(560)
          .key_context("WorkCmdline")
          .on_action("work_cmd_next", (_e, cx) => this.complete(1, cx))
          .on_action("work_cmd_prev", (_e, cx) => this.complete(-1, cx))
          .child(
            h_flex()
              .h(40)
              .px(12)
              .gap(10)
              .items_center()
              .rounded(6)
              .border_1()
              .border_color(t.accent)
              .bg(t.canvas)
              .shadow_lg()
              .child(div().text_size(16).text_color(t.accent).child(">"))
              .child(
                Input.new(this.input)
                  .flex_1()
                  .h_full()
                  .text_size(13)
                  .text_color(t.foreground),
              ),
          )
          .child(
            h_flex()
              .absolute()
              .top(-9)
              .left(0)
              .right(0)
              .justify_center()
              .child(
                div()
                  .px(8)
                  .bg(t.canvas)
                  .text_size(12)
                  .text_color(t.accent)
                  .child("Cmdline"),
              ),
          )
          .when(this.completions().length > 0, (e) =>
            e.child(this.completionMenu(t)),
          ),
      );
  }
  completionMenu(t) {
    const list = this.completions();
    return v_flex()
      .absolute()
      .top(44)
      .left(16)
      .w(380)
      .py(4)
      .rounded(4)
      .bg(t.chrome)
      .border_1()
      .border_color(t.border)
      .shadow_lg()
      .font_family(settings().font_family ?? "JetBrains Mono")
      .text_size(12)
      .children(
        list.map(({ name, hits }, i) =>
          h_flex()
            .px(10)
            .h(22)
            .gap(12)
            .items_center()
            .when(i === this.compIdx, (e) => e.bg(t.selected))
            .child(
              h_flex()
                .w(110)
                .children(
                  [...name].map((c, k) =>
                    div()
                      .text_color(hits.includes(k) ? t.accent : t.foreground)
                      .child(c),
                  ),
                ),
            )
            .child(div().text_color(t.dim).child(COMMAND_HELP.get(name))),
        ),
      );
  }

  async newSpace(item, cx) {
    const pr = item.kind === "pr" ? item.data : null;
    const repo = pr?.headRepository?.nameWithOwner;
    const home = pr
      ? workspaceDemands().find(
          (d) => d.repository?.toLowerCase() === repo?.toLowerCase(),
        )
      : {
          space: focused()?.space,
          cwd: panes().find((p) => p.focused)?.cwd,
        };
    if (!home) {
      this.message = "No space open for " + repo;
      return this.refresh(cx);
    }
    const branch = pr?.headRefName;
    // The worktree dialog branches off HEAD when the branch is not local.
    if (branch)
      await exec("git", ["fetch", "origin", `${branch}:${branch}`], {
        cwd: home.cwd,
        on: home.on,
        timeout: 60000,
      }).catch(() => {});
    showBoard(false);
    openOverlay({
      mod: "worktree",
      kind: "dialog",
      width: 460,
      height: 280,
      props: { space: home.space, folder: home.cwd, action: "new", branch },
    });
  }
  jump(d) {
    this.input.blur();
    showBoard(false);
    run("space.select", { id: d.space });
  }
  item(kind, data, ticket) {
    return {
      kind,
      data,
      ticket,
      id: kind === "ticket" ? "ticket-" + data.key : "pr-" + data.id,
    };
  }
  matches(item) {
    const p = item.data;
    const q = this.query;
    if (!q) return true;
    return cardText(item).some((v) => v.toLowerCase().includes(q));
  }
  // Registers the card's hint targets in board order and hands back its retained view.
  card(item, t, demands) {
    const links = linkMatches(item, demands);
    const actions = this.cardActions(item, links);
    this.cardInputs.set(item.id, {
      item,
      links,
      t,
      base: this.targets.length,
    });
    this.targets.push(...actions);
    const view = this.cardViews.get(item.id);
    if (view) return view;
    this.pendingCards.add(item.id);
    return this.cardElement(item.id);
  }
  // In the order cardElement labels them: title link, ticket pills, workspace chip, the card.
  cardActions(item, links) {
    const select = (_e, cx) => this.select(item, cx);
    select.url = this.url(item);
    const pills =
      item.kind === "ticket" || !this.tickets ? [] : prKeys(item.data);
    return [
      (_e, cx) => openURL(this.url(item), cx),
      ...pills.map((key) => (_e, cx) => openURL(this.ticketURL(key), cx)),
      ...(links.length ? [() => this.jump(links[0])] : []),
      select,
    ];
  }
  cardElement(id) {
    const input = this.cardInputs.get(id);
    if (!input) return div();
    const { item, links, t, base } = input;
    const p = item.data;
    const isTicket = item.kind === "ticket";
    const pillKeys = isTicket || !this.tickets ? [] : prKeys(p);
    const pillCount = pillKeys.length;
    const [label] = cardText(item);
    const current = Boolean(this.query) && this.selected === item.id;
    const dim = this.cmd === "/" && !(this.query && this.matches(item));
    const bg = cardBg(t),
      selected = this.selected === item.id && !this.detail;
    const row = v_flex()
      .id(item.id)
      .on_size_change((size) => this.heights.set(item.id, size.height))
      .when(dim, (e) => e.opacity(0.4))
      .when(this.flash === item.id, (e) =>
        e.loop("opacity", { from: 1, to: 0.3, period: 400 }),
      )
      .gap(6)
      .px(11)
      .py(10)
      .rounded(7)
      .border_1()
      .border_color(selected ? t.accent : mix(bg, t.foreground, 0.06))
      .bg(selected ? mix(bg, t.accent, 0.08) : bg)
      .hover((s) => s.bg(mix(bg, t.foreground, 0.05)))
      .when(this.yanked === item.id, (e) =>
        e.bg(mix(bg, t.accent, 0.45)).border_color(t.accent),
      )
      .cursor_pointer()
      .on_click((_e, cx) => this.select(item, cx))
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .overflow_hidden()
              .child(
                this.cardLink(
                  item.id + "-link",
                  div()
                    .text_size(11)
                    .font_semibold()
                    .truncate()
                    .text_color(isTicket ? t.ansi12 : t.ansi14)
                    .child(highlight(label, this.query, current, t)),
                  (cx) => openURL(this.url(item), cx),
                  t,
                  base,
                ),
              ),
          )
          .when(!isTicket, (e) =>
            e.children(
              this.ticketPills(p, t, bg).map((pill, i) => {
                const key = pillKeys[i];
                return this.cardLink(
                  item.id + "-ticket-" + key,
                  pill,
                  (cx) => openURL(this.ticketURL(key), cx),
                  t,
                  base + 1 + i,
                );
              }),
            ),
          ),
      )
      .children(
        this.cardLines(item, links, current, t, bg, base + 1 + pillCount),
      );
    return this.hintLabel(row, base + pillCount + (links.length ? 2 : 1), t);
  }
  cardLines(item, links, current, t, bg, chipSlot) {
    const p = item.data;
    const isTicket = item.kind === "ticket";
    const [, title] = cardText(item);
    const small = (color, content) =>
      div().text_size(11).text_color(color).child(content);
    const lines = [
      div()
        .text_size(13)
        .text_color(ink(t))
        .child(
          highlightWrapped(
            item.id + "-title",
            title,
            this.query,
            current,
            t,
            ink(t),
          ),
        ),
      item.ticket?.summary &&
        item.ticket.summary !== title &&
        small(
          t.dim,
          highlightWrapped(
            item.id + "-summary",
            item.ticket.summary,
            this.query,
            current,
            t,
            t.dim,
          ),
        ),
      !isTicket &&
        p.author?.login &&
        p.author.login !== this.login &&
        small(t.dim, "@" + p.author.login),
      !isTicket &&
        p.createdAt &&
        small(
          t.dim,
          p.mergedAt
            ? "merged " + age(p.mergedAt) + " ago"
            : (p.activity?.requestedAt
                ? "Waiting " + age(p.activity.requestedAt) + " · "
                : "") +
                "opened " +
                age(p.createdAt) +
                " ago",
        ),
      ...(isTicket ? [] : (p.reasons ?? [])).map((reason) =>
        small(
          tone(
            t,
            reason === "Auto-merge enabled" ? "Ready to merge" : p.column,
          ),
          reason,
        ),
      ),
    ].filter(Boolean);
    if (!links.length) return lines;
    const chip = this.cardLink(
      item.id + "-space",
      div()
        .tooltip("Open workspace")
        .child(workspacesIcon(t, links[0].space, bg)),
      () => this.jump(links[0]),
      t,
      chipSlot,
    );
    return [
      ...lines.slice(0, -1),
      h_flex()
        .gap(8)
        .items_center()
        .child(div().flex_1().min_w(0).child(lines.at(-1)))
        .child(chip),
    ];
  }
  group(title, columns, items, t, demands, allPRs, cx) {
    const columnOf = (item) =>
      item.kind === "ticket"
        ? ticketOnlyColumn(item.data)
        : (this.merged && MERGED_COLUMN[item.data.column]) || item.data.column;
    const groups = columns
      .map((col) => {
        const inCol = items.filter((item) => columnOf(item) === col);
        if (col === "Done") return { col, items: this.done(inCol) };
        if (col === "Reported") {
          this.reportedTotal = inCol.length;
          return {
            col,
            items: this.showReported ? inCol : [],
            total: inCol.length,
          };
        }
        return { col, items: inCol };
      })
      .filter(
        (g) => (g.total ?? g.items.length) || !ONLY_WHEN_USED.includes(g.col),
      );
    const tray = (col) => col === "Ignored" && !this.showIgnored;
    this.groups.push(...groups.map((g) => (tray(g.col) ? [] : g.items)));
    this.groupMore.push(
      ...groups.map((g) =>
        g.col === "Reported"
          ? "work-reported-more"
          : g.col === "Done" && this.doneTotal > this.doneCount
            ? "work-done-more"
            : null,
      ),
    );
    this.groupSections.push(...groups.map(() => title));
    this.groupStacked.push(
      ...groups.map(
        (g, i) => i > 0 && STACKED_UNDER[g.col] === groups[i - 1].col,
      ),
    );

    const heading = h_flex()
      .on_size_change((size) => (this.measured.heading = size.height))
      .items_center()
      .gap(10)
      .pb(8)
      .border_b(1)
      .border_color(line(t))
      .child(div().flex_none().w(3).h(18).rounded(2).bg(t.accent))
      .child(
        div().text_size(16).font_semibold().text_color(ink(t)).child(title),
      )
      .child(pill(items.length, t.muted, t.canvas));
    const columnViews = [];
    groups.forEach(({ col, items }, i) => {
      const view = tray(col)
        ? this.tray(items, t)
        : this.column(title, col, items, t, demands, allPRs, cx);
      if (STACKED_UNDER[col] && groups[i - 1]?.col === STACKED_UNDER[col])
        columnViews.push(
          v_flex()
            .flex_1()
            .min_w(240)
            .max_w(420)
            .gap(8)
            .child(columnViews.pop())
            .child(view),
        );
      else columnViews.push(view);
    });
    const row = h_flex()
      .id("work-board-columns-" + title)
      .min_w(0)
      .flex_none()
      .flex_wrap()
      .items_start()
      .gap(8)
      .children(columnViews);
    return v_flex()
      .on_size_change((size) => this.measured.sections.set(title, size.height))
      .gap(10)
      .flex_none()
      .p(12)
      .rounded(10)
      .bg(mix(t.canvas, t.foreground, 0.015))
      .border_1()
      .border_color(line(t))
      .child(heading)
      .child(row);
  }
  done(items) {
    const recent = items.toSorted((a, b) =>
      b.data.mergedAt.localeCompare(a.data.mergedAt),
    );
    this.doneTotal = recent.length;
    return this.showAllDone ? recent : recent.slice(0, this.doneCount);
  }
  setIgnoredShown(show, cx) {
    this.showIgnored = show;
    this.refresh(cx);
  }
  tray(items, t) {
    const action = (_e, cx) => this.setIgnoredShown(true, cx);
    return this.hintable(
      h_flex()
        .id("work-ignored-tray")
        .flex_none()
        .items_center()
        .gap(7)
        .px(10)
        .py(8)
        .bg(panelBg(t))
        .rounded(8)
        .border_1()
        .border_color(line(t))
        .text_size(12)
        .font_semibold()
        .text_color(t.dim)
        .hover((s) => s.text_color(t.foreground).border_color(t.accent))
        .cursor_pointer()
        .tooltip("Show ignored reviews")
        .on_click(action)
        .child(div().flex_none().size(7).rounded_full().bg(t.dim))
        .child("Ignored")
        .child(pill(items.length, t.dim, panelBg(t)))
        .child(div().text_color(t.muted).child("›")),
      action,
      t,
    );
  }
  column(section, col, items, t, demands, allPRs, cx) {
    this.renderStep("column:" + col);
    const under = STACKED_UNDER[col];
    for (const item of items)
      this.cardColumns.set(item.id, {
        items,
        under: under && section + "/" + under,
      });
    const color = tone(t, col);
    const header = h_flex()
      .on_size_change((size) => (this.measured.header = size.height))
      .gap(7)
      .items_center()
      .px(2)
      .pb(8)
      .border_b(1)
      .border_color(line(t))
      .child(div().flex_none().size(7).rounded_full().bg(color))
      .child(
        div()
          .flex_1()
          .text_size(12)
          .font_semibold()
          .text_color(color)
          .child(col),
      )
      .when(col === "Ignored", (e) =>
        e.child(
          this.btn(
            "work-ignored-hide",
            "Hide",
            (_e, cx) => this.setIgnoredShown(false, cx),
            t,
          ),
        ),
      )
      .child(
        pill(
          col === "Reported" ? this.reportedTotal : items.length,
          items.length ? color : t.dim,
          panelBg(t),
        ),
      );
    const cards = v_flex()
      .id("work-col-" + section + "-" + col)
      .gap(CARD_GAP)
      .children(items.map((item) => this.card(item, t, demands)))
      .when(!items.length && col !== "Reported", (e) =>
        e.child(
          div()
            .px(2)
            .py(6)
            .text_size(11)
            .text_color(t.dim)
            .child("Nothing here"),
        ),
      );
    const moreLink = (id, label) => {
      const toggle = (_e, cx) => this.toggleMore(id, cx);
      return this.hintable(
        div()
          .id(id)
          .py(4)
          .text_center()
          .text_size(11)
          .rounded(6)
          .text_color(this.selected === id ? t.foreground : t.dim)
          .when(this.selected === id, (e) =>
            e.bg(mix(panelBg(t), t.accent, 0.15)),
          )
          .cursor_pointer()
          .hover((s) => s.text_color(t.foreground))
          .on_click(toggle)
          .child(label),
        toggle,
        t,
      );
    };
    const more =
      col === "Done" && this.doneTotal > 5
        ? moreLink(
            "work-done-more",
            this.showAllDone
              ? "Show fewer"
              : "Show " +
                  (this.doneTotal - this.doneCount) +
                  " more from the last " +
                  recentDays() +
                  " days",
          )
        : col === "Reported"
          ? moreLink(
              "work-reported-more",
              this.showReported
                ? "Hide reported"
                : "Show " + this.reportedTotal + " reported, not started",
            )
          : null;
    return v_flex()
      .on_size_change((size) =>
        this.measured.columns.set(section + "/" + col, size.height),
      )
      .flex_1()
      .min_w(240)
      .max_w(420)
      .gap(8)
      .p(8)
      .bg(panelBg(t))
      .rounded(8)
      .border_1()
      .border_color(line(t))
      .child(header)
      .child(cards)
      .when(Boolean(more), (e) => e.child(more));
  }
  // Ticket text arrives with the sync; render it as Markdown with HTML off and only https links opening.
  markdown(id, value, t) {
    if (!value) return caption("None", t);
    return TextView.markdown(id, value)
      .raw_html(false)
      .selectable(true)
      .text_size(13)
      .text_color(ink(t))
      .on_link_click((url, cx) => openURL(url, cx));
  }
  // Underlined tabs over the panel body; Tab flips them.
  detailTabs(t, ticket, pr) {
    if (!ticket || !pr) return null;
    const active = this.detailTab ?? "pr";
    const tab = (id, title, sub) => {
      const on = active === id;
      const action = (_e, cx) => {
        this.detailTab = id;
        this.detailEvent = null;
        this.refresh(cx);
      };
      return this.hintable(
        h_flex()
          .id("detail-tab-" + id)
          .gap(6)
          .items_center()
          .px(4)
          .pb(7)
          .mb(-1)
          .border_b(2)
          .border_color(on ? t.accent : mix(panelBg(t), t.canvas, 0))
          .cursor_pointer()
          .hover((s) => s.text_color(t.foreground))
          .on_click(action)
          .child(
            div()
              .text_size(13)
              .font_semibold()
              .text_color(on ? t.foreground : t.muted)
              .child(title),
          )
          .child(div().text_size(11).text_color(t.dim).child(sub)),
        action,
        t,
      );
    };
    return h_flex()
      .gap(18)
      .items_end()
      .border_b(1)
      .border_color(line(t))
      .child(tab("pr", "Pull request", "#" + pr.number))
      .child(tab("ticket", "Ticket", ticket.key))
      .child(div().flex_1())
      .child(div().pb(7).text_size(10).text_color(t.dim).child("⇥ to switch"));
  }
  prPanel(t, pr, ticket) {
    const kinds = {
      review: "Review requested",
      thread: "Thread reply",
      mention: "Mentioned",
      comment: "Comment",
    };
    const seenAt = (shared(SEEN) ?? {})[pr.id];
    const events = [...pr.events].sort((a, b) =>
      String(b.at).localeCompare(String(a.at)),
    );
    this.detailPR = pr;
    this.detailEvents = events;
    return v_flex()
      .flex_1()
      .h_full()
      .min_w(300)
      .max_w(520)
      .min_h(0)
      .bg(panelBg(t))
      .border_1()
      .rounded(8)
      .border_color(t.accent)
      .gap(10)
      .px(16)
      .py(12)
      .child(
        h_flex()
          .items_center()
          .gap(5)
          .child(
            this.cardLink(
              "detail-pr-link",
              div()
                .text_size(12)
                .font_semibold()
                .text_color(t.ansi14)
                .hover((s) => s.underline())
                .child((repoName(pr) || "PR") + " #" + pr.number),
              (cx) => openURL(pr.url, cx),
              t,
            ),
          )
          .child(div().flex_1())
          .when(pr.author?.login !== this.login, (e) =>
            e
              .child(
                this.btn(
                  "detail-seen",
                  "Mark seen · x",
                  (_e, cx) => this.mark(SEEN, this.item("pr", pr), true, cx),
                  t,
                ),
              )
              .child(
                this.btn(
                  "detail-ignore",
                  pr.column === "Ignored" ? "Stop ignoring · X" : "Ignore · X",
                  (_e, cx) => this.toggleIgnored(this.item("pr", pr), cx),
                  t,
                ),
              ),
          )
          .child(
            this.btn(
              "detail-close",
              "×",
              (_e, cx) => {
                this.detail = null;
                this.refresh(cx);
              },
              t,
            ),
          ),
      )
      .child(
        div()
          .font_semibold()
          .text_size(17)
          .text_color(ink(t))
          .child(pr.title ?? ""),
      )
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(pill(pr.column, tone(t, pr.column), panelBg(t)))
          .children(
            this.ticketPills(pr, t, panelBg(t)).map((pill, i) => {
              const key = prKeys(pr)[i];
              return this.cardLink(
                "detail-ticket-" + key,
                pill,
                (cx) => openURL(this.ticketURL(key), cx),
                t,
              );
            }),
          )
          .child(caption("@" + (pr.author?.login ?? ""), t)),
      )
      .when(Boolean(ticket), (e) => e.child(this.detailTabs(t, ticket, pr)))
      .child(
        v_flex()
          .id("work-board-detail-scroll")
          .flex_1()
          .px(8)
          .min_h(0)
          .gap(8)
          .overflow_y_scroll()
          .track_scroll(this.detailScroll)
          .child(
            div()
              .absolute()
              .left(0)
              .w(1)
              .top(this.detailAnchor ?? 0)
              .h(this.detailScroll.viewport_size().height),
          )
          .child(
            div()
              .pt(10)
              .pb(6)
              .border_b(1)
              .border_color(line(t))
              .text_size(11)
              .font_semibold()
              .text_color(t.dim)
              .on_size_change((size) => this.measureEventsTop(size))
              .child("Waiting for you"),
          )
          .when(!pr.activity, (e) =>
            e.child(caption("Discussion not synced yet", t)),
          )
          .when(Boolean(pr.activity) && !events.length, (e) =>
            e.child(
              caption(
                seenAt
                  ? "Nothing new since you marked it seen " +
                      age(seenAt) +
                      " ago"
                  : "Nothing waiting",
                t,
              ),
            ),
          )
          .children(
            events.map((ev, i) =>
              this.hintable(
                v_flex()
                  .id("event-" + i)
                  .on_size_change((size) => this.measureEvent(i, size))
                  .gap(4)
                  .px(11)
                  .py(9)
                  .bg(cardBg(t))
                  .rounded(7)
                  .border_1()
                  .border_color(this.detailEvent === i ? t.accent : line(t))
                  .when(this.detailEvent === i, (e) =>
                    e.bg(mix(cardBg(t), t.accent, 0.1)),
                  )
                  .when(this.yanked === "event-" + i, (e) =>
                    e.bg(mix(cardBg(t), t.accent, 0.45)),
                  )
                  .hover((s) => s.border_color(t.accent))
                  .cursor_pointer()
                  .on_click((_e, cx) => openURL(ev.url ?? pr.url, cx))
                  .child(
                    caption(
                      [
                        kinds[ev.kind],
                        ev.who && "@" + ev.who,
                        ev.path,
                        ev.at && age(ev.at) + " ago",
                      ]
                        .filter(Boolean)
                        .join(" · "),
                      t,
                    ),
                  )
                  .when(Boolean(ev.text) && ev.kind !== "review", (e) =>
                    e.child(
                      this.markdown("event-text-" + i, githubText(ev.text), t),
                    ),
                  ),
                (_e, cx) => openURL(ev.url ?? pr.url, cx),
                t,
              ),
            ),
          ),
      );
  }
  detailsPanel(t, snapshot, demands, prs, cx) {
    const issues = snapshot?.tickets?.issues ?? {};
    const pr = prs.find((p) => "pr-" + p.id === this.detail);
    const ticket = pr
      ? issues[prKeys(pr).find((k) => issues[k])]
      : issues[this.detail?.replace(/^ticket-/, "")];
    if (pr && (!ticket || this.detailTab !== "ticket"))
      return this.prPanel(t, pr, ticket);
    return ticket ? this.ticketPanel(t, ticket, pr, demands, prs) : null;
  }
  ticketPanel(t, p, pr, demands, prs) {
    const item = this.item("ticket", p);
    const url = this.tickets.url(p.key);
    const linked = linkMatches(item, demands);
    const thread = p.comment?.comments ?? [];
    this.detailEvents = thread.map((c) => ({
      ticket: true,
      url: c.id ? this.tickets.commentUrl(p.key, c.id) : url,
    }));
    const related = prs.filter((pr) => prKeys(pr).includes(p.key));
    const label = (text) =>
      div()
        .pt(10)
        .pb(6)
        .border_b(1)
        .border_color(line(t))
        .text_size(11)
        .font_semibold()
        .text_color(t.dim)
        .child(text);
    return v_flex()
      .flex_1()
      .h_full()
      .min_w(300)
      .max_w(520)
      .min_h(0)
      .bg(panelBg(t))
      .border_1()
      .rounded(8)
      .border_color(t.accent)
      .gap(10)
      .px(16)
      .py(12)
      .child(
        h_flex()
          .items_center()
          .gap(5)
          .child(
            this.cardLink(
              "detail-ticket-link",
              div()
                .text_size(12)
                .font_semibold()
                .text_color(t.ansi12)
                .hover((s) => s.underline())
                .child(p.key),
              (cx) => openURL(url, cx),
              t,
            ),
          )
          .child(div().flex_1())
          .child(
            this.btn(
              "detail-close",
              "×",
              (_e, cx) => {
                this.detail = null;
                this.refresh(cx);
              },
              t,
            ),
          ),
      )
      .child(
        div()
          .font_semibold()
          .text_size(17)
          .text_color(ink(t))
          .child(p.summary ?? p.key),
      )
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .when(Boolean(p.status?.name), (e) =>
            e.child(
              pill(p.status.name, tone(t, ticketOnlyColumn(p)), panelBg(t)),
            ),
          )
          .child(
            caption(
              [p.issuetype?.name, p.assignee?.displayName]
                .filter(Boolean)
                .join(" · "),
              t,
            ),
          ),
      )
      .when(Boolean(pr), (e) => e.child(this.detailTabs(t, p, pr)))
      .child(
        v_flex()
          .id("work-board-detail-scroll")
          .flex_1()
          .px(8)
          .min_h(0)
          .gap(8)
          .overflow_y_scroll()
          .track_scroll(this.detailScroll)
          .child(
            div()
              .absolute()
              .left(0)
              .w(1)
              .top(this.detailAnchor ?? 0)
              .h(this.detailScroll.viewport_size().height),
          )
          .child(
            v_flex()
              .gap(8)
              .on_size_change((size) => this.measureEventsTop(size))
              .child(label("Description"))
              .child(
                this.markdown("detail-description-" + p.key, p.description, t),
              )
              .when(Boolean(p.parent), (e) =>
                e.child(caption("Parent: " + (p.parent.key ?? ""), t)),
              )
              .when(Boolean(p.subtasks?.length), (e) =>
                e.child(
                  caption(
                    "Subtasks: " + p.subtasks.map((x) => x.key).join(", "),
                    t,
                  ),
                ),
              )
              .when(Boolean(p.issuelinks?.length), (e) =>
                e.child(
                  caption(
                    "Linked tickets: " +
                      p.issuelinks
                        .map((x) => x.key)
                        .filter(Boolean)
                        .join(", "),
                    t,
                  ),
                ),
              )
              .child(label("Comments")),
          )
          .when(!thread.length, (e) => e.child(caption("No comments", t)))
          .children(
            thread.map((c, i) =>
              v_flex()
                .on_size_change((size) => this.measureEvent(i, size))
                .gap(5)
                .px(11)
                .py(9)
                .bg(cardBg(t))
                .rounded(7)
                .border_1()
                .border_color(this.detailEvent === i ? t.accent : line(t))
                .when(this.detailEvent === i, (e) =>
                  e.bg(mix(cardBg(t), t.accent, 0.1)),
                )
                .when(this.yanked === "event-" + i, (e) =>
                  e.bg(mix(cardBg(t), t.accent, 0.45)),
                )
                .child(
                  caption(
                    [
                      c.author?.displayName ?? "Unknown",
                      c.created ? age(c.created) + " ago" : "",
                    ]
                      .filter(Boolean)
                      .join(" · "),
                    t,
                  ),
                )
                .child(
                  this.markdown(
                    "detail-comment-" + p.key + "-" + (c.id ?? i),
                    c.body,
                    t,
                  ),
                ),
            ),
          )
          .when((p.comment?.total ?? 0) > thread.length, (e) =>
            e.child(
              caption(
                "Older comments omitted; open " +
                  this.tickets.name +
                  " for the full thread.",
                t,
              ),
            ),
          )
          .when(!pr && related.length > 0, (e) =>
            e
              .child(label("Linked pull requests"))
              .children(
                related.map((pr) =>
                  this.btn(
                    "related-" + pr.id,
                    (pr.repository?.nameWithOwner ?? "") +
                      " #" +
                      pr.number +
                      " · " +
                      pr.column,
                    (_e, cx) => openURL(pr.url, cx),
                    t,
                  ),
                ),
              ),
          )
          .when(linked.length > 0, (e) =>
            e.child(label("Workspaces")).children(
              linked
                .filter((d) => spaces().some((s) => s.id === d.space))
                .map((d, i) =>
                  this.btn(
                    "jump-" + i,
                    h_flex()
                      .gap(6)
                      .items_center()
                      .child(workspacesIcon(t, d.space, panelBg(t)))
                      .child(d.branch),
                    () => this.jump(d),
                    t,
                  ),
                ),
            ),
          ),
      );
  }
  syncPanel(t, snapshot, syncing, cx) {
    const m = snapshot?.metrics;
    const source = (name, s, calls) =>
      v_flex()
        .gap(2)
        .min_w(220)
        .child(
          div()
            .font_semibold()
            .text_color(s?.error ? t.blocked : t.foreground)
            .child(
              name +
                " · " +
                (s?.error ? "failing" : s?.lastSuccess ? "ok" : "not synced"),
            ),
        )
        .child(caption("Last success: " + when(s?.lastSuccess), t))
        .child(caption("Last attempt: " + when(s?.lastAttempt), t))
        .child(caption("CLI calls last cycle: " + (calls ?? 0), t))
        .when(Boolean(s?.error), (e) =>
          e.child(div().text_size(11).text_color(t.blocked).child(s.error)),
        );
    return v_flex()
      .gap(8)
      .p(10)
      .bg(t.surface)
      .rounded(6)
      .child(
        h_flex()
          .gap(24)
          .items_start()
          .child(
            source(
              "GitHub" +
                (snapshot?.github?.login ? " @" + snapshot.github.login : ""),
              snapshot?.github,
              m?.githubCalls,
            ).child(
              caption(
                "GraphQL cost: " +
                  (snapshot?.github?.cost ?? "—") +
                  " · " +
                  (snapshot?.github?.prs?.length ?? 0) +
                  " PRs",
                t,
              ),
            ),
          )
          .child(
            source(
              this.tickets?.name ?? "Tickets",
              snapshot?.tickets,
              m?.ticketCalls,
            ).child(
              caption(
                (snapshot?.tickets?.assigned?.length ?? 0) + " tickets",
                t,
              ),
            ),
          )
          .child(
            v_flex()
              .gap(2)
              .child(
                div()
                  .font_semibold()
                  .text_color(t.foreground)
                  .child(syncing ? "Sync running" : "Idle"),
              )
              .child(
                caption(
                  "Last cycle: " +
                    when(m?.checked) +
                    (m?.duration
                      ? " · " + (m.duration / 1000).toFixed(1) + "s"
                      : ""),
                  t,
                ),
              )
              .child(
                caption(
                  "Refreshes every 5 min while focused, 15 min otherwise",
                  t,
                ),
              ),
          ),
      )
      .child(
        h_flex()
          .gap(6)
          .child(
            this.btn(
              "sync-now",
              syncing ? "Syncing…" : "Sync now",
              () => {
                if (!syncing) setShared(REFRESH, Date.now());
              },
              t,
            ),
          )
          .child(
            this.btn(
              "sync-log",
              "Open log",
              (_e, cx) =>
                cx.spawn(async () => {
                  await exec(
                    ...openCommand(
                      window()?.platform,
                      appHome() + "/logs/mods.log",
                    ),
                  );
                }),
              t,
            ),
          ),
      );
  }
  // Nonempty columns in drawing order, tagged with their section; a stacked column joins the one above it.
  navColumns() {
    const sections = this.groupSections ?? [];
    const cols = [];
    (this.groups ?? []).forEach((items, i) => {
      const more = this.groupMore?.[i];
      const own = more ? [...items, { id: more, kind: "more" }] : items;
      const last = cols.at(-1);
      if (this.groupStacked?.[i] && last) last.items = [...last.items, ...own];
      else
        cols.push({
          items: own,
          section: sections[i],
          pos: last?.section === sections[i] ? last.pos + 1 : 0,
        });
    });
    return cols.filter((c) => c.items.length);
  }
  // The nonempty column nearest the same drawn position in the section above or below, or null at the edge.
  verticalNeighbor(col, delta) {
    const cols = this.navColumns();
    const sections = [...new Set(cols.map((c) => c.section))];
    const target = sections[sections.indexOf(col.section) + delta];
    if (!target) return null;
    const theirs = cols.filter((c) => c.section === target);
    const distance = (c) => Math.abs(c.pos - col.pos);
    return theirs.reduce((best, c) =>
      distance(c) < distance(best) ? c : best,
    );
  }
  // Expands or collapses the column under a "Show more" link; expanding focuses the first card it revealed.
  toggleMore(id, cx) {
    const key = MORE_TOGGLES[id];
    this[key] = !this[key];
    if (this[key])
      this.revealFrom = { id, row: id === "work-done-more" ? 5 : 0 };
    this.refresh(cx);
  }
  focusRevealed() {
    if (!this.revealFrom) return;
    const { id, row } = this.revealFrom;
    this.revealFrom = null;
    const card = this.groups[this.groupMore.indexOf(id)]?.[row];
    if (card) this.selected = card.id;
    this.reveal(this.selected);
  }
  currentColumn() {
    return this.navColumns().find((c) =>
      c.items.some((i) => i.id === this.selected),
    );
  }
  pick(col, row, cx) {
    const was = this.selected;
    this.selected =
      col.items[Math.max(0, Math.min(row, col.items.length - 1))].id;
    this.reveal(this.selected);
    const views = [was, this.selected].map((id) => this.cardViews.get(id));
    if (this.query || this.detail || views.some((v) => !v))
      return this.refresh(cx);
    views.forEach((v) => cx.notify(v));
  }
  refresh(cx) {
    cx.notify();
    this.notifyCards(cx);
    this.cardsFresh = true;
  }
  notifyCards(cx) {
    for (const view of this.cardViews.values()) cx.notify(view);
  }
  // Card views can only be made outside render, so new cards draw inline until the next tick.
  syncCards(cx) {
    const rendered = this.renderedCards ?? new Map();
    for (const [id, view] of this.cardViews)
      if (!rendered.has(id)) {
        view.release();
        this.cardViews.delete(id);
      }
    // An interrupted render still names the cards it reached, so each try converts more of them.
    const missing = [...this.pendingCards].filter(
      (id) => this.cardInputs.has(id) && !this.cardViews.has(id),
    );
    this.pendingCards.clear();
    for (const id of missing)
      this.cardViews.set(id, cx.new(CardView, { board: this.boardId, id }));
    if (missing.length) cx.notify();
    if (this.cardsDirty) {
      this.cardsDirty = false;
      this.notifyCards(cx);
    }
  }
  cardSpans(col) {
    let top = 0;
    return col.items.map((item) => {
      const bottom = top + (this.heights.get(item.id) ?? 0);
      const span = { top, bottom };
      top = bottom + CARD_GAP;
      return span;
    });
  }
  rowBeside(from, row, to) {
    const current = this.cardSpans(from)[row];
    const middle = (current.top + current.bottom) / 2;
    const spans = this.cardSpans(to);
    const beside = spans.findIndex((span) => middle <= span.bottom + CARD_GAP);
    return beside === -1 ? spans.length - 1 : beside;
  }
  move(key, cx) {
    const cols = this.navColumns();
    if (!cols.length) return;
    const col = this.currentColumn();
    if (!col) return this.pick(cols[0], 0, cx);
    const row = col.items.findIndex((i) => i.id === this.selected);
    if (key === "h" || key === "l") {
      const next =
        cols[
          cols.indexOf(cols.find((c) => c.items[0].id === col.items[0].id)) +
            (key === "l" ? 1 : -1)
        ];
      if (next?.section === col.section)
        this.pick(next, this.rowBeside(col, row, next), cx);
      return;
    }
    const down = key === "j",
      nextRow = row + (down ? 1 : -1);
    if (nextRow >= 0 && nextRow < col.items.length)
      return this.pick(col, nextRow, cx);
    const next = this.verticalNeighbor(col, down ? 1 : -1);
    if (next) this.pick(next, down ? 0 : next.items.length - 1, cx);
  }
  lineEdge(delta, cx) {
    const col = this.currentColumn();
    if (!col) return;
    const row = col.items.findIndex((i) => i.id === this.selected);
    const same = this.navColumns().filter((c) => c.section === col.section);
    this.pick(delta < 0 ? same[0] : same.at(-1), row, cx);
  }
  edge(delta, cx) {
    let col = this.currentColumn() ?? this.navColumns()[0];
    if (!col) return;
    for (let next = col; next; next = this.verticalNeighbor(col, delta))
      col = next;
    this.pick(col, delta < 0 ? 0 : col.items.length - 1, cx);
  }
  // ScrollHandle has no setter: park an invisible viewport-tall anchor at the target and reveal it.
  scrollDetail(y, cx) {
    const s = this.detailScroll;
    const max = Math.max(0, s.content_size().height - s.viewport_size().height);
    this.detailAnchor = Math.max(0, Math.min(max, y));
    s.scroll_to_item(0);
    this.refresh(cx);
  }
  pageDetail(direction, cx) {
    const s = this.detailScroll;
    this.scrollDetail(
      s.offset().y + (direction * s.viewport_size().height) / 2,
      cx,
    );
  }
  measureEventsTop(size) {
    this.eventsTop = size.height / (settings().zoom ?? 1) + 8;
  }
  measureEvent(i, size) {
    (this.eventHeights ??= [])[i] = size.height / (settings().zoom ?? 1);
  }
  eventSpan(i) {
    const h = this.eventHeights ?? [];
    let top = this.eventsTop ?? 0;
    for (let j = 0; j < i; j++) top += (h[j] ?? 0) + 8;
    return [top, top + (h[i] ?? 0)];
  }
  // A comment taller than the panel is scrolled through before j / k leave it.
  stepEvent(delta, count, cx) {
    const s = this.detailScroll,
      view = s.viewport_size().height,
      off = s.offset().y;
    const at = this.detailEvent;
    if (at != null) {
      const [top, bottom] = this.eventSpan(at);
      if (delta > 0 && bottom > off + view + 1)
        return this.scrollDetail(Math.min(off + view / 2, bottom - view), cx);
      if (delta < 0 && top < off - 1)
        return this.scrollDetail(Math.max(off - view / 2, top), cx);
    }
    const next = Math.max(0, Math.min(count - 1, (at ?? -1) + delta));
    this.detailEvent = next;
    const [top, bottom] = this.eventSpan(next);
    if (top < off || bottom > off + view)
      this.scrollDetail(
        delta > 0 || bottom - top <= view ? top : bottom - view,
        cx,
      );
    this.refresh(cx);
  }
  renderStep(phase) {
    this.trail?.steps.push({ phase, at: Date.now() });
  }
  render(cx) {
    const t = theme(),
      snapshot = visibleSnapshot(),
      syncing = shared(LEASE)?.expires > Date.now();
    this.config = shared(CONFIG) ?? this.config;
    repoAliases = Object.entries(this.config?.github?.repoAliases ?? {});
    this.login = snapshot?.github?.login;
    if (this.lastScope && this.lastScope !== snapshot?.scope) {
      this.detail = null;
      this.selected = null;
    }
    this.lastScope = snapshot?.scope;
    const demands = workspaceDemands();
    this.renderStep("cards");
    const cards = boardCards(snapshot);
    const allPRs = [...cards.mine, ...cards.reviews];
    this.groups = [];
    this.groupSections = [];
    this.groupMore = [];
    this.groupStacked = [];
    this.cardColumns.clear();
    this.labels = hintLabels(this.targetCount ?? 0);
    this.cardInputs = new Map();
    this.targets = [];
    const work = workCards(cards.mine, cards.tickets)
      .map(({ pr, ticket }) =>
        pr ? this.item("pr", pr, ticket) : this.item("ticket", ticket),
      )
      .filter(
        (i) =>
          !this.actionOnly ||
          (i.kind === "pr" && ATTENTION.mine.includes(i.data.column)),
      );
    const reviews = cards.reviews
      .map((p) => this.item("pr", p))
      .filter(
        (i) =>
          (!this.actionOnly || ATTENTION.reviews.includes(i.data.column)) &&
          (this.showReviewed || i.data.column !== "Reviewed"),
      );
    this.renderStep("groups");
    const columns = div().flex_1().h_full().min_w(0).min_h(0);
    const main = v_flex()
      .id("work-board-main-scroll")
      .size_full()
      .min_h(0)
      .gap(18)
      .p(12)
      .overflow_y_scroll()
      .track_scroll(this.mainScroll)
      .relative()
      .child(
        div()
          .absolute()
          .left(0)
          .w(1)
          .top(this.mainAnchor ?? 0)
          .h(this.mainScroll.viewport_size().height),
      );
    const attention = attentionCount(snapshot);
    if (this.actionOnly && !attention)
      main.child(
        div()
          .py(40)
          .text_center()
          .text_size(13)
          .text_color(t.dim)
          .child("Nothing needs you right now"),
      );
    if (this.merged)
      main.child(
        this.group(
          "My work",
          MERGED.filter((c) => !this.actionOnly || ATTENTION.mine.includes(c)),
          [
            ...work,
            ...reviews.filter(
              (i) =>
                MERGED_COLUMN[i.data.column] || i.data.column === "Ignored",
            ),
          ],
          t,
          demands,
          allPRs,
          cx,
        ),
      );
    else if (["All", "My work"].includes(this.section))
      main.child(
        this.group(
          "My work",
          WORK.filter((c) => !this.actionOnly || ATTENTION.mine.includes(c)),
          work,
          t,
          demands,
          allPRs,
          cx,
        ),
      );
    if (!this.merged && ["All", "Reviews"].includes(this.section))
      main.child(
        this.group(
          "PRs I'm reviewing",
          REVIEWERS.filter(
            (c) =>
              (this.showReviewed || c !== "Reviewed") &&
              (!this.actionOnly || ATTENTION.reviews.includes(c)),
          ),
          reviews,
          t,
          demands,
          allPRs,
          cx,
        ),
      );
    this.focusRevealed();
    this.renderStep("detail");
    const detail = this.tickets
      ? this.detailsPanel(t, snapshot, demands, allPRs, cx)
      : null;
    this.renderStep("view");
    const view = v_flex()
      .id("work-board-root")
      .key_context("WorkBoard")
      .on_action("work_detail_tab", (_e, cx) =>
        this.act("detailTab", "tab", cx),
      )
      .relative()
      .track_focus(this.focus)
      .on_mouse_down("left", () => {
        if (!this.cmd) this.focus.focus();
      })
      .size_full()
      .min_h(0)
      .bg(t.canvas)
      .text_size(13)
      .on_key_down((e, cx) => {
        if (this.cmd === ":") {
          const step = {
            down: 1,
            "ctrl-n": 1,
            up: -1,
            "ctrl-p": -1,
          }[e.keystroke];
          if (step) {
            this.complete(step, cx);
            cx.stop_propagation();
            return;
          }
        }
        if (this.cmd) {
          if (e.key === "escape" || e.keystroke === "escape") {
            this.closeCmd(cx, true);
            cx.stop_propagation();
          }
          return;
        }
        if (this.hinting) {
          this.hintKey(e.keystroke, cx);
          cx.stop_propagation();
          return;
        }
        if (this.key(e.keystroke, e.key_char, cx)) cx.stop_propagation();
      })
      .child(
        v_flex()
          .gap(7)
          .p(10)
          .bg(t.chrome)
          .border_b(1)
          .border_color(t.border)
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(
                h_flex()
                  .gap(2)
                  .p(2)
                  .rounded(6)
                  .border_1()
                  .border_color(line(t))
                  .children(
                    [
                      ["Sections", false],
                      ["Merged", true],
                    ].map(([name, merged]) =>
                      this.btn(
                        "layout-" + name,
                        name,
                        (_e, cx) => {
                          if (this.merged !== merged)
                            this.act("layout", null, cx);
                        },
                        t,
                        this.merged === merged,
                      ),
                    ),
                  ),
              )
              .children(
                this.merged
                  ? []
                  : [div().flex_none().w(1).h(18).mx(6).bg(line(t))],
              )
              .children(
                Object.entries(
                  this.merged
                    ? {}
                    : {
                        All: work.length + reviews.length,
                        "My work": work.length,
                        Reviews: reviews.length,
                      },
                ).map(([name, count]) =>
                  this.btn(
                    "filter-" + name,
                    h_flex()
                      .gap(6)
                      .items_center()
                      .child(name)
                      .child(pill(count, t.muted, t.chrome).rounded_full()),
                    (_e, cx) => {
                      this.section = name;
                      this.refresh(cx);
                    },
                    t,
                    this.section === name,
                  ),
                ),
              )
              .child(div().flex_none().w(1).h(18).mx(6).bg(line(t)))
              .child(this.attentionToggle(t, attention))
              .child(div().flex_1())
              .child(
                this.btn(
                  "work-help",
                  "?",
                  (_e, cx) => this.act("help", null, cx),
                  t,
                ),
              )
              .child(
                this.btn(
                  "work-sync-status",
                  syncing ? "Syncing…" : "Sync details",
                  (_e, cx) => {
                    this.showSync = !this.showSync;
                    this.refresh(cx);
                  },
                  t,
                  this.showSync,
                ),
              ),
          )
          .child(
            h_flex()
              .gap(12)
              .items_center()
              .child(
                div()
                  .text_size(11)
                  .text_color(snapshot?.github?.error ? t.blocked : t.dim)
                  .tooltip(
                    "Last sync cycle: " +
                      (snapshot?.metrics?.githubCalls ?? 0) +
                      " GitHub CLI calls · Discovery GraphQL cost: " +
                      (snapshot?.github?.cost ?? "—"),
                  )
                  .child(
                    "GitHub" +
                      (snapshot?.github?.login
                        ? " · @" + snapshot.github.login
                        : "") +
                      " · " +
                      statusLabel(snapshot?.github),
                  ),
              )
              .child(
                div()
                  .text_size(11)
                  .text_color(snapshot?.tickets?.error ? t.blocked : t.dim)
                  .tooltip(
                    "Last sync cycle: " +
                      (snapshot?.metrics?.ticketCalls ?? 0) +
                      " " +
                      (this.tickets?.name ?? "ticket") +
                      " CLI calls",
                  )
                  .child(
                    (this.tickets?.name ?? "Tickets") +
                      " · " +
                      statusLabel(snapshot?.tickets),
                  ),
              ),
          )
          .when(this.showSync, (e) =>
            e.child(this.syncPanel(t, snapshot, syncing, cx)),
          ),
      )
      .child(
        h_flex()
          .items_start()
          .flex_1()
          .min_h(0)
          .min_w(0)
          .child(columns.child(main))
          .when(Boolean(detail), (e) => e.child(detail)),
      )
      .when(Boolean(this.statusLine(t)), (e) => e.child(this.statusLine(t)))
      .when(this.cmd === ":", (e) => e.child(this.commandLine(t)))
      .when(this.pendingG, (e) => e.child(this.whichKey("g", t)));
    this.targetCount = this.targets.length;
    this.renderedCards = this.cardInputs;
    // A render nobody asked the cards to follow (new data, theme) reaches them on the next tick.
    if (!this.cardsFresh) this.cardsDirty = true;
    this.cardsFresh = false;
    return view;
  }
}
