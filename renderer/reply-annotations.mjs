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
/** The rail an older build drew; read back so those chips still edit. */
export const QUOTE_RAIL = "▍";

/** The label an older build put in front of the answer; stripped when reading. */
const LEGACY_ANSWER_LABELS = ["我的回复：", "**我的回复：**"];

/** The blank line between the quoted passage and the answer. */
const BLOCK_GAP = "\n\n";

/**
 * A zero-width marker in front of the answer. Nothing visible, but it tells the
 * two halves apart when a chip is edited: the blank line alone cannot, because a
 * quoted passage may itself contain one.
 */
const ANSWER_MARK = "\u200B";

/**
 * One chip's text: the quoted passage exactly as it was selected, a blank line,
 * then the answer. No symbols in front of either half.
 *
 * A user message is rendered as plain text in this host — no Markdown at all —
 * so the blank line is the only separator available, and it is also what
 * `splitReplySend` uses to tell the two halves apart when a chip is edited.
 *
 * The text ends with two newlines: the gap between this chip and whatever the
 * user types after it. A host that trims the prompt drops them when the chip is
 * last, which is exactly right.
 */
export function replySendText(item) {
  const quote = clampExcerpt(item?.excerpt);
  const comment = String(item?.comment ?? "").trim();
  if (!quote) return comment ? `${ANSWER_MARK}${comment}${BLOCK_GAP}` : "";
  // The marker goes in even with no answer, so a passage that has its own blank
  // lines still reads back whole.
  if (!comment) return `${quote}${BLOCK_GAP}${ANSWER_MARK}${BLOCK_GAP}`;
  return `${quote}${BLOCK_GAP}${ANSWER_MARK}${comment}${BLOCK_GAP}`;
}

/** Labels and rails an older build may have written, still read back. */
const QUOTE_LABELS = ["**引用：**", "引用："];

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
 * `text` with `count` chips placed next to the chips already there.
 *
 * A plugin cannot read the composer caret, so "where the user is" is not
 * available; the closest thing is the end of the chip run. A new chip therefore
 * lands right after the last existing chip — the neighbour the user asked for —
 * and only falls to the end of the draft when there is no chip yet.
 *
 * No newline is added between chips: each chip's own text ends with a blank
 * line, so the block after it still starts a paragraph of its own.
 */
function withChips(text, count) {
  const chips = Array.from({ length: count }, () => DRAFT_MARK).join("");
  const lastChip = text.lastIndexOf(DRAFT_MARK);
  if (lastChip >= 0) {
    const at = lastChip + 1;
    return `${text.slice(0, at)}${chips}${text.slice(at)}`;
  }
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
 * user wrote under it. The two are what the edit dialog is seeded with.
 *
 * The current shape is `quote` + blank line + `answer`. Anything older — a
 * `▍` rail, a `> ` blockquote, a `我的回复：` label — is still understood, so a
 * chip written by an earlier build keeps editing correctly.
 */
export function splitReplySend(send) {
  const lines = String(send ?? "").replace(/\r\n?/g, "\n").split("\n");
  const isRail = (line) => line === QUOTE_RAIL || line.startsWith(`${QUOTE_RAIL} `);
  const isQuoteMark = (line) => line.trim() === ">" || line.startsWith("> ");
  const isLabel = (line) => QUOTE_LABELS.includes(line.trim());

  if (lines.some((line) => isRail(line) || isQuoteMark(line) || isLabel(line))) {
    return legacySplit(lines, { isRail, isQuoteMark, isLabel });
  }

  // The answer starts at the marked line; without the mark, at the first blank
  // line (a chip that was placed with no answer at all).
  const markedAt = lines.findIndex((line) => line.startsWith(ANSWER_MARK));
  if (markedAt >= 0) {
    const excerpt = lines.slice(0, markedAt).join("\n").replace(/\n+$/, "").trim();
    const comment = [lines[markedAt].slice(ANSWER_MARK.length), ...lines.slice(markedAt + 1)]
      .join("\n")
      .trim();
    return { excerpt, comment };
  }
  const blankAt = lines.findIndex((line, index) => index > 0 && line.trim() === "");
  if (blankAt < 0) return { excerpt: lines.join("\n").trim(), comment: "" };
  return {
    excerpt: lines.slice(0, blankAt).join("\n").trim(),
    comment: lines.slice(blankAt).join("\n").replace(/^\n+/, "").trim(),
  };
}

/** The shapes earlier builds wrote, split on their own markers. */
function legacySplit(lines, { isRail, isQuoteMark, isLabel }) {
  const quoted = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (isLabel(line)) {
      index += 1;
      continue;
    }
    if (isRail(line)) {
      quoted.push(line === QUOTE_RAIL ? "" : line.slice(QUOTE_RAIL.length + 1));
    } else if (line.startsWith("  ")) {
      quoted.push(line.slice(2));
    } else if (line.trim() === ">") {
      quoted.push("");
    } else if (isQuoteMark(line)) {
      quoted.push(line.slice(2));
    } else {
      break;
    }
    index += 1;
  }

  const rest = lines.slice(index);
  while (rest.length > 0 && rest[0].trim() === "") rest.shift();
  if (rest.length > 0) {
    if (rest[0].startsWith(`${QUOTE_RAIL} `)) rest[0] = rest[0].slice(QUOTE_RAIL.length + 1);
    else if (rest[0] === QUOTE_RAIL) rest.shift();
  }
  if (rest.length > 0) {
    const first = rest[0].trimStart();
    const label = LEGACY_ANSWER_LABELS.find((candidate) => first.startsWith(candidate));
    if (label) rest[0] = rest[0].slice(rest[0].indexOf(label) + label.length).trimStart();
  }
  while (rest.length > 0 && rest[0].trim() === "") rest.shift();
  return { excerpt: quoted.join("\n").trim(), comment: rest.join("\n").trim() };
}
