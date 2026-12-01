/**
 * Reply Annotations — the data behind the button.
 *
 * What a test can call without a host: what an excerpt is (the selected text,
 * capped), what one chip sends, which chip a click belongs to, and how replies
 * become draft chips. Nothing is kept between inserts.
 */

/** Longest excerpt one reply keeps, in characters. */
export const MAX_EXCERPT_CHARS = 2000;

/**
 * Where a chip sits in a draft snapshot's `text`: the host's stand-in for an
 * atomic chip (`PLUGIN_DRAFT_MARK_CHAR` in `@pi-desktop/plugin-sdk`). A
 * renderer module reaches the SDK only through the host's React import map, so
 * the character is written out here.
 */
export const DRAFT_MARK = "\uFFFC";

/** Plugin marks one draft shows before the host folds the rest (`PLUGIN_DRAFT_MAX_MARKS`). */
export const MAX_MARKS = 8;

/**
 * `text` trimmed and cut to `max` characters, with a trailing ellipsis when it
 * was longer. Counts code points, so a selection never ends mid-surrogate.
 */
export function clampExcerpt(text, max = MAX_EXCERPT_CHARS) {
  const value = String(text ?? "").trim();
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  return `${chars.slice(0, max).join("")}…`;
}

/**
 * `excerpt` as a Markdown blockquote: every line `> `-prefixed, blank lines
 * kept as `>` so paragraphs survive, trailing blank lines dropped.
 */
export function quoteLines(excerpt) {
  const lines = String(excerpt ?? "").replace(/\r\n?/g, "\n").split("\n");
  while (lines.length > 0 && lines.at(-1).trim() === "") lines.pop();
  return lines.map((line) => (line.trim() === "" ? ">" : `> ${line}`)).join("\n");
}

/**
 * What one chip sends in place of itself: the quoted passage, then the answer
 * the user wrote. The chip shows only its label, so this is where the text
 * actually travels to the model.
 */
/** The rail drawn in front of every quoted line. */
export const QUOTE_RAIL = "▍";

const ANSWER_LABEL = "我的回复：";

/**
 * One chip's text.
 *
 * A user message is rendered as plain text in this host — no Markdown at all —
 * so `> quote` and `**bold**` would show up literally. The separation therefore
 * has to be drawn with characters: a `▍` rail per quoted line, a blank line, and
 * a `我的回复：` label in front of the answer. It reads the same whatever the
 * renderer does with it, and the model still sees an unambiguous boundary.
 */
export function replySendText(item) {
  const quote = clampExcerpt(item?.excerpt);
  const comment = String(item?.comment ?? "").trim();
  const rail = quote
    .split("\n")
    .map((line) => (line.trim() === "" ? QUOTE_RAIL : `${QUOTE_RAIL} ${line}`))
    .join("\n");
  if (!comment) return rail;
  return `${rail}\n\n${ANSWER_LABEL}${comment}`;
}

/** Labels and rails an older build may have written, still read back. */
const QUOTE_LABELS = ["**引用：**", "引用："];
const ANSWER_LABELS = [ANSWER_LABEL, "**我的回复：**", "我的回复："];

/**
 * The `引用 N` label a composer chip carries. A plugin-mark chip's accessible
 * name is `<label> — <origin>` (the plugin id), so the label is what stands
 * before the separator.
 */
export function chipLabel(ariaLabel) {
  const text = String(ariaLabel ?? "");
  const head = text.split(" \u2014 ")[0].trim();
  return head.startsWith("引用 ") ? head : null;
}

/**
 * `text` with `count` chips appended, each on its own paragraph: what the user
 * typed and what the chip expands into must not run together once the prompt is
 * assembled.
 */
function withChips(text, count) {
  const chips = Array.from({ length: count }, () => DRAFT_MARK).join("\n\n");
  const body = text.replace(/\s+$/, "");
  return body ? `${body}\n\n${chips}` : chips;
}

/** Whether a draft mark is one of this plugin's own `引用` chips. */
function isOurMark(mark, pluginId) {
  if (mark?.kind !== "plugin") return false;
  if (typeof mark.label !== "string" || !mark.label.startsWith("引用 ")) return false;
  // Older snapshots may omit `pluginId`; the label prefix is then the only
  // evidence, and no other plugin writes that prefix.
  return mark.pluginId === undefined || mark.pluginId === pluginId;
}

/**
 * Every mark the draft holds, as `replaceDraft` takes it, with this plugin's own
 * chips **renumbered 1..k in draft order**. Renumbering is what keeps the labels
 * unique after a chip in the middle is deleted: the next write always states the
 * whole list, so `引用 1, 引用 2` can never become `引用 2, 引用 2`. Host chips
 * are passed back by `id` and left alone.
 */
