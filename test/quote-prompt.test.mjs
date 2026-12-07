/**
 * What a 引用 chip carries, and how a chip is read back.
 *
 * A chip is invisible in the composer, so its `send` text is the whole prompt:
 * the passage as a Markdown blockquote, one blank line, the answer exactly as
 * the user wrote it, and one blank line before anything typed after the chip.
 *
 * The reading half is pinned against every shape a released build wrote, because
 * a chip placed yesterday must still open the peek panel and the edit dialog
 * with the same passage and answer it was placed with.
 *
 * Run with: `node --test test/quote-prompt.test.mjs`
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  DRAFT_MARK,
  MAX_EXCERPT_CHARS,
  draftChips,
  draftWithMarks,
  replySendText,
  planQuoteWrite,
  replaceMarkDraft,
  splitReplySend,
} from "../renderer/reply-annotations.mjs";

const PLUGIN = "ioppe.reply-annotations";

/** The chip a reply becomes, the way `draftWithMarks` builds it. */
const chipSend = (excerpt, comment) => replySendText({ excerpt, comment });

/** One of our chips as the host reports it back: its label, payload and owner. */
const chipMark = (label, send) => ({ kind: "plugin", pluginId: PLUGIN, label, send });

/**
 * The draft the host reports back after a write: a placed chip carries its kind
 * and its owner, which is what `draftChips` and `replaceMarkDraft` read.
 */
const asSnapshot = (draft) => ({
  text: draft.text,
  marks: draft.marks.map((mark) =>
    typeof mark.send === "string" ? { kind: "plugin", pluginId: PLUGIN, ...mark } : mark,
  ),
});

test("a passage becomes a blockquote, a blank line, then the answer", () => {
  assert.equal(
    chipSend("First line\nSecond line", "Explain how these two steps are related."),
    "> First line\n> Second line\n\nExplain how these two steps are related.\n",
  );
});

test("a blank line inside the passage stays a bare '>'", () => {
  assert.equal(
    chipSend("para one\n\npara two", "ok"),
    "> para one\n>\n> para two\n\nok\n",
  );
});

test("a quote with no answer still contributes one boundary newline", () => {
  assert.equal(chipSend("only a quote", ""), "> only a quote\n");
  assert.equal(chipSend("only a quote", "   "), "> only a quote\n");
});

test("no passage: the answer goes in with the same gap, an empty reply sends nothing", () => {
  assert.equal(chipSend("", "an answer with no quote"), "an answer with no quote\n\n");
  assert.equal(chipSend("  ", " \n "), "");
  assert.equal(replySendText(undefined), "");
});

test("CRLF, indented code and a literal '>' inside the passage survive the block", () => {
  assert.equal(
    chipSend("one\r\ntwo", "answer"),
    "> one\n> two\n\nanswer\n",
  );
  assert.equal(
    chipSend("if (x) {\n    return 1;\n}\n> not my words", "why?"),
    "> if (x) {\n>     return 1;\n> }\n> > not my words\n\nwhy?\n",
  );
});

test("two replies become two adjacent chips at the end of the draft, numbered in draft order", () => {
  const draft = draftWithMarks(
    { text: "my own question", marks: [] },
    [
      { excerpt: "First passage", comment: "first answer" },
      { excerpt: "Second passage", comment: "second answer" },
    ],
    PLUGIN,
  );
  // No bookmark: the chips land at the end of what the user wrote, and no
  // blank line or separator is invented in front of them.
  assert.equal(draft.text, `my own question${DRAFT_MARK}\n${DRAFT_MARK}\n`);
  assert.deepEqual(
    draft.marks.map((mark) => mark.label),
    ["引用 1", "引用 2"],
  );
  assert.equal(draft.marks[0].send, "> First passage\n\nfirst answer\n");
  assert.equal(draft.marks[1].send, "> Second passage\n\nsecond answer\n");
});

