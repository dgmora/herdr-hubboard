import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, setShared, theme, layout, keys } from "herdr";
import { bindingLabel } from "./model.js";
import {
  LEASE,
  PAUSED,
  visibleSnapshot,
  findNode,
  attentionCount,
  boardShown,
  showBoard,
} from "./sync.js";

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
const toggleHint = () => {
  const key = bindingLabel(keys(), "hubboard.toggle-board");
  return key ? " · " + key : "";
};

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
              .bg(t.blocked)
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