function renumberMarks(marks, pluginId) {
  let seen = 0;
  const next = marks.map((mark) => {
    // A mark without its `send` cannot be restated, so it is kept by id: losing
    // a chip's content to a renumber would be far worse than a stale label.
    if (!isOurMark(mark, pluginId) || typeof mark.send !== "string") return { id: mark.id };
    seen += 1;
    return { label: `引用 ${seen}`, send: mark.send };
  });
  return { marks: next, count: seen };
}

/**
 * The draft an insert writes: the user's text untouched, one `引用 N` chip
 * appended per reply, and every earlier chip renumbered to match what the draft
 * will actually show. Each chip's `send` is `replySendText`, so the composer
 * stays compact while the prompt still carries every quote and answer.
 *
 * Returns `null` for no replies.
 */
export function draftWithMarks(snapshot, items, pluginId) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length === 0) return null;
  const text = typeof snapshot?.text === "string" ? snapshot.text : "";
  const existing = Array.isArray(snapshot?.marks) ? snapshot.marks.filter(Boolean) : [];
  const { marks, count } = renumberMarks(existing, pluginId);
  return {
    text: withChips(text, list.length),
    marks: [
      ...marks,
      ...list.map((item, index) => ({
        label: `引用 ${count + index + 1}`,
        send: replySendText(item),
      })),
    ],
  };
}

/**
 * The draft with one already-placed chip rewritten in place: the chip keeps its
 * position and the draft keeps its chip count, only what it sends changes —
 * and the labels are renumbered so they still match the visible order. Returns
 * `null` when the draft no longer holds that chip.
 */
export function replaceMarkDraft(snapshot, label, item, pluginId) {
  const marks = Array.isArray(snapshot?.marks) ? snapshot.marks.filter(Boolean) : [];
  const index = marks.findIndex((mark) => isOurMark(mark, pluginId) && mark.label === label);
  if (index < 0) return null;
  const text = typeof snapshot?.text === "string" ? snapshot.text : "";
  const next = marks.map((mark, position) => {
    if (position === index) return { label, send: replySendText(item) };
    if (!isOurMark(mark, pluginId) || typeof mark.send !== "string") return { id: mark.id };
    return { label: mark.label, send: mark.send };
  });
  return { text, marks: next };
}

/**
 * The chips a draft snapshot holds, in draft order: `{ label, send }` for each
 * of this plugin's own marks. This is the single source the overlay reads, so a
 * deleted or renumbered chip is reflected without any state of its own.
 */
export function draftChips(snapshot, pluginId) {
  const marks = Array.isArray(snapshot?.marks) ? snapshot.marks : [];
  return marks
    .filter((mark) => isOurMark(mark, pluginId) && typeof mark.send === "string")
    .map((mark) => ({ label: mark.label, send: mark.send }));
}

/**
 * A chip's `send` text taken apart again: the quoted passage, and the answer the
 * user wrote under it. The two are what the edit dialog is seeded with, so this
 * has to invert `replySendText` exactly.
 */
export function splitReplySend(send) {
  const lines = String(send ?? "").replace(/\r\n?/g, "\n").split("\n");
  let index = 0;
  // The `引用：` label is optional so a chip written by an older build still
  // reads back.
  if (QUOTE_LABELS.includes(lines[0]?.trim())) index = 1;
  const quoted = [];
  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (trimmed === "" && quoted.length === 0) break;
    if (trimmed === QUOTE_RAIL) quoted.push("");
    else if (trimmed.startsWith(`${QUOTE_RAIL} `)) quoted.push(line.slice(line.indexOf(QUOTE_RAIL) + QUOTE_RAIL.length + 1));
    else if (trimmed === ">") quoted.push("");
    else if (line.startsWith("> ")) quoted.push(line.slice(2));
    else break;
    index += 1;
  }
  const rest = lines.slice(index);
  const answerIndex = rest.findIndex((line) => {
    const text = line.trimStart();
    return ANSWER_LABELS.some((label) => text.startsWith(label));
  });
  if (answerIndex >= 0) {
    const line = rest[answerIndex];
    const label = ANSWER_LABELS.find((candidate) => line.trimStart().startsWith(candidate));
    return { excerpt: quoted.join("\n"), comment: line.slice(line.indexOf(label) + label.length).trim() };
  }
  return { excerpt: quoted.join("\n"), comment: rest.join("\n").trim() };
}