test("with no bookmark the chip is appended at the end, never beside an earlier chip", () => {
  const snapshot = {
    text: `keep ${DRAFT_MARK}${DRAFT_MARK}${DRAFT_MARK} this`,
    marks: [
      { kind: "host", id: "host-file-1", label: "notes.md" },
      { kind: "plugin", pluginId: "other.plugin", id: "host-plugin-2" },
      chipMark("引用 4", "> old passage\n\nold answer\n\n"),
    ],
  };
  const plan = planQuoteWrite(snapshot, { excerpt: "new passage", comment: "new answer" }, PLUGIN);
  assert.equal(plan.text, `keep ${DRAFT_MARK}${DRAFT_MARK}${DRAFT_MARK}\n this${DRAFT_MARK}\n`);
  assert.deepEqual(plan.marks, [
    { id: "host-file-1" },
    { id: "host-plugin-2" },
    { label: "引用 1", send: "> old passage\n\nold answer\n" },
    { label: "引用 2", send: "> new passage\n\nnew answer\n" },
  ]);
  // The ids the host gave the earlier slots survive; the new chip has none yet.
  assert.deepEqual(plan.slotIds, ["host-file-1", "host-plugin-2", null, null]);
  assert.equal(plan.targetIndex, 3);
  assert.equal(plan.caret, plan.text.length);
  assert.deepEqual(draftWithMarks(snapshot, [{ excerpt: "new passage", comment: "new answer" }], PLUGIN), {
    text: plan.text,
    marks: plan.marks,
  });
});

test("the right chip is rewritten in place and reads back by label", () => {
  const before = {
    text: `first ${DRAFT_MARK}\n second ${DRAFT_MARK}\n`,
    marks: [
      chipMark("引用 1", "> first passage\n\nfirst answer\n"),
      chipMark("引用 2", "> second passage\n\nsecond answer\n"),
    ],
  };
  const after = replaceMarkDraft(
    before,
    "引用 2",
    { excerpt: "second passage, edited", comment: "second answer\n\nwith a second paragraph" },
    PLUGIN,
  );
  assert.equal(after.text, before.text);
  // Every other chip keeps its payload; only the edited one changes.
  assert.deepEqual(after.marks[0], {
    label: "引用 1",
    send: "> first passage\n\nfirst answer\n",
  });
  assert.equal(after.marks[1].label, "引用 2");

  const chips = draftChips(asSnapshot(after), PLUGIN);
  assert.deepEqual(splitReplySend(chips[1].send), {
    excerpt: "second passage, edited",
    comment: "second answer\n\nwith a second paragraph",
  });
  // The neighbour the user did not touch still reads back whole.
  assert.deepEqual(splitReplySend(chips[0].send), {
    excerpt: "first passage",
    comment: "first answer",
  });
  assert.equal(replaceMarkDraft(before, "引用 3", { excerpt: "x", comment: "y" }, PLUGIN), null);
});

test("a renumbered chip is edited under its new label without touching the neighbour", () => {
  const renumbered = draftWithMarks(
    {
      text: DRAFT_MARK,
      marks: [chipMark("引用 5", "> kept\n\nkept answer\n\n")],
    },
    [{ excerpt: "added", comment: "added answer" }],
    PLUGIN,
  );
  assert.deepEqual(
    renumbered.marks.map((mark) => mark.label),
    ["引用 1", "引用 2"],
  );
  const rebuilt = replaceMarkDraft(
    asSnapshot(renumbered),
    "引用 2",
    { excerpt: "added, edited", comment: "edited answer" },
    PLUGIN,
  );
  const chips = draftChips(asSnapshot(rebuilt), PLUGIN);
  assert.deepEqual(
    chips.map((chip) => splitReplySend(chip.send)),
    [
      { excerpt: "kept", comment: "kept answer" },
      { excerpt: "added, edited", comment: "edited answer" },
    ],
  );
});

test("an answer opening with an old label, quote marker, rail or zero-width keeps it", () => {
  const answers = [
    "我的回复：就是这样",
    "**我的回复：** 加粗的标签不是边界",
    "> 这是我自己引用的一句话",
    "▍ 我写下的竖线",
    "有一个\u200B零宽字符",
    "\u200B开头就是零宽",
  ];
  for (const answer of answers) {
    assert.deepEqual(
      splitReplySend(chipSend("the passage", answer)),
      { excerpt: "the passage", comment: answer },
      answer,
    );
  }
});

