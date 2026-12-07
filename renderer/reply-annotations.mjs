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

/**
 * Move just the final LF of the earlier preview's mark into the draft. A mark
 * that states no payload is passed through untouched.
 */
function placedSend(send) {
  if (typeof send !== "string") return send;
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
/** Whether a draft mark is one of this plugin's own `引用` chips. */
function isOurMark(mark, pluginId) {
  if (mark?.kind !== "plugin") return false;
  if (typeof mark.label !== "string" || !mark.label.startsWith("引用 ")) return false;
  // Older snapshots may omit `pluginId`; the label prefix is then the only
  // evidence, and no other plugin writes that prefix.
  return mark.pluginId === undefined || mark.pluginId === pluginId;
}

/**
 * Whether this snapshot proves the mark is ours, so the host may be handed the
 * mark as `{ id }` alone. A mark restated by id keeps its own label and
 * payload — the host never re-derives them — which is what carries a host,
 * foreign or folded mark through a write untouched. A mark that does not state
 * our owner field is not authenticated: it is restated by label and payload
 * instead, so a write can never claim a mark it does not own.
 */
function ownsId(mark, pluginId) {
  return typeof pluginId === "string" && pluginId !== "" &&
    mark?.pluginId === pluginId && typeof mark.id === "string" && mark.id !== "";
}

/** One `DRAFT_MARK` stand-in per mark: the slot's start, and its end. */
function draftSlots(text) {
  const slots = [];
  for (let at = text.indexOf(DRAFT_MARK); at >= 0; at = text.indexOf(DRAFT_MARK, at + 1)) {
    slots.push({ start: at, end: at + 1 });
  }
  return slots;
}

/**
 * The draft a snapshot states: its text, its marks, and one slot per mark.
 * `null` when the two cannot describe the same draft.
 */
function readSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || typeof snapshot.text !== "string") return null;
  const stated = snapshot.marks;
  const marks = Array.isArray(stated) ? stated : stated === undefined || stated === null ? [] : null;
  const slots = draftSlots(snapshot.text);
  if (marks === null || slots.length !== marks.length) return null;
  return { text: snapshot.text, marks, slots };
}

/** A UTF-16 unit that would be split by a caret placed inside a pair. */
const HIGH_SURROGATE = /[\uD800-\uDBFF]/;
const LOW_SURROGATE = /[\uDC00-\uDFFF]/;

/**
 * Where a write may start: the collapsed offset a bookmark reported, in
 * `text`'s own UTF-16 coordinates, or `null` when there is no usable offset
 * (no bookmark, a stale one, or one outside the draft).
 *
 * A caret the user sees right after a chip is really past that chip's own LF:
 * the model keeps that LF in `text` but the editor hides it behind the chip, so
 * a write there would put the new chip before the break. Move it past the one
 * owned LF and leave every further authored LF where the user put it.
 */
function insertOffset(text, slots, marks, pluginId, offset) {
  if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > text.length) return null;
  let at = offset;
  const endsAt = slots.findIndex((slot) => slot.end === at);
  if (endsAt >= 0 && text[at] === "\n" && isOurMark(marks[endsAt], pluginId) &&
    usesDraftBreak(marks[endsAt]?.send)) {
    at += 1;
  }
  // Never land between the halves of a surrogate pair.
  if (at > 0 && at < text.length && HIGH_SURROGATE.test(text[at - 1]) && LOW_SURROGATE.test(text[at])) {
    at -= 1;
  }
  return at;
}

/**
 * The mark a write rewrites: the `id` the host gave it, or — for a snapshot
 * that predates ids — its label. Only our own chips can be rewritten.
 */
function editIndex(marks, editId, pluginId) {
  const byId = marks.findIndex((mark) => typeof mark?.id === "string" && mark.id === editId);
  if (byId >= 0) return isOurMark(marks[byId], pluginId) ? byId : -1;
  return marks.findIndex((mark) => isOurMark(mark, pluginId) && mark.label === editId);
}

/**
 * What one write states, without touching a host: the draft's new `text`, the
 * whole mark list `replaceDraft` takes, and where the write landed.
 *
 * - `text` keeps every character the user wrote, moves only the one LF each of
 *   our chips owns, and puts the new chip exactly at `options.offset`; with no
 *   usable offset the chip is appended at the end of the draft. No blank line
 *   and no separator is ever invented.
 * - `marks` is in draft order. A mark whose label and payload are unchanged
 *   travels as `{ id }`, so host, foreign and folded marks — and our own chips
 *   that keep their number — reach the host exactly as the snapshot stated
 *   them. Only the rewritten chip and its renumbered neighbours are restated.
 * - `slotIds` names, for every slot in the new draft, the id the host gave that
 *   mark in the snapshot; the inserted chip has `null`.
 * - `targetIndex` is the absolute slot the write landed in, and `caret` the
 *   UTF-16 position in `text` right after the new chip and its owned LF — where
 *   typing should continue.
 *
 * `options.editId` rewrites that chip in place instead of inserting one and
 * ignores `options.offset`. Returns `null` for a draft that cannot be stated,
 * an empty reply, or an edit whose chip is no longer there.
 */
