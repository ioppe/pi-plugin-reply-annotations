/**
 * The composer caret: what the stock editor shows, where the caret in it is,
 * and where it goes back to after a chip is written.
 *
 * The stock editor is `.composer-input[contenteditable="true"]`; a chip is one
 * draft character however wide its label is, a `<br>` is one line, and a block
 * wrapper between blocks is one line. The caret is counted in UTF-16, the same
 * units `snapshot.text` uses, so a bookmark can be handed to `planQuoteWrite`
 * as it is.
 *
 * Run with: `node --test test/composer-caret.test.mjs`
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  bindComposerCaret,
  locateOffset,
  measureEditor,
  projectDraft,
  showsSnapshot,
} from "../renderer/composer-caret.mjs";
import { DRAFT_MARK, planQuoteWrite } from "../renderer/reply-annotations.mjs";

const PLUGIN = "ioppe.reply-annotations";
const CHIP_LABEL = `引用 1 — ${PLUGIN}`;

/** A text node. */
const text = (nodeValue) => ({ nodeType: 3, nodeValue, childNodes: [] });

/** An element with attributes, children and the calls the module makes. */
function element(tagName, attrs = {}, childNodes = []) {
  const node = {
    nodeType: 1,
    tagName,
    attrs,
    childNodes: [],
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    classList: { contains: (name) => String(attrs.class ?? "").split(/\s+/).includes(name) },
    contains: (other) => {
      for (let walk = other; walk; walk = walk.parentNode) if (walk === node) return true;
      return false;
    },
    focus() {
      if (node.owner) node.owner.activeElement = node;
    },
  };
  for (const child of childNodes) {
    child.parentNode = node;
    node.childNodes.push(child);
  }
  return node;
}

const chip = (label = CHIP_LABEL) => element("span", { class: "composer-chip", "aria-label": label });

/** The editor of the sample draft: `hello <chip>\nworld`. */
const draftEditor = () =>
  element("div", { class: "composer-input", contenteditable: "true" }, [
    text("hello "),
    chip(),
    text("\n"),
    text("world"),
  ]);

const sample = (generation = 1, tail = "world") => ({
  generation,
  text: `hello ${DRAFT_MARK}\n${tail}`,
  marks: [{ kind: "plugin", pluginId: PLUGIN, id: "own-1", label: "引用 1", send: "> q\n\nanswer\n" }],
});

/** A document that answers the handful of calls the module makes. */
function makeDoc(roots) {
  const selection = { range: null, placed: null };
  const doc = {
    listened: new Map(),
    activeElement: roots[0] ?? null,
    // One paint is enough: the host has already shown the draft in these tests.
    defaultView: { requestAnimationFrame: (fn) => fn() },
    createRange: () => ({ setStart() {}, collapse() {} }),
    querySelectorAll(selector) {
      assert.equal(selector, ".composer-input[contenteditable='true']");
      return roots;
    },
    getSelection: () => selection,
    addEventListener(type, handler) {
      doc.listened.set(type, handler);
    },
    removeEventListener(type) {
      doc.listened.delete(type);
    },
    /** Put a collapsed caret at a DOM position, as the editor would report it. */
    caretAt(container, offset) {
      selection.range = { startContainer: container, startOffset: offset, collapsed: true };
    },
    /** The caret a restore placed, as the module's own offset. */
    placedIn(editor) {
      return selection.placed && typeof measureEditor(editor, selection.placed).caret === "number"
        ? measureEditor(editor, selection.placed).caret
        : null;
    },
  };
  selection.rangeCount = 1;
  selection.getRangeAt = () => selection.range;
  selection.setBaseAndExtent = (container, offset) => {
    selection.placed = { container, offset };
    selection.range = { startContainer: container, startOffset: offset, collapsed: true };
  };
  selection.removeAllRanges = () => {};
  selection.addRange = () => {};
  for (const root of roots) root.owner = doc;
  return doc;
}

test("a chip is one unit wide whatever its label says, and a BR is one line", () => {
  const editor = element("div", { class: "composer-input", contenteditable: "true" }, [
    text("a"),
    chip(`引用 12 — ${PLUGIN}`),
    element("br"),
    text("b"),
  ]);
  assert.equal(measureEditor(editor).length, 4);
  assert.equal(projectDraft(editor).text, `a${DRAFT_MARK}\nb`);
  // A block wrapper next to another one is the draft's own line break.
  const blocks = element("div", { class: "composer-input", contenteditable: "true" }, [
    element("div", {}, [text("one")]),
    element("div", {}, [text("two")]),
  ]);
  assert.equal(projectDraft(blocks).text, "one\ntwo");
});

test("a caret on the editor's child boundary is counted past the chip, not into its label", () => {
  const editor = draftEditor();
  assert.equal(measureEditor(editor).length, 13);
  // Child 2 is the chip's own LF: the boundary right after the chip, and the
  // boundary right after that hidden LF, are two different offsets.
  assert.equal(measureEditor(editor, { container: editor, offset: 2 }).caret, 7);
  assert.equal(measureEditor(editor, { container: editor, offset: 3 }).caret, 8);
  assert.equal(measureEditor(editor, { container: editor, offset: 0 }).caret, 0);
  assert.equal(measureEditor(editor, { container: editor.childNodes[0], offset: 6 }).caret, 6);

  // The boundary right after the chip is the chip's visual end, so the write
  // belongs after its owned LF — where the model really continues.
  const atChip = measureEditor(editor, { container: editor, offset: 2 }).caret;
  const plan = planQuoteWrite(sample(), { excerpt: "new", comment: "fresh" }, PLUGIN, { offset: atChip });
  assert.equal(plan.text, `hello ${DRAFT_MARK}\n${DRAFT_MARK}\nworld`);
  assert.equal(plan.caret, 10);
});

