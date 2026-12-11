import { div } from "gpui-kit";
import { h_flex, TextView } from "gpui-base";
import { mix, cardBg } from "./theme.js";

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
export const setSearchTone = (tone) => {
  searchTone = tone;
};

export { highlightWrapped, highlight };