test("nested quotes stay in the passage and out of the answer", () => {
  assert.deepEqual(
    splitReplySend(chipSend("> outer\n> inner\nplain", "> my answer")),
    { excerpt: "> outer\n> inner\nplain", comment: "> my answer" },
  );
});

test("CJK punctuation and a multi-paragraph answer round-trip", () => {
  const excerpt = "第一段：引用「这句话」。\n\n第二段（含括号「」和省略号……）。";
  const comment = "第一段回复。\n\n第二段回复——带破折号。";
  assert.deepEqual(splitReplySend(chipSend(excerpt, comment)), { excerpt, comment });
});

test("the excerpt cap is the existing one, and the trimmed excerpt is what comes back", () => {
  const send = chipSend("字".repeat(MAX_EXCERPT_CHARS + 5), "ok");
  assert.ok(send.startsWith(`> ${"字".repeat(20)}`));
  const { excerpt, comment } = splitReplySend(send);
  assert.equal(Array.from(excerpt).length, MAX_EXCERPT_CHARS + 1);
  assert.ok(excerpt.endsWith("…"));
  assert.equal(comment, "ok");
});

test("v0.1.1 chips — blockquote plus 我的回复： label, no gap — still read back", () => {
  assert.deepEqual(
    splitReplySend("> First line\n> Second line\n我的回复：first answer"),
    { excerpt: "First line\nSecond line", comment: "first answer" },
  );
  assert.deepEqual(
    splitReplySend("> quoted\n我的回复：line one\nline two"),
    { excerpt: "quoted", comment: "line one\nline two" },
  );
  assert.deepEqual(splitReplySend("> q\r\n我的回复：c"), { excerpt: "q", comment: "c" });
  assert.deepEqual(splitReplySend("> only a quote"), { excerpt: "only a quote", comment: "" });
});

test("the labelled blockquote shapes that followed v0.1.1 still read back", () => {
  assert.deepEqual(
    splitReplySend("> First\n> Second\n\n我的回复：answer"),
    { excerpt: "First\nSecond", comment: "answer" },
  );
  assert.deepEqual(
    splitReplySend("> quoted\n\n我的回复：a\n\nb"),
    { excerpt: "quoted", comment: "a\n\nb" },
  );
  assert.deepEqual(
    splitReplySend("**引用：**\n> quoted\n\n**我的回复：** bold answer"),
    { excerpt: "quoted", comment: "bold answer" },
  );
  assert.deepEqual(
    splitReplySend("引用：\n> quoted\n\n我的回复：plain label"),
    { excerpt: "quoted", comment: "plain label" },
  );
});

test("the railed shape still reads back, gap and continuation indent included", () => {
  assert.deepEqual(
    splitReplySend("▍ First line\n  second line\n\nplain answer\n\n"),
    { excerpt: "First line\nsecond line", comment: "plain answer" },
  );
  assert.deepEqual(
    splitReplySend("▍ first\n▍\n▍ third\n\nanswer"),
    { excerpt: "first\n\nthird", comment: "answer" },
  );
  // A rail the user typed in the answer is their text, not a boundary.
  assert.deepEqual(
    splitReplySend("▍ quoted\n\n▍ my own rail"),
    { excerpt: "quoted", comment: "▍ my own rail" },
  );
});

test("the zero-width shape still reads back", () => {
  assert.deepEqual(
    splitReplySend("a passage\n\n\u200Bthe answer\n\n"),
    { excerpt: "a passage", comment: "the answer" },
  );
  assert.deepEqual(
    splitReplySend("a passage\n\n\u200B"),
    { excerpt: "a passage", comment: "" },
  );
});

