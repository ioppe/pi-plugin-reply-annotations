/**
 * Source anchors: which passage a mark stands for, and whether it can still be
 * found after the transcript changed underneath it.
 *
 * The fake DOM is the smallest surface the resolver reads — nodes, a row with a
 * message id, a scrolling ancestor, and a `Range` whose text and rect the test
 * can compute. No jsdom and no host module is involved.
 *
 * Run with: `node --test test/source-anchor.test.mjs`
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_SOURCE_MARKS,
  SOURCE_MARK_GAP,
  SOURCE_MARK_HEIGHT,
  SOURCE_MARK_STEP,
  captureSourceAnchor,
  layoutSourceMarks,
  resolveSourceAnchor,
} from "../renderer/source-anchor.mjs";

const viewport = { width: 800, height: 600 };

/** `.class` / `[attr]` / `[attr="value"]` / `tag`, enough for every selector used. */
function matchesOne(node, part) {
  const text = part.trim();
  if (!text || node?.nodeType !== 1) return false;
  // The tag (or class) may stand in front of an attribute, as in
  // `annotation[encoding="application/x-tex"]`.
  const open = text.indexOf("[");
  const head = open >= 0 ? text.slice(0, open) : text;
  if (head.startsWith(".")) {
    if (!node.classList.contains(head.slice(1))) return false;
  } else if (head && node.tagName !== head.toUpperCase()) {
    return false;
  }
  if (open < 0) return true;
  const body = text.slice(open + 1, text.lastIndexOf("]"));
  const eq = body.indexOf("=");
  if (eq < 0) return node.getAttribute(body.trim()) !== null;
  const name = body.slice(0, eq).trim();
  const wanted = body.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
  return node.getAttribute(name) === wanted;
}

const matchesSelector = (node, selector) => selector.split(",").some((part) => matchesOne(node, part));

function textNode(data) {
  return {
    nodeType: 3,
    data,
    parentNode: null,
    parentElement: null,
    get textContent() {
      return data;
    },
  };
}

function element(tagName, { cls = "", attrs = {}, rect = null, scroller = null } = {}) {
  const classes = new Set(cls.split(/\s+/).filter(Boolean));
  const node = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    childNodes: [],
    parentNode: null,
    parentElement: null,
    rect,
    scroller,
    isConnected: true,
    classList: { contains: (name) => classes.has(name) },
    getAttribute(name) {
      return attrs[name] ?? null;
    },
    get textContent() {
      return node.childNodes.map((child) => (child.nodeType === 3 ? child.data : child.textContent)).join("");
    },
    getBoundingClientRect() {
      return node.rect ?? { left: 0, top: 0, width: 0, height: 0 };
    },
    getClientRects() {
      return [node.getBoundingClientRect()];
    },
    get clientLeft() {
      return 0;
    },
    get clientTop() {
      return 0;
    },
    get clientWidth() {
      return node.scroller?.clientWidth ?? node.rect?.width ?? 0;
    },
    get clientHeight() {
      return node.scroller?.clientHeight ?? node.rect?.height ?? 0;
    },
    get scrollWidth() {
      return node.scroller?.scrollWidth ?? node.clientWidth;
    },
    get scrollHeight() {
      return node.scroller?.scrollHeight ?? node.clientHeight;
    },
    matches(selector) {
      return matchesSelector(node, selector);
    },
    closest(selector) {
      for (let at = node; at; at = at.parentElement) if (matchesSelector(at, selector)) return at;
      return null;
    },
    contains(other) {
      for (let at = other; at; at = at.parentNode) if (at === node) return true;
      return false;
    },
    querySelector(selector) {
      return descendants(node).find((child) => child.nodeType === 1 && matchesSelector(child, selector)) ?? null;
    },
    querySelectorAll(selector) {
      return descendants(node).filter((child) => child.nodeType === 1 && matchesSelector(child, selector));
    },
  };
  return node;
}

function descendants(root) {
  const found = [];
  const stack = [...(root.childNodes ?? [])];
  while (stack.length > 0) {
    const node = stack.shift();
    found.push(node);
    stack.unshift(...(node.childNodes ?? []));
  }
  return found;
}

function append(parent, child) {
  child.parentNode = parent;
  child.parentElement = parent.nodeType === 1 ? parent : null;
  parent.childNodes.push(child);
  return child;
}

/** A KaTeX formula as the host renders it: MathML annotation plus HTML layer. */
function katex(tex) {
  const annotation = element("annotation", { attrs: { encoding: "application/x-tex" } });
  append(annotation, textNode(tex));
  const mathml = element("span", { cls: "katex-mathml" });
  append(mathml, annotation);
  const html = element("span", { cls: "katex-html" });
  append(html, textNode(tex));
  const formula = element("span", { cls: "katex" });
  append(formula, mathml);
  append(formula, html);
  return formula;
}

