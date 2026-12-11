// The work board's keybinds, laid out like Herdr's help. The board passes them as props().groups.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, setShared } from "herdr";

const matches = (row, filter) =>
  !filter || `${row.help} ${row.search ?? ""}`.toLowerCase().includes(filter);

export class BoardHelp extends View {
  init(_props, cx) {
    this.filter = "";
    this.input = InputState.new({ placeholder: "Type to filter…" });
    this.input.on("change", (_e, cx) => {
      this.filter = this.input.value().toLowerCase();
      cx.notify();
    });
    this.input.focus();
  }

  // The board watches this to take focus back.
  close() {
    setShared("hubboard.help-closed", Date.now());
  }

  render() {
    const t = theme();
    const close = () => closeOverlay(props().overlay);
    const groups = props()
      .groups.map((g) => ({
        ...g,
        rows: g.rows.filter((row) => matches(row, this.filter)),
      }))
      .filter((g) => g.rows.length > 0);
    const row = ({ keys, help }) =>
      h_flex()
        .h(24)
        .px(8)
        .items_center()
        .child(div().w(190).text_color(t.accent).child(keys))
        .child(div().text_color(t.foreground).child(help));
    const group = ({ name, rows }) =>
      v_flex()
        .child(
          div()
            .pb(2)
            .text_size(11.5)
            .font_medium()
            .text_color(t.dim)
            .child(name),
        )
        .children(rows.map(row));

    return v_flex()
      .size_full()
      .min_h(0)
      .p(18)
      .gap(14)
      .bg(t.popover)
      .text_size(12)
      .child(
        h_flex()
          .h(22)
          .items_center()
          .justify_between()
          .child(
            div()
              .text_size(15)
              .font_semibold()
              .text_color(t.foreground)
              .child("Keybinds"),
          )
          .child(
            div()
              .id("board-help-esc")
              .px(6)
              .py(2)
              .rounded(5)
              .text_size(11)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(close)
              .child("Esc"),
          ),
      )
      .child(
        Input.new(this.input)
          .h(36)
          .flex_none()
          .px(10)
          .rounded(9)
          .border_1()
          .border_color(t.accent)
          .bg(t.background)
          .text_size(12.8)
          .text_color(t.foreground),
      )
      .child(
        v_flex()
          .id("board-help-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .gap(10)
          .children(groups.map(group)),
      );
  }
}