export function planQuoteWrite(snapshot, item, pluginId, options = {}) {
  const draft = readSnapshot(snapshot);
  if (!draft) return null;
  const { text, marks, slots } = draft;
  const editId = typeof options?.editId === "string" && options.editId !== "" ? options.editId : null;
  const index = editId === null ? -1 : editIndex(marks, editId, pluginId);
  if (editId !== null && index < 0) return null;
  const send = replySendText(item);
  if (editId === null && !send) return null;

  const at = editId === null ? insertOffset(text, slots, marks, pluginId, options?.offset) : null;
  const insertAt = editId === null ? (at === null ? text.length : at) : null;
  const slotIndex = insertAt === null ? index : slots.filter((slot) => slot.end <= insertAt).length;

  const entries = [];
  for (let position = 0; position < marks.length; position += 1) {
    if (insertAt !== null && position === slotIndex) {
      entries.push({ mark: null, isNew: true, origin: -1, send });
    }
    entries.push({
      mark: marks[position],
      isNew: false,
      origin: position,
      send: position === index ? send : placedSend(marks[position]?.send),
    });
  }
  if (insertAt !== null && slotIndex === marks.length) {
    entries.push({ mark: null, isNew: true, origin: -1, send });
  }

  // Visual order is draft order: the labels are renumbered 1..k over every
  // chip the draft will show, so a chip placed in the middle of the draft is
  // never a second `引用 2`.
  let seen = 0;
  const emitted = entries.map((entry) => {
    if (entry.isNew) {
      seen += 1;
      return { label: `引用 ${seen}`, send: entry.send };
    }
    const mark = entry.mark;
    // A mark without its payload cannot be restated, so it is kept by id:
    // losing a chip's content would be far worse than a stale label.
    if (!isOurMark(mark, pluginId) || typeof mark?.send !== "string") return { id: mark?.id };
    seen += 1;
    const label = `引用 ${seen}`;
    if (entry.origin === index) return { label, send: entry.send };
    if (ownsId(mark, pluginId) && mark.label === label && entry.send === mark.send) return { id: mark.id };
    return { label, send: entry.send };
  });

  const fresh = entries.find((entry) => entry.isNew) ?? null;
  const byOrigin = new Map(entries.filter((entry) => entry.origin >= 0).map((entry) => [entry.origin, entry]));
  let out = "";
  let pos = 0;
  let caret = null;
  let pending = fresh !== null;

  /** Write the new chip here; the caret ends up right after its owned LF. */
  const writeNew = (limit) => {
    out += text.slice(pos, limit);
    pos = limit;
    caret = out.length;
    out += DRAFT_MARK;
    if (usesDraftBreak(fresh.send)) out += "\n";
    caret = out.length;
    pending = false;
  };

  for (let position = 0; position < slots.length; position += 1) {
    const slot = slots[position];
    if (pending && insertAt <= slot.start) writeNew(Math.max(pos, insertAt));
    out += text.slice(pos, slot.start);
    pos = slot.end;
    const entry = byOrigin.get(position);
    out += DRAFT_MARK;
    if (isOurMark(entry.mark, pluginId) && usesDraftBreak(entry.send)) out += "\n";
    if (entry.origin === index) caret = out.length;
    // The one LF after a placed chip of ours is the chip's, and was just
    // restated above; everything the user authored stays verbatim.
    if (isOurMark(entry.mark, pluginId) && usesDraftBreak(entry.mark?.send) && text[pos] === "\n") {
      pos += 1;
    }
  }
  if (pending) {
    // No slot held the offset; the rest of the draft is still the user's.
    writeNew(Math.max(pos, Math.min(insertAt, text.length)));
  }
  out += text.slice(pos);

  return {
    text: out,
    marks: emitted,
    slotIds: entries.map((entry) => (entry.isNew ? null : typeof entry.mark?.id === "string" ? entry.mark.id : null)),
    targetIndex: fresh ? entries.indexOf(fresh) : index,
    caret: caret ?? out.length,
  };
}

/** What the host reports back for a plan: a restated chip states its owner. */
function asHostMarks(inputs, before, pluginId) {
  const existing = new Map((before.marks ?? []).map(mark => [mark.id, mark]));
  return inputs.map(input => "id" in input ? existing.get(input.id) : { kind: "plugin", pluginId, ...input });
}

/**
 * The draft a plain insert writes: one `引用 N` chip per reply, appended where
 * no bookmark said otherwise. Kept for callers that hold no caret — the chip
 * lands at the end of the draft, never beside an earlier chip.
 *
 * Returns `null` for no replies, or for a draft that cannot be restated.
 */
export function draftWithMarks(snapshot, items, pluginId) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length === 0) return null;
  let current = snapshot;
  let plan = null;
  for (const item of list) {
    plan = planQuoteWrite(current, item, pluginId);
    if (!plan) return null;
    current = { ...(current ?? {}), text: plan.text, marks: asHostMarks(plan.marks, current, pluginId) };
  }
  return { text: plan.text, marks: plan.marks };
}

/**
 * The draft with one already-placed chip rewritten in place: the chip keeps its
 * slot and its payload becomes this reply, every other chip and every character
 * of the draft stays as it was, and the labels are renumbered to the order the
 * draft shows. Returns `null` when the draft no longer holds that chip.
 */
export function replaceMarkDraft(snapshot, label, item, pluginId) {
  const marks = Array.isArray(snapshot?.marks) ? snapshot.marks : [];
  const target = marks.find((mark) => isOurMark(mark, pluginId) && mark.label === label);
  if (!target) return null;
  const plan = planQuoteWrite(snapshot, item, pluginId, {
    editId: typeof target.id === "string" && target.id !== "" ? target.id : label,
  });
  return plan ? { text: plan.text, marks: plan.marks } : null;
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
