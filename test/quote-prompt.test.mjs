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

test("two replies become two adjacent chips after the free body, numbered in draft order", () => {
  const draft = draftWithMarks(
    { text: "my own question", marks: [] },
    [
      { excerpt: "First passage", comment: "first answer" },
      { excerpt: "Second passage", comment: "second answer" },
    ],
    PLUGIN,
  );
  assert.equal(draft.text, `my own question\n\n${DRAFT_MARK}\n${DRAFT_MARK}\n`);
  assert.deepEqual(
    draft.marks.map((mark) => mark.label),
    ["引用 1", "引用 2"],
  );
  assert.equal(draft.marks[0].send, "> First passage\n\nfirst answer\n");
  assert.equal(draft.marks[1].send, "> Second passage\n\nsecond answer\n");
});

test("a new chip lands beside the existing chips and other marks travel by id", () => {
  const next = draftWithMarks(
    {
      text: `keep ${DRAFT_MARK}${DRAFT_MARK}${DRAFT_MARK} this`,
      marks: [
        { kind: "host", id: "host-file-1", label: "notes.md" },
        { kind: "plugin", pluginId: "other.plugin", id: "host-plugin-2" },
        chipMark("引用 4", "> old passage\n\nold answer\n\n"),
      ],
    },
    [{ excerpt: "new passage", comment: "new answer" }],
    PLUGIN,
  );
  assert.equal(next.text, `keep ${DRAFT_MARK}${DRAFT_MARK}${DRAFT_MARK}\n${DRAFT_MARK}\n this`);
  assert.deepEqual(next.marks, [
    { id: "host-file-1" },
    { id: "host-plugin-2" },
    { label: "引用 1", send: "> old passage\n\nold answer\n" },
    { label: "引用 2", send: "> new passage\n\nnew answer\n" },
  ]);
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
    assert.equal(two.text, `${DRAFT_MARK}\n${DRAFT_MARK}\n${userGap}${body}`);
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
  assert.equal(next.text, `${DRAFT_MARK}\n  before ${DRAFT_MARK}\n${DRAFT_MARK}\n\n\n    body`);
});

// This release runs on the stock host: do not write experimental mark fields.
test("stock hosts receive only the public draft mark fields on insert and edit", () => {
  const placed = draftWithMarks({ text: "", marks: [] }, [{ excerpt: "原文", comment: "初稿" }], PLUGIN);
  const edited = replaceMarkDraft(asSnapshot(placed), "引用 1", { excerpt: "原文", comment: "定稿" }, PLUGIN);
  assert.deepEqual(placed.marks, [{ label: "引用 1", send: "> 原文\n\n初稿\n" }]);
  assert.deepEqual(edited.marks, [{ label: "引用 1", send: "> 原文\n\n定稿\n" }]);
});
