/**
 * Selection → quoted text, with KaTeX formulas as their source once.
 *
 * The fake DOM is the smallest surface the extractor reads: nodes, classes,
 * `querySelector` for the annotation and visual layer, and `Range.intersectsNode`
 * with clipped text endpoints. No jsdom and no host module is involved.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_SCAN_NODES, TEX_SELECTOR, VISUAL_SELECTOR,
  describeFormula, formulaTex, formulaVisual, readSelectionText,
} from "../renderer/selection-math.mjs";
import { describeSelection } from "../renderer/selection.mjs";

function text(data) {
  return { nodeType: 3, data, childNodes: [] };
}

function append(parent, child) {
  child.parentElement = parent;
  parent.childNodes.push(child);
  return child;
}

/** Document-order nodes of a subtree, root included. */
function nodes(root) {
  const found = [];
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    found.push(node);
    const children = node.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }
  return found;
}

function matches(node, selector) {
  if (!node || node.nodeType !== 1) return false;
  if (selector.startsWith(".")) return node.classList.contains(selector.slice(1));
  if (selector.startsWith("[")) {
    const name = selector.slice(1, selector.indexOf("=") === -1 ? -1 : selector.indexOf("="));
    return node.attrs?.[name] !== undefined;
  }
  return node.tagName === selector.toUpperCase();
}

function element(tagName, { cls = "", attrs = {}, children = [] } = {}) {
  const classes = new Set(cls.split(/\s+/).filter(Boolean));
  const node = {
    nodeType: 1,
    after() {}, // Real browser ChildNode method, including on KaTeX formula elements.
    tagName: tagName.toUpperCase(),
    attrs,
    childNodes: [],
    parentElement: null,
    classList: { contains: (name) => classes.has(name) },
    get textContent() {
      return this.childNodes
        .map((child) => (child.nodeType === 3 ? child.data : child.textContent))
        .join("");
    },
    querySelector(selector) {
      return nodes(this).find((candidate) => candidate.nodeType === 1 && (
        selector === TEX_SELECTOR
          ? candidate.attrs?.encoding === "application/x-tex"
          : selector === VISUAL_SELECTOR && candidate.classList.contains("katex-html")
      )) ?? null;
    },
    closest(selector) {
      for (let at = this; at; at = at.parentElement) {
        if (selector.split(",").some((part) => matches(at, part.trim()))) return at;
      }
      return null;
    },
    getAttribute(name) {
      return attrs[name] ?? null;
    },
  };
  for (const child of children) append(node, child);
  return node;
}

/** A KaTeX formula as the host renders it: MathML annotation plus HTML layer. */
function katex(tex, { display = false, glyphs = tex ?? "" } = {}) {
  const mathml = element("span", { cls: "katex-mathml", children: [text(glyphs)] });
  if (tex !== null) {
    append(mathml, element("annotation", {
      attrs: { encoding: "application/x-tex" },
      children: [text(tex)],
    }));
  }
  const formula = element("span", {
    cls: "katex",
    children: [mathml, element("span", { cls: "katex-html", children: [
      element("span", { cls: "mord", children: [text(glyphs)] }),
    ] })],
  });
  return display ? element("span", { cls: "katex-display", children: [formula] }) : formula;
}

function glyphOf(formula) {
  const html = formula.childNodes.find((child) => child.classList?.contains("katex-html"));
  return html.childNodes[0].childNodes[0];
}

function selectionRange(root, { start = root, startOffset = 0, end = start, endOffset, covered } = {}) {
  const span = nodes(root);
  return {
    commonAncestorContainer: root,
    startContainer: start,
    startOffset,
    endContainer: end,
    endOffset: endOffset ?? (end.nodeType === 3 ? end.data.length : 0),
    intersectsNode: (node) => (covered ?? new Set(span)).has(node),
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 30, height: 8 }),
  };
}

/** Everything in `root` is selected, endpoints on the first and last text. */
function whole(root, options = {}) {
  const span = nodes(root);
  const texts = span.filter((node) => node.nodeType === 3);
  return selectionRange(root, {
    start: texts[0],
    end: texts[texts.length - 1],
    endOffset: texts[texts.length - 1].data.length,
    covered: new Set(span),
    ...options,
  });
}

test("inline formulas become their TeX once, prose and prose spacing kept", () => {
  const paragraph = element("p", {
    children: [text("设 "), katex("O_i", { glyphs: "Oi" }), text(" 为 5，且 "),
      katex("r_i=2", { glyphs: "ri=2" }), text("。")],
  });
  const read = readSelectionText(whole(paragraph));
  assert.equal(read, String.raw`设 \(O_i\) 为 5，且 \(r_i=2\)。`);
  assert.equal(read.includes("Oi"), false, "the HTML glyph layer is not quoted");
});

test("a displayed formula keeps its brackets and its own paragraph", () => {
  const body = element("div", { children: [
    element("p", { children: [text("前文")] }),
    katex(String.raw`Q=\max(1,2)`, { display: true, glyphs: "Q=max(1,2)" }),
    element("p", { children: [text("后文")] }),
  ] });
  assert.equal(
    readSelectionText(whole(body)),
    "前文\n\n" + String.raw`\[Q=\max(1,2)\]` + "\n\n后文",
  );
});

