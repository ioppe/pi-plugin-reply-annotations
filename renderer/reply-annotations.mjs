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

/** The rail an older build drew in front of a quoted line; read, never written. */
export const QUOTE_RAIL = "▍";

/** The label an older build put in front of the answer; stripped when reading. */
const LEGACY_ANSWER_LABELS = ["我的回复：", "**我的回复：**"];

/** The blank line between the quoted passage and the answer. */
const BLOCK_GAP = "\n\n";

/** The answer used to be marked with this; still read back from older chips. */
const ANSWER_MARK = "\u200B";

/**
 * Split the paragraph break across the mark and the draft. The host looks at
 * the character AFTER a mark's token when deciding whether to synthesize a
 * space. A real LF at that position suppresses it, even for adjacent quotes.
 */
export function usesDraftBreak(send) {
  return typeof send === "string" && send.startsWith("> ") &&
    send.endsWith("\n") && !send.endsWith(BLOCK_GAP);
}

export function replySendText(item) {
  const quote = clampExcerpt(item?.excerpt);
  const comment = String(item?.comment ?? "").trim();
  if (!quote) return comment ? `${comment}${BLOCK_GAP}` : "";
  const block = quoteLines(quote);
  return comment ? `${block}${BLOCK_GAP}${comment}\n` : `${block}\n`;
}

/** Move just the final LF of the earlier preview's mark into the draft. */
function placedSend(send) {
  return send.startsWith("> ") && send.endsWith(BLOCK_GAP) ? send.slice(0, -1) : send;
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
 * Rebuild only chip slots and the single separator we own after each one.
 * An extra user newline, a foreign mark or text pasted anywhere else in the
 * draft is not a separator of ours: copy it verbatim. The marks are in draft
 * order; newly placed marks go immediately after the last existing mark.
 */
function layoutDraft(text, before, after, pluginId) {
  const slot = (mark) => usesDraftBreak(mark?.send) ? `${DRAFT_MARK}\n` : DRAFT_MARK;
  const added = after.slice(before.length).map(slot).join("");
  if (before.length === 0) {
    const gap = !text || text.endsWith(BLOCK_GAP) ? "" : text.endsWith("\n") ? "\n" : BLOCK_GAP;
    return text + gap + added;
  }
  let index = 0;
  return text.replace(/\uFFFC(\n?)/g, (_, lf) => {
    const previous = before[index];
    const ownBreak = isOurMark(previous, pluginId) && usesDraftBreak(previous.send);
    const token = slot(after[index++]);
    return token + (index === before.length ? added : "") + (ownBreak ? "" : lf);
  });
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
    return { label: `引用 ${seen}`, send: placedSend(mark.send) };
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
  const prior = renumberMarks(existing, pluginId);
  const marks = [
    ...prior.marks,
    ...list.map((item, index) => ({
      label: `引用 ${prior.count + index + 1}`,
      send: replySendText(item),
    })),
  ];
  return { text: layoutDraft(text, existing, marks, pluginId), marks };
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
    return { label: mark.label, send: placedSend(mark.send) };
  });
  return { text: layoutDraft(text, marks, next, pluginId), marks: next };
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

/** A `>` line: the current shape's blockquote, and one older build's too. */
function isQuoteLine(line) {
  return line === ">" || line.startsWith("> ");
}

/** A `▍` line: the rail an older build drew in front of the passage. */
function isRailLine(line) {
  return line === QUOTE_RAIL || line.startsWith(`${QUOTE_RAIL} `);
}

/** A `引用：` label standing on its own line in front of the passage. */
function isQuoteLabel(line) {
  return QUOTE_LABELS.includes(line.trim());
}

/**
 * The current shape: the `>` blockquote, a blank line, then the answer, all
 * closed by the trailing gap.
 *
 * The answer is taken as it stands. It is never searched for a label, a marker
 * or a rail: a reply may legitimately open with `> `, `我的回复：`, a `▍` or
 * anything else, and only the blank line and the gap are structure.
 */
