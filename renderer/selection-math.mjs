/**
 * Read a selection as text, with every KaTeX formula as its **source** once.
 *
 * A rendered formula holds two visual layers — MathML with the TeX annotation,
 * and HTML glyphs — so `Selection.toString()` repeats the equation and scatters
 * the glyphs and line breaks of both. For a reply, the meaningful passage is
 * the prose plus the TeX the author wrote:
 *
 * - `.katex` is atomic: any selected part of it yields the whole formula,
 * - its TeX comes from `annotation[encoding="application/x-tex"]`, verbatim,
 *   wrapped as `\(…\)` inline or `\[…\]` when displayed,
 * - a formula without an annotation keeps one readable visual-layer string,
 *   never invented TeX,
 * - prose, code, whitespace, paragraphs and repeated equations keep their
 *   order and bytes.
 *
 * A selection with no formula is not ours to rewrite: `readSelectionText`
 * returns `null` and the caller keeps the browser's own text. The scan is
 * bounded to the selected fragment and never clones, mounts or executes DOM.
 */

/** Repository rendering contract: the formula, its display wrapper, its layers. */
export const FORMULA_CLASS = "katex";
export const DISPLAY_CLASS = "katex-display";
export const VISUAL_SELECTOR = ".katex-html";
export const TEX_SELECTOR = 'annotation[encoding="application/x-tex"]';

/** Nodes one selection may visit before the browser's own text is safer. */
export const MAX_SCAN_NODES = 12000;

const BREAK = "\n";
const GAP = "\n\n";

