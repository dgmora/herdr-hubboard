import { div } from "gpui-kit";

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
const BADGE_TONE = {
  gray: "muted",
  blue: "ansi4",
  orange: "ansi3",
  green: "ansi2",
  red: "ansi1",
  purple: "#8957e5", // GitHub's merged purple, not a theme key
};

export {
  BADGE_TONE,
  tone,
  mix,
  ink,
  panelBg,
  line,
  cardBg,
  pill,
  button,
  text,
  caption,
};