// Only the first LF following an owned, current-format mark is structural.
// A user newline, file chip or another plugin's separator is never consumed.
test("editing and adding preserve the structural break and all user whitespace", () => {
  const first = { excerpt: "第一条", comment: "回复  一\n\n    保留缩进" };
  const second = { excerpt: "第二条", comment: "回复二" };
  const body = "进行  测试\n\n    正文";
  const one = draftWithMarks({ text: "", marks: [] }, [first], PLUGIN);
  assert.equal(one.text, DRAFT_MARK + "\n");
  for (const userGap of ["", "\n", " \t\r\n"]) {
    const before = asSnapshot({ ...one, text: one.text + userGap + body });
    const two = draftWithMarks(before, [second], PLUGIN);
    // The second chip is appended after the user's own text, not beside the
    // first chip: a write without a bookmark never moves text the user wrote.
    assert.equal(two.text, `${DRAFT_MARK}\n${userGap}${body}${DRAFT_MARK}\n`);
    const edited = replaceMarkDraft(asSnapshot(two), "引用 2", second, PLUGIN);
    assert.equal(edited.text, two.text);
    assert.deepEqual(edited.marks.map(m => splitReplySend(m.send)), [first, second]);
  }
});

test("upgrading an old mark moves exactly one LF, not any authored whitespace", () => {
  const before = {
    text: `${DRAFT_MARK}\n  before ${DRAFT_MARK}\n\n    body`,
    marks: [
      { id: "foreign", kind: "plugin", pluginId: "other", label: "引用 1" },
      chipMark("引用 1", "> quote\n\nanswer  with  spaces\n\n"),
    ],
  };
  const next = draftWithMarks(before, [{ excerpt: "new", comment: "fresh" }], PLUGIN);
  assert.deepEqual(next.marks[0], { id: "foreign" });
  assert.equal(next.marks[1].send, "> quote\n\nanswer  with  spaces\n");
  assert.equal(next.text, `${DRAFT_MARK}\n  before ${DRAFT_MARK}\n\n\n    body${DRAFT_MARK}\n`);
});

// A caret the user left in the middle of the draft is where the chip goes, and
// the marks that already had an id keep it: only what the write changed is
// restated, so a host, foreign or folded mark reaches the host untouched.
test("a chip lands at the bookmark, renumbers in visual order and keeps untouched ids", () => {
  const snapshot = {
    generation: 4,
    text: `alpha ${DRAFT_MARK}\n beta ${DRAFT_MARK}\n gamma`,
    marks: [
      { kind: "plugin", pluginId: PLUGIN, id: "own-1", label: "引用 1", send: "> a\n\nfirst\n" },
      { kind: "plugin", pluginId: PLUGIN, id: "own-2", label: "引用 2", send: "> b\n\nsecond\n" },
    ],
  };
  const plan = planQuoteWrite(snapshot, { excerpt: "mid", comment: "middle" }, PLUGIN, { offset: 6 });
  assert.equal(plan.text, `alpha ${DRAFT_MARK}\n${DRAFT_MARK}\n beta ${DRAFT_MARK}\n gamma`);
  assert.deepEqual(plan.marks, [
    { label: "引用 1", send: "> mid\n\nmiddle\n" },
    // Its number changed, so it is restated — an id cannot carry a new label.
    { label: "引用 2", send: "> a\n\nfirst\n" },
    { label: "引用 3", send: "> b\n\nsecond\n" },
  ]);
  assert.deepEqual(plan.slotIds, [null, "own-1", "own-2"]);
  assert.equal(plan.targetIndex, 0);
  // Right after the new chip and the LF it owns, before the user's own text.
  assert.equal(plan.caret, 8);

  // Appending leaves both chips untouched: same label, payload and id.
  const appended = planQuoteWrite(snapshot, { excerpt: "tail", comment: "last" }, PLUGIN);
  assert.deepEqual(appended.marks, [
    { id: "own-1" },
    { id: "own-2" },
    { label: "引用 3", send: "> tail\n\nlast\n" },
  ]);
  assert.deepEqual(appended.slotIds, ["own-1", "own-2", null]);
  assert.equal(appended.targetIndex, 2);
  assert.equal(appended.caret, appended.text.length);
});