test("a bookmark answers an offset only for the draft and the editor it was taken on", () => {
  const editor = draftEditor();
  const doc = makeDoc([editor]);
  const caret = bindComposerCaret(doc);
  caret.update(sample());

  doc.caretAt(editor, 2);
  const bookmark = caret.bookmark();
  assert.equal(bookmark.offset, 7);
  assert.equal(caret.offset(sample()), 7);

  // Another draft invalidates the bookmark — even a same-length one, and even
  // when the caret afterwards sits somewhere else entirely.
  doc.caretAt({ nodeType: 3, nodeValue: "transcript" }, 2);
  caret.update(sample(2));
  assert.equal(caret.offset(sample(2)), undefined);
  assert.equal(caret.offset({ ...sample(), text: `hello ${DRAFT_MARK}\nworld!` }), undefined);

  // The caret the editor really holds again is a bookmark for the new draft.
  doc.caretAt(editor, 2);
  caret.update(sample(2));
  assert.equal(caret.offset(sample(2)), 7);

  // An edit the snapshot never saw makes the editor unusable as a source.
  editor.childNodes[3].nodeValue = "world, edited";
  assert.equal(showsSnapshot(editor, sample(2)), false);
  assert.equal(caret.offset(sample(2)), undefined);
  caret.dispose();
});

test("no editor means no offset, so the write appends at the end of the draft", () => {
  const doc = makeDoc([]);
  const caret = bindComposerCaret(doc);
  const snapshot = { generation: 1, text: "draft text", marks: [] };
  caret.update(snapshot);
  assert.equal(caret.bookmark(), null);
  assert.equal(caret.offset(snapshot), undefined);
  const plan = planQuoteWrite(snapshot, { excerpt: "q", comment: "c" }, PLUGIN, {
    offset: caret.offset(snapshot),
  });
  assert.equal(plan.text, `draft text${DRAFT_MARK}\n`);
  assert.equal(plan.caret, plan.text.length);
  caret.dispose();
});

test("a restore puts the caret after the written chip, in the editor the bookmark came from", () => {
  const editor = draftEditor();
  const other = element("div", { class: "composer-input", contenteditable: "true" }, [text("elsewhere")]);
  const doc = makeDoc([editor, other]);
  const caret = bindComposerCaret(doc);

  caret.update(sample());
  doc.caretAt(editor, 2);
  caret.bookmark();

  // The host writes the chip at the end of the draft and reports it.
  const written = {
    generation: 2,
    text: `hello ${DRAFT_MARK}\nworld${DRAFT_MARK}\n`,
    marks: [...sample().marks, { kind: "plugin", pluginId: PLUGIN, label: "引用 2", send: "> new\n\nfresh\n" }],
  };
  editor.childNodes.push(chip(`引用 2 — ${PLUGIN}`), text("\n"));
  doc.caretAt({ nodeType: 3, nodeValue: "transcript" }, 2);
  caret.update(written);
  assert.equal(caret.restore(written, 15), true);
  assert.equal(doc.placedIn(editor), 15);

  // A draft that is not the one written, and an editor the user is now in,
  // both refuse the restore.
  assert.equal(caret.restore({ ...written, generation: 3 }, 15), false);
  doc.activeElement = other;
  assert.equal(caret.restore(written, 15), false);
  assert.equal(doc.placedIn(editor), 15, "the caret stayed where the first restore put it");
  assert.equal(caret.bookmark().snapshot, null, "the bookmark stays bound to no draft");
  caret.dispose();
});

test("a restore waits for the host to paint the draft, and dispose cancels it", () => {
  const editor = draftEditor();
  const doc = makeDoc([editor]);
  const caret = bindComposerCaret(doc);
  caret.update(sample());
  doc.caretAt(editor, 2);
  caret.bookmark();

  // The snapshot arrives before the editor shows it: the restore holds off and
  // then gives up when the paint never comes.
  const written = {
    generation: 2,
    text: `hello ${DRAFT_MARK}\n${DRAFT_MARK}\nworld`,
    marks: [...sample().marks, { kind: "plugin", pluginId: PLUGIN, label: "引用 2", send: "> new\n\nfresh\n" }],
  };
  caret.update(written);
  assert.equal(caret.restore(written, 8), true);
  assert.equal(doc.placedIn(editor), null);

  caret.dispose();
  assert.equal(doc.listened.size, 0);
  assert.equal(caret.offset(written), undefined);
  assert.equal(caret.bookmark(), null);
});

test("an offset beside the draft is clamped, never negative", () => {
  const editor = draftEditor();
  assert.equal(measureEditor(editor, locateOffset(editor, 6)).caret, 6);
  assert.equal(measureEditor(editor, locateOffset(editor, 7)).caret, 7);
  assert.equal(measureEditor(editor, locateOffset(editor, -3)).caret, 0);
  assert.equal(measureEditor(editor, locateOffset(editor, 999)).caret, 13);
});