function commonAncestor(a, b) {
  for (let at = a; at; at = at.parentNode) if (at === b || at.contains?.(b)) return at;
  return null;
}

function collectText(node, out) {
  for (const child of node.childNodes ?? []) {
    if (child.nodeType === 3) out.push(child);
    else collectText(child, out);
  }
  return out;
}

/** The text a range covers, in document order. */
function textBetween(range) {
  const scope = range.commonAncestorContainer;
  const nodes = scope?.nodeType === 3 ? [scope] : collectText(scope ?? { childNodes: [] }, []);
  let out = "";
  let started = false;
  for (const node of nodes) {
    if (node === range.startContainer) started = true;
    if (!started) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.data.length;
    out += node.data.slice(from, to);
    if (node === range.endContainer) break;
  }
  return out;
}

/** The rect of the nearest ancestor the fixture gave one. */
function rectOf(node) {
  for (let at = node; at; at = at.parentNode) if (at.rect) return { ...at.rect };
  return { left: 0, top: 0, width: 0, height: 0 };
}

function makeRange() {
  const range = {
    startContainer: null,
    startOffset: 0,
    endContainer: null,
    endOffset: 0,
    get collapsed() {
      return range.startContainer === range.endContainer && range.startOffset === range.endOffset;
    },
    setStart(node, offset) {
      range.startContainer = node;
      range.startOffset = offset;
    },
    setEnd(node, offset) {
      range.endContainer = node;
      range.endOffset = offset;
    },
    cloneRange() {
      const copy = makeRange();
      copy.setStart(range.startContainer, range.startOffset);
      copy.setEnd(range.endContainer, range.endOffset);
      return copy;
    },
    get commonAncestorContainer() {
      return commonAncestor(range.startContainer, range.endContainer);
    },
    intersectsNode() {
      return true; // The fixture only selects whole paragraphs.
    },
    toString() {
      return textBetween(range);
    },
    getBoundingClientRect() {
      return rectOf(range.endContainer);
    },
    getClientRects() {
      return [range.getBoundingClientRect()];
    },
  };
  return range;
}

function selectionOf(range) {
  return {
    rangeCount: 1,
    get isCollapsed() {
      return range.collapsed;
    },
    getRangeAt: () => range,
    toString: () => textBetween(range),
  };
}

/** A message row whose three paragraphs hold the same passage, formula and all. */
function buildThread({ messageId = "m-1", idOnDescendant = false } = {}) {
  const scroller = element("div", {
    cls: "chat-transcript",
    rect: { left: 20, top: 40, width: 600, height: 300 },
    scroller: { clientWidth: 600, clientHeight: 300, scrollWidth: 600, scrollHeight: 900 },
  });
  const row = element("article", {
    cls: "message-row",
    attrs: idOnDescendant ? {} : { "data-message-id": messageId },
    rect: { left: 20, top: 40, width: 600, height: 700 },
  });
  const body = element("div", {
    cls: "prose-chat",
    attrs: idOnDescendant ? { "data-message-id": messageId } : {},
    rect: { left: 20, top: 40, width: 600, height: 700 },
  });
  const paragraph = (top) => {
    const node = element("p", { rect: { left: 40, top, width: 500, height: 24 } });
    append(node, textNode("同 "));
    append(node, katex("x"));
    append(node, textNode(" 上"));
    return node;
  };
  const paragraphs = [paragraph(60), paragraph(100), paragraph(140)];
  for (const node of paragraphs) append(body, node);
  append(row, body);
  append(scroller, row);
  return { scroller, row, body, paragraphs };
}

/** Everything selected in one paragraph: both ends on its text nodes. */
function wholeParagraph(paragraph) {
  const range = makeRange();
  range.setStart(paragraph.childNodes[0], 0);
  const last = paragraph.childNodes[paragraph.childNodes.length - 1];
  range.setEnd(last, last.data.length);
  return range;
}

function documentOf(root) {
  return {
    body: root,
    createRange: () => makeRange(),
    querySelector(selector) {
      const match = /^\[data-message-id="(.*)"\]$/.exec(selector);
      if (!match) return null;
      const wanted = match[1].replace(/\\(.)/g, "$1");
      return (
        [root, ...descendants(root)].find(
          (node) => node.nodeType === 1 && node.getAttribute("data-message-id") === wanted,
        ) ?? null
      );
    },
  };
}