test("a formula is atomic at both selected boundaries", () => {
  const before = text("前缀 ");
  const formula = katex("x^2", { glyphs: "x2" });
  const after = text(" 后缀");
  const paragraph = element("p", { children: [before, formula, after] });
  const glyph = glyphOf(formula);
  const partial = selectionRange(paragraph, {
    start: glyph, startOffset: 1, end: after, endOffset: 2,
    covered: new Set([paragraph, before, formula, after]),
  });
  assert.equal(readSelectionText(partial), String.raw`前缀 \(x^2\) 后`);

  const inside = selectionRange(glyph, {
    start: glyph, startOffset: 1, end: glyph, endOffset: 2,
    covered: new Set([formula]),
  });
  assert.equal(inside.commonAncestorContainer, glyph);
  assert.equal(readSelectionText(inside), String.raw`\(x^2\)`);
});

test("identical equations stay in order, once each", () => {
  const paragraph = element("p", { children: [
    text("a"), katex("x", { glyphs: "x" }), text(" 与 "), katex("x", { glyphs: "x" }),
  ] });
  assert.equal(readSelectionText(whole(paragraph)), String.raw`a\(x\) 与 \(x\)`);
});

test("no annotation: one readable layer, never invented TeX", () => {
  for (const tex of [null, "", "   "]) {
    const formula = katex(tex, { glyphs: "x+1" });
    assert.equal(formulaTex(formula), null);
    assert.equal(formulaVisual(formula), "x+1");
    assert.deepEqual(describeFormula(formula), { text: "x+1", block: false });
    const paragraph = element("p", { children: [formula] });
    assert.equal(readSelectionText(whole(paragraph)), "x+1");
  }
});

test("code and authored newlines are preserved; paragraphs are separated", () => {
  const code = element("pre", { children: [text("  a\n\n\n  b\n")] });
  const paragraph = element("p", { children: [code, katex("n", { glyphs: "n" })] });
  assert.equal(readSelectionText(whole(paragraph)), "  a\n\n\n  b\n\n" + String.raw`\(n\)`);
});

test("a plain passage is not rewritten, and the scan is bounded", () => {
  const plain = element("p", { children: [text("just prose\nwith lines")] });
  assert.equal(readSelectionText(whole(plain)), null);

  const wide = element("p", { children: [text("start")] });
  for (let index = 0; index <= MAX_SCAN_NODES; index += 1) {
    append(wide, element("span", { children: [text("x")] }));
  }
  assert.equal(readSelectionText(whole(wide)), null, "past the bound, fall back");
});

test("describeSelection quotes the formula and leaves policy and plain text alone", () => {
  const paragraph = element("p", {
    children: [text("值 "), katex("x^2", { glyphs: "x2" }), text(" 结束")],
  });
  const row = element("div", {
    cls: "message-row",
    attrs: { "data-message-id": "m-1" },
    children: [paragraph],
  });
  const selection = (range, browserText) => ({
    rangeCount: 1,
    isCollapsed: false,
    getRangeAt: () => range,
    toString: () => browserText,
  });

  const found = describeSelection(selection(whole(paragraph), "值 x2 结束"));
  assert.equal(found.text, String.raw`值 \(x^2\) 结束`);
  assert.equal(found.messageId, "m-1");
  assert.deepEqual(found.rect, { left: 10, top: 20, width: 30, height: 8 });

  const plain = element("p", { children: [text("read me as is")] });
  const plainRow = element("div", {
    cls: "message-row", attrs: { "data-message-id": "m-2" }, children: [plain],
  });
  assert.equal(describeSelection(selection(whole(plain), "read me as is")).text, "read me as is");
  assert.equal(plainRow.parentElement, null);

  const actions = element("div", { cls: "message-actions", children: [paragraph] });
  assert.equal(describeSelection(selection(whole(paragraph), "值 x2 结束")), null);
  assert.equal(actions.parentElement, null);

  const field = element("textarea", { children: [paragraph] });
  assert.equal(describeSelection(selection(whole(paragraph), "x")), null);
  assert.equal(field.parentElement, null);
});

test("adjacent paragraphs keep one blank line and source formatting is skipped", () => {
  const body = element("div", { children: [
    text("\n  "),
    element("p", { children: [text("甲 "), katex("a", { glyphs: "a" })] }),
    text("\n  "),
    element("p", { children: [katex("b", { glyphs: "b" }), text(" 乙")] }),
    text("\n"),
  ] });
  assert.equal(readSelectionText(whole(body)), String.raw`甲 \(a\)` + "\n\n" + String.raw`\(b\) 乙`);
});

test("literal BRs and their blank line survive; code whitespace is content", () => {
  const paragraph = element("p", { children: [
    text("第一行"), element("br"), element("br"), text("空行后 "), katex("x", { glyphs: "x" }),
  ] });
  assert.equal(readSelectionText(whole(paragraph)), "第一行\n\n空行后 " + String.raw`\(x\)`);

  const code = element("pre", { children: [
    element("code", { children: [text("  if (a) {"), text("  \n"), text("    b();\n  }\n")] }),
  ] });
  const block = element("p", { children: [code, katex("y", { glyphs: "y" })] });
  assert.equal(
    readSelectionText(whole(block)),
    "  if (a) {  \n    b();\n  }\n\n" + String.raw`\(y\)`,
  );
});