/** Block containers that start their own line; paragraphs start a new block. */
const LINE_TAGS = new Set([
  "ADDRESS", "DD", "DIV", "DL", "DT", "FIGCAPTION", "LI", "SECTION", "ARTICLE",
  "HEADER", "FOOTER", "MAIN", "ASIDE", "TR", "TABLE", "UL", "OL", "DETAILS", "SUMMARY",
]);
const PARAGRAPH_TAGS = new Set(["P", "PRE", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6", "FIGURE", "HR"]);

function tagOf(node) {
  return typeof node?.tagName === "string" ? node.tagName.toUpperCase() : "";
}

function hasClass(node, name) {
  return node?.classList?.contains?.(name) === true;
}

function isFormula(node) {
  return node?.nodeType === 1 && hasClass(node, FORMULA_CLASS);
}

/** The formula an endpoint sits in, so a partial pick still yields the whole. */
function enclosingFormula(node) {
  let element = node?.nodeType === 1 ? node : (node?.parentElement ?? null);
  for (let hops = 0; element && hops < 64; hops += 1) {
    if (isFormula(element)) return element;
    element = element.parentElement ?? null;
  }
  return null;
}

function isDisplayed(formula) {
  let element = formula;
  for (let hops = 0; element && hops < 64; hops += 1) {
    if (hasClass(element, DISPLAY_CLASS)) return true;
    element = element.parentElement ?? null;
  }
  return false;
}

/** The formula's own TeX, exactly as KaTeX recorded it; `null` when absent. */
export function formulaTex(formula) {
  const annotation = formula?.querySelector?.(TEX_SELECTOR);
  const tex = annotation?.textContent;
  return typeof tex === "string" && tex.trim() ? tex : null;
}

/** One readable layer, for a formula whose TeX annotation is missing. */
export function formulaVisual(formula) {
  const layer = formula?.querySelector?.(VISUAL_SELECTOR);
  const text = String(layer?.textContent ?? "").replace(/\s+/g, " ").trim();
  return text || null;
}

/** `{ text, block }` for one formula; `text` is TeX-delimited or visual only. */
export function describeFormula(formula) {
  const tex = formulaTex(formula);
  if (tex) {
    return isDisplayed(formula)
      ? { text: `\\[${tex}\\]`, block: true }
      : { text: `\\(${tex}\\)`, block: false };
  }
  const visual = formulaVisual(formula);
  return visual ? { text: visual, block: isDisplayed(formula) } : null;
}

/** The selected slice of a text node, clipped at either boundary. */
function clipText(node, range) {
  const data = String(node.data ?? node.nodeValue ?? "");
  const start = node === range.startContainer ? Math.max(0, range.startOffset | 0) : 0;
  const end = node === range.endContainer ? Math.min(data.length, range.endOffset | 0) : data.length;
  return start < end ? data.slice(start, end) : "";
}

function intersects(range, node) {
  try {
    return range.intersectsNode(node) === true;
  } catch {
    // A node outside the range's tree (or a detached one): not ours to read.
    return false;
  }
}


/** Where whitespace is content, never source formatting. */
const PRESERVE_TAGS = new Set(["PRE", "CODE", "TEXTAREA"]);

function inPreservedText(node) {
  let element = node.parentElement ?? null;
  for (let hops = 0; element && hops < 64; hops += 1) {
    if (PRESERVE_TAGS.has(tagOf(element))) return true;
    element = element.parentElement ?? null;
  }
  return false;
}

/** One line, exactly as the browser's text would separate it. */
function gapOf(node) {
  const tag = tagOf(node);
  if (PARAGRAPH_TAGS.has(tag)) return GAP;
  if (LINE_TAGS.has(tag)) return BREAK;
  return "";
}

function isStructural(node) {
  return node?.nodeType === 1 && (tagOf(node) === "BR" || gapOf(node) !== "");
}

/** Whitespace-only text that formats source between block nodes is not quoted. */
function isBlockFormatting(node) {
  if (node.nodeType !== 3 || /\S/.test(String(node.data ?? ""))) return false;
  if (inPreservedText(node)) return false;
  const siblings = node.parentElement?.childNodes ?? [];
  const at = Array.prototype.indexOf.call(siblings, node);
  if (at < 0) return false;
  const before = at > 0 ? siblings[at - 1] : null;
  const after = at + 1 < siblings.length ? siblings[at + 1] : null;
  return (before === null || isStructural(before)) && (after === null || isStructural(after));
}

/** How many newlines the output already ends with. */
function trailingBreaks(out) {
  let count = 0;
  for (let index = out.length - 1; index >= 0; index -= 1) {
    const tail = String(out[index] ?? "");
    let at = tail.length - 1;
    while (at >= 0 && tail[at] === "\n") {
      count += 1;
      at -= 1;
    }
    if (at >= 0) break;
  }
  return count;
}

/** Add block separation, never more than the gap asks for. */
function pushGap(out, gap) {
  if (out.length === 0) return;
  const missing = gap.length - trailingBreaks(out);
  if (missing > 0) out.push("\n".repeat(missing));
}

/** Only the selection's edges: real bytes, including code, stay untouched. */
function tidy(text) {
  return text.replace(/\r\n?/g, "\n").replace(/^\n+/, "").replace(/\s+$/, "");
}

/**
 * The selected text with formulas as their TeX, or `null` when the selection
 * holds no formula (the caller then keeps the browser's text) and when the
 * fragment is too large or not a real DOM range to read safely.
 */
export function readSelectionText(range) {
  if (typeof range?.intersectsNode !== "function") return null;
  const anchor = range.commonAncestorContainer;
  const root = enclosingFormula(anchor) ??
    (anchor?.nodeType === 1 || anchor?.nodeType === 11 ? anchor : (anchor?.parentElement ?? null));
  if (!root) return null;

  const out = [];
  const stack = [root];
  let formulas = 0;
  let steps = 0;
  while (stack.length > 0) {
    steps += 1;
    if (steps > MAX_SCAN_NODES) return null;
    const item = stack.pop();
    if (typeof item.blockEnd === "string") {
      pushGap(out, item.blockEnd);
      continue;
    }
    if (!intersects(range, item)) continue;
    if (item.nodeType === 1 && (
      item.hidden || item.matches?.("script, style, template, [inert], .message-actions, .pi-plugin-slot, [data-composer-dock], .composer, textarea, input") ||
      item.ownerDocument?.defaultView?.getComputedStyle(item).display === "none"
    )) continue;
    if (item.nodeType === 3) {
      if (!isBlockFormatting(item)) out.push(clipText(item, range));
      continue;
    }
    if (isFormula(item)) {
      const described = describeFormula(item);
      formulas += 1;
      if (described) {
        if (described.block) pushGap(out, BREAK);
        out.push(described.text);
        if (described.block) pushGap(out, BREAK);
      }
      continue; // Atomic: neither visual layer is read.
    }
    if (item.nodeType === 1 && tagOf(item) === "BR") {
      out.push(BREAK);
      continue;
    }
    const tag = tagOf(item);
    if ((tag === "TD" || tag === "TH") && item.previousElementSibling && intersects(range, item.previousElementSibling)) {
      out.push("\t");
    }
    const gap = gapOf(item);
    if (gap) {
      pushGap(out, gap);
      stack.push({ blockEnd: gap });
    }
    const children = item.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }
  if (formulas === 0) return null;
  const text = tidy(out.join(""));
  return text.trim() ? text : null;
}