function withDocument(doc, run) {
  const previous = globalThis.document;
  globalThis.document = doc;
  try {
    return run();
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

test("an anchor is frozen, keyed by message, and reads formulas as their TeX", () => {
  const { row, paragraphs } = buildThread();
  const doc = documentOf(row);

  withDocument(doc, () => {
    const anchor = captureSourceAnchor(selectionOf(wholeParagraph(paragraphs[0])), "m-1");
    assert.ok(anchor);
    assert.equal(anchor.messageId, "m-1");
    assert.equal(anchor.quote, String.raw`同 \(x\) 上`);
    assert.deepEqual([...anchor.start.path], [0, 0, 0]);
    assert.equal(anchor.start.offset, 0);
    assert.ok(Object.isFrozen(anchor));
    assert.ok(Object.isFrozen(anchor.start.path));
    assert.ok(Object.isFrozen(anchor.context));
    assert.ok(anchor.liveRange, "the live range is kept in memory");
    assert.equal(anchor.liveRange.collapsed, false);
    assert.equal(anchor.context.after.startsWith("同 "), true, "the next paragraph is context");
  });
});

test("capture refuses what cannot stand for one passage", () => {
  const { row, body, paragraphs } = buildThread();
  const doc = documentOf(row);

  withDocument(doc, () => {
    assert.equal(
      captureSourceAnchor(selectionOf(wholeParagraph(paragraphs[0])), "m-2"),
      null,
      "another message",
    );

    const collapsed = makeRange();
    collapsed.setStart(paragraphs[0].childNodes[0], 1);
    collapsed.setEnd(paragraphs[0].childNodes[0], 1);
    assert.equal(captureSourceAnchor(selectionOf(collapsed), "m-1"), null, "nothing selected");

    const otherRow = element("article", { cls: "message-row", attrs: { "data-message-id": "m-2" } });
    const elsewhere = element("p", { rect: { left: 40, top: 900, width: 500, height: 24 } });
    append(elsewhere, textNode("别处"));
    append(otherRow, elsewhere);
    append(body.parentNode, otherRow);
    const crossing = makeRange();
    crossing.setStart(paragraphs[0].childNodes[0], 0);
    crossing.setEnd(elsewhere.childNodes[0], 2);
    assert.equal(captureSourceAnchor(selectionOf(crossing), "m-1"), null, "two rows");

    const chrome = element("div", { cls: "message-actions" });
    append(chrome, paragraphs[0]);
    append(body, chrome);
    assert.equal(captureSourceAnchor(selectionOf(wholeParagraph(paragraphs[0])), "m-1"), null, "action bar");
    body.childNodes.pop();
    append(body, paragraphs[0]);
    body.childNodes.pop();
    body.childNodes.unshift(paragraphs[0]);

    row.isConnected = false;
    assert.equal(captureSourceAnchor(selectionOf(wholeParagraph(paragraphs[0])), "m-1"), null, "row unmounted");
    row.isConnected = true;
  });
});

test("two identical passages in one row resolve to their own paragraph", () => {
  const { row, paragraphs } = buildThread();
  const doc = documentOf(row);

  withDocument(doc, () => {
    const first = captureSourceAnchor(selectionOf(wholeParagraph(paragraphs[0])), "m-1");
    const second = captureSourceAnchor(selectionOf(wholeParagraph(paragraphs[1])), "m-1");
    assert.notDeepEqual([...first.start.path], [...second.start.path], "paths tell them apart");

    const foundFirst = resolveSourceAnchor(first, viewport);
    const foundSecond = resolveSourceAnchor(second, viewport);
    assert.equal(foundFirst.range.startContainer, paragraphs[0].childNodes[0]);
    assert.equal(foundSecond.range.startContainer, paragraphs[1].childNodes[0]);
    assert.equal(foundFirst.end.top, 60);
    assert.equal(foundSecond.end.top, 100);
  });
});

test("a row id on a descendant still anchors, and is found again by that id", () => {
  const { row, paragraphs } = buildThread({ messageId: "a-1", idOnDescendant: true });
  const doc = documentOf(row);

  withDocument(doc, () => {
    const anchor = captureSourceAnchor(selectionOf(wholeParagraph(paragraphs[1])), "a-1");
    assert.ok(anchor);
    assert.equal(anchor.messageId, "a-1");
    const found = resolveSourceAnchor(anchor, viewport);
    assert.equal(found.row, row);
    assert.equal(found.range.startContainer, paragraphs[1].childNodes[0]);
  });
});

test("a virtualized replacement is found by message id; a rewrite is not trusted", () => {
  const first = buildThread();
  const doc = documentOf(first.row);

  withDocument(doc, () => {
    const anchor = captureSourceAnchor(selectionOf(wholeParagraph(first.paragraphs[1])), "m-1");
    assert.ok(anchor);

    // The host throws the row away and renders an identical one.
    const replacement = buildThread();
    first.row.isConnected = false;
    const rebuiltDoc = documentOf(replacement.row);
    globalThis.document = rebuiltDoc;

    const found = resolveSourceAnchor(anchor, viewport);
    assert.ok(found, "the same passage at the same path is found again");
    assert.equal(found.range.startContainer, replacement.paragraphs[1].childNodes[0]);

    // Collapse the live range of the old tree: the stored paths carry the mark.
    anchor.liveRange.setStart(anchor.liveRange.startContainer, 0);
    anchor.liveRange.setEnd(anchor.liveRange.startContainer, 0);
    assert.ok(resolveSourceAnchor(anchor, viewport), "a collapsed live range falls back to paths");

    // The same paragraph, rewritten.
    replacement.paragraphs[1].childNodes[0].data = "换了 ";
    assert.equal(resolveSourceAnchor(anchor, viewport), null, "the source no longer matches");

    // The row disappears entirely.
    replacement.paragraphs[1].childNodes[0].data = "同 ";
    replacement.row.isConnected = false;
    globalThis.document = { ...rebuiltDoc, querySelector: () => null };
    assert.equal(resolveSourceAnchor(anchor, viewport), null, "no row, no mark");
  });
});

test("a passage scrolled under the composer is clipped away, not floated over it", () => {
  const { scroller, row, paragraphs } = buildThread();
  const doc = documentOf(row);

  withDocument(doc, () => {
    const anchor = captureSourceAnchor(selectionOf(wholeParagraph(paragraphs[1])), "m-1");
    assert.ok(resolveSourceAnchor(anchor, viewport), "visible while the scroller shows it");

    // The row scrolls up: its text keeps its viewport coordinates, but the
    // scroller's client box no longer contains the end of the passage.
    const resize = (height) => {
      scroller.rect = { left: 20, top: 40, width: 600, height };
      scroller.scroller = { ...scroller.scroller, clientHeight: height };
    };
    resize(30);
    assert.equal(resolveSourceAnchor(anchor, viewport), null);

    resize(300);
    assert.ok(resolveSourceAnchor(anchor, viewport), "and back when it scrolls into view");

    paragraphs[1].rect = { left: 40, top: 2000, width: 500, height: 24 };
    assert.equal(resolveSourceAnchor(anchor, viewport), null, "below the viewport");
  });
});

test("marks are placed beside the end of the passage and never stacked on each other", () => {
  const end = { left: 300, top: 100, right: 400, bottom: 124, width: 100, height: 24 };
  const placed = layoutSourceMarks([{ id: "a", label: "引用 1", end }], viewport);
  assert.equal(placed.length, 1);
  const [mark] = placed;
  assert.equal(mark.side, "right");
  assert.equal(mark.left, end.right + SOURCE_MARK_GAP);
  assert.equal(mark.top, end.top + (end.height - SOURCE_MARK_HEIGHT) / 2);
  assert.equal(mark.hidden, false);

  // Several passages ending at the same place stack downwards instead.
  const crowd = Array.from({ length: MAX_SOURCE_MARKS + 2 }, (_, index) => ({
    id: `id-${index}`,
    label: `引用 ${index + 1}`,
    end,
  }));
  const stacked = layoutSourceMarks(crowd, viewport);
  const shown = stacked.filter((mark) => !mark.hidden);
  assert.equal(shown.length, MAX_SOURCE_MARKS);
  assert.equal(stacked.filter((mark) => mark.hidden).length, 2);
  for (let index = 1; index < shown.length; index += 1) {
    assert.equal(shown[index].top - shown[index - 1].top, SOURCE_MARK_STEP);
  }

  // Near the right edge the mark goes to the left of the passage instead.
  const edge = { left: 700, top: 100, right: 796, bottom: 124, width: 96, height: 24 };
  const flipped = layoutSourceMarks([{ id: "edge", label: "引用 9", end: edge }], viewport)[0];
  assert.equal(flipped.side, "left");
  assert.equal(flipped.left, edge.left - SOURCE_MARK_GAP);

  // A stack at the bottom of the window is moved up, whole, into view.
  const bottom = { left: 300, top: 590, right: 400, bottom: 614, width: 100, height: 24 };
  const low = layoutSourceMarks(crowd.slice(0, 4).map((entry) => ({ ...entry, end: bottom })), viewport);
  const lowest = Math.max(...low.filter((mark) => !mark.hidden).map((mark) => mark.top));
  assert.ok(lowest + SOURCE_MARK_HEIGHT <= viewport.height);
  assert.ok(low.every((mark) => mark.top >= 0));

  // No entries, no marks.
  assert.deepEqual(layoutSourceMarks([], viewport), []);
  assert.deepEqual(layoutSourceMarks(undefined, viewport), []);
});