test("a caret right after a chip is read past its own LF, and never splits a surrogate", () => {
  const snapshot = {
    text: `alpha ${DRAFT_MARK}\n beta`,
    marks: [{ kind: "plugin", pluginId: PLUGIN, id: "own-1", label: "引用 1", send: "> a\n\nfirst\n" }],
  };
  // Offset 7 is the chip's own hidden LF; the write belongs after it, and the
  // text the user typed past it stays exactly where it was.
  const plan = planQuoteWrite(snapshot, { excerpt: "z", comment: "zz" }, PLUGIN, { offset: 7 });
  assert.equal(plan.text, `alpha ${DRAFT_MARK}\n${DRAFT_MARK}\n beta`);
  assert.equal(plan.caret, 10);
  // An offset that would split a surrogate pair moves in front of the pair.
  const emoji = planQuoteWrite({ text: "a😀b", marks: [] }, { excerpt: "q", comment: "c" }, PLUGIN, { offset: 2 });
  assert.equal(emoji.text, `a${DRAFT_MARK}\n😀b`);
  assert.equal(emoji.caret, 3);
  // A stale or impossible bookmark appends instead of guessing.
  for (const offset of [undefined, -1, 99, 1.5, Number.NaN]) {
    assert.equal(
      planQuoteWrite({ text: "tail", marks: [] }, { excerpt: "", comment: "only" }, PLUGIN, { offset }).text,
      `tail${DRAFT_MARK}`,
      String(offset),
    );
  }
});

test("an edit rewrites its own chip by id and leaves every neighbour by id", () => {
  const snapshot = {
    text: `one ${DRAFT_MARK}\n two ${DRAFT_MARK}\n`,
    marks: [
      { kind: "plugin", pluginId: PLUGIN, id: "own-1", label: "引用 1", send: "> a\n\nfirst\n" },
      { kind: "host", id: "host-1", label: "notes.md" },
    ],
  };
  const plan = planQuoteWrite(snapshot, { excerpt: "a2", comment: "second" }, PLUGIN, { editId: "own-1" });
  assert.equal(plan.text, snapshot.text);
  assert.deepEqual(plan.marks, [{ label: "引用 1", send: "> a2\n\nsecond\n" }, { id: "host-1" }]);
  assert.deepEqual(plan.slotIds, ["own-1", "host-1"]);
  assert.equal(plan.targetIndex, 0);
  // A chip that is gone, another plugin's chip and a malformed draft are nulls.
  assert.equal(planQuoteWrite(snapshot, { excerpt: "x", comment: "y" }, PLUGIN, { editId: "gone" }), null);
  assert.equal(planQuoteWrite(snapshot, { excerpt: "x", comment: "y" }, PLUGIN, { editId: "host-1" }), null);
  assert.equal(planQuoteWrite({ text: DRAFT_MARK, marks: [] }, { excerpt: "x", comment: "y" }, PLUGIN), null);
  assert.equal(planQuoteWrite(null, { excerpt: "x", comment: "y" }, PLUGIN), null);
  assert.equal(planQuoteWrite({ text: "", marks: [] }, { excerpt: " ", comment: " " }, PLUGIN), null);
});
// This release runs on the stock host: do not write experimental mark fields.
test("stock hosts receive only the public draft mark fields on insert and edit", () => {
  const placed = draftWithMarks({ text: "", marks: [] }, [{ excerpt: "原文", comment: "初稿" }], PLUGIN);
  const edited = replaceMarkDraft(asSnapshot(placed), "引用 1", { excerpt: "原文", comment: "定稿" }, PLUGIN);
  assert.deepEqual(placed.marks, [{ label: "引用 1", send: "> 原文\n\n初稿\n" }]);
  assert.deepEqual(edited.marks, [{ label: "引用 1", send: "> 原文\n\n定稿\n" }]);
});


test("batch insertion preserves existing IDs and the authored break of a foreign mark", () => {
  const held = { ...chipMark("引用 1", chipSend("old", "a")), id: "kept" };
  const foreign = { kind: "plugin", pluginId: "other", id: "foreign", label: "outside", send: chipSend("foreign", "b") };
  const draft = { text: `1.${DRAFT_MARK}\n2.${DRAFT_MARK}\n3.`, marks: [held,foreign] };
  const result = draftWithMarks(draft,[{excerpt:"new",comment:"c"},{excerpt:"also",comment:"d"}],PLUGIN);
  assert.equal(result.text, draft.text+DRAFT_MARK+"\n"+DRAFT_MARK+"\n");
  assert.deepEqual(result.marks,[{ id: "kept" }, { id: "foreign" },
    { label:"引用 2",send:chipSend("new","c") },{label:"引用 3",send:chipSend("also","d")}]);
});