function splitBlockquoteSend(lines) {
  const quoted = [];
  let index = 0;
  while (index < lines.length && isQuoteLine(lines[index])) {
    quoted.push(lines[index] === ">" ? "" : lines[index].slice(2));
    index += 1;
  }
  const comment = lines
    .slice(index)
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");
  return { excerpt: quoted.join("\n").trim(), comment };
}

/**
 * An older shape: a prefix run of `▍`-railed lines, their two-space
 * continuations, `> ` blockquote lines or a `引用：` label, then the answer —
 * which may still carry the zero-width marker or the `我的回复：` label that
 * build put in front of it.
 */
function splitPrefixSend(lines) {
  const quoted = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (isQuoteLabel(line)) {
      index += 1;
      continue;
    }
    if (isRailLine(line)) quoted.push(line === QUOTE_RAIL ? "" : line.slice(QUOTE_RAIL.length + 1));
    else if (line.startsWith("  ")) quoted.push(line.slice(2));
    else if (line.trim() === ">") quoted.push("");
    else if (isQuoteLine(line)) quoted.push(line.slice(2));
    else break;
    index += 1;
  }
  const rest = lines.slice(index);
  while (rest.length > 0 && rest[0].trim() === "") rest.shift();
  return { excerpt: quoted.join("\n").trim(), comment: stripAnswerMarker(rest).join("\n").trim() };
}

/**
 * No rail, no blockquote, no label: the chip carries no passage. A zero-width
 * marker, or else the first blank line, ends what the passage would have been.
 */
function splitUnmarkedSend(lines) {
  const markedAt = lines.findIndex((line) => line.startsWith(ANSWER_MARK));
  if (markedAt >= 0) {
    return {
      excerpt: lines.slice(0, markedAt).join("\n").replace(/\n+$/, "").trim(),
      comment: [lines[markedAt].slice(ANSWER_MARK.length), ...lines.slice(markedAt + 1)]
        .join("\n")
        .trim(),
    };
  }
  const blankAt = lines.findIndex((line, index) => index > 0 && line.trim() === "");
  if (blankAt < 0) return { excerpt: lines.join("\n").trim(), comment: "" };
  return {
    excerpt: lines.slice(0, blankAt).join("\n").trim(),
    comment: lines.slice(blankAt).join("\n").replace(/^\n+/, "").trim(),
  };
}

/**
 * A chip's `send` text taken apart again: the quoted passage, and the answer the
 * user wrote under it. The two are what the peek panel shows and what the edit
 * dialog is seeded with.
 *
 * The reader is chosen by the first line, not by characters found further down,
 * so an answer that itself opens with `>`, `▍` or `我的回复：` is never mistaken
 * for the boundary of another shape.
 */
export function splitReplySend(send) {
  const lines = String(send ?? "").replace(/\r\n?/g, "\n").split("\n");
  if (isQuoteLine(lines[0])) {
    // Both review formats terminate the mark with an LF. Published v0.1.1
    // had an explicit answer label, without a trailing LF or a required gap.
    const current = lines.at(-1) === "" && lines.find(line => !isQuoteLine(line)) === "";
    return current ? splitBlockquoteSend(lines) : splitPrefixSend(lines);
  }
  if (isRailLine(lines[0]) || isQuoteLabel(lines[0])) return splitPrefixSend(lines);
  return splitUnmarkedSend(lines);
}

/** Drop an older build's answer label or zero-width marker. */
function stripAnswerMarker(lines) {
  const rest = [...lines];
  if (rest.length > 0 && rest[0].startsWith(ANSWER_MARK)) {
    rest[0] = rest[0].slice(ANSWER_MARK.length);
  }
  if (rest.length > 0) {
    const first = rest[0].trimStart();
    const label = LEGACY_ANSWER_LABELS.find((candidate) => first.startsWith(candidate));
    if (label) rest[0] = rest[0].slice(rest[0].indexOf(label) + label.length).trimStart();
  }
  return rest;
}
