/**
 * Which passage of which message a placed `[引用 N]` mark stands for, and where
 * that mark belongs on screen — the part that has to survive the transcript
 * re-rendering underneath it.
 *
 * A descriptor is taken once, from a real selection:
 *
 * - the row's message id, so a mark only ever follows its own message and a
 *   reused or virtualized row is never mistaken for another one,
 * - the two boundaries as child-index paths from that row plus offsets, so the
 *   passage is found again after the host replaces the row's subtree,
 * - the quoted text and a little context on either side, so a rewrite that
 *   happens to keep the same shape at the same path is still rejected,
 * - the live cloned `Range`, which is exact while the original DOM is mounted.
 *
 * Two identical passages in one row, formulas included, are told apart by those
 * paths: nothing here searches for a substring, and the same words in another
 * paragraph never steal an anchor.
 *
 * Nothing is persisted. A descriptor holds DOM nodes and a `Range` and lives
 * only as long as the caller keeps it; `resolveSourceAnchor` reads the current
 * document and answers with a rect, or `null` when the passage cannot be
 * verified — row gone, other message, rewritten source, or a box that no
 * longer touches the viewport.
 *
 * Only stock DOM reads are used: no node is inserted into a row, no source
 * markup is touched, so the user's selection, copy behavior and KaTeX MathML
 * are exactly as the host left them.
 */
import { FORMULA_CLASS, readSelectionText } from "./selection-math.mjs";
import { ROW_CLASS } from "./selection.mjs";

/** Descriptor shape, bumped when the stored fields stop meaning the same. */
export const SOURCE_ANCHOR_VERSION = 1;

/** How much text on either side of the range is kept as context, in code units. */
export const CONTEXT_CHARS = 24;

/** The row's own class; `selection.mjs` owns the name, this only reads it. */
const ROW_SELECTOR = `.${ROW_CLASS}`;
const MESSAGE_ATTRIBUTE = "data-message-id";

/** Chrome, form fields and inert subtrees a mark must never stand for. */
const OFF_LIMITS = [
  ".message-actions",
  ".pi-plugin-slot",
  "[data-composer-dock]",
  ".composer",
  "textarea",
  "input",
  "[contenteditable='true']",
  "[inert]",
];

/** Bounds so a hostile or half-removed subtree cannot turn a read into a walk. */
const MAX_PATH_HOPS = 256;
const MAX_CONTEXT_HOPS = 64;
const MAX_FORMULA_HOPS = 64;

function elementOf(node) {
  if (!node) return null;
  return node.nodeType === 1 ? node : (node.parentElement ?? node.parentNode ?? null);
}

/** The one message row a node sits in, or `null` for chrome and the transcript. */
function closestRow(node) {
  const element = elementOf(node);
  if (!element || typeof element.closest !== "function") return null;
  try {
    return element.closest(ROW_SELECTOR);
  } catch {
    return null;
  }
}

/** The id an element carries itself, or `null`. */
function idOf(element) {
  try {
    const id = element?.getAttribute?.(MESSAGE_ATTRIBUTE);
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

/** Every id-bearing ancestor of a node, nearest first, bounded. */
function idChain(node) {
  const chain = [];
  let element = elementOf(node);
  for (let hops = 0; element && hops < MAX_PATH_HOPS; hops += 1) {
    const id = idOf(element);
    if (id) chain.push({ element, id });
    element = element.parentElement ?? element.parentNode ?? null;
  }
  return chain;
}

function containsNode(container, node) {
  if (!container || !node) return false;
  if (container === node) return true;
  try {
    return container.contains?.(node) === true;
  } catch {
    return false;
  }
}

/**
 * The element a captured passage is keyed by: the nearest id-bearing ancestor of
 * either endpoint that holds **both** of them. That is the row when the host ids
 * rows, the message body when it ids a descendant, and a wrapper over the
 * transcript when the id sits above the row — and in each case one attribute
 * lookup reaches it again.
 */
function messageBaseOf(startNode, endNode) {
  for (const chain of [idChain(startNode), idChain(endNode)]) {
    for (const holder of chain) {
      if (containsNode(holder.element, startNode) && containsNode(holder.element, endNode)) return holder;
    }
  }
  return null;
}

/** The message row an id-bearing element belongs to, whenever there is one. */
function rowOfBase(base) {
  if (!base) return null;
  try {
    if (base.matches?.(ROW_SELECTOR) === true) return base;
    const enclosing = closestRow(base);
    if (enclosing) return enclosing;
    // An id on a wrapper over the transcript: only one row inside it is
    // unambiguous, anything else is refused rather than guessed.
    const nested = Array.from(base.querySelectorAll?.(ROW_SELECTOR) ?? []);
    return nested.length === 1 ? nested[0] : null;
  } catch {
    return null;
  }
}

/** Whether a boundary sits in chrome, a field, or an inert subtree. */
function isOffLimits(node) {
  const element = elementOf(node);
  if (!element || typeof element.closest !== "function") return false;
  try {
    return OFF_LIMITS.some((selector) => element.closest(selector) !== null);
  } catch {
    return true;
  }
}

/** The formula a node is part of, if any: a formula is atomic for the anchor. */
function enclosingFormula(node) {
  let element = elementOf(node);
  for (let hops = 0; element && hops < MAX_FORMULA_HOPS; hops += 1) {
    if (element.classList?.contains?.(FORMULA_CLASS) === true) return element;
    element = element.parentElement ?? element.parentNode ?? null;
  }
  return null;
}

function indexOfChild(parent, child) {
  const children = parent?.childNodes ?? null;
  if (!children) return -1;
  for (let index = 0; index < children.length; index += 1) {
    if (children[index] === child) return index;
  }
  return -1;
}

/**
 * A boundary snapped to a whole formula when it falls inside one, exactly the
 * way the quoted text reads it: a rendered formula is two layers of markup that
 * a re-render may rebuild differently, so the anchor is kept on the formula's
 * own slot instead of on a glyph inside it.
 */
function snapBoundary(node, offset, edge) {
  const formula = enclosingFormula(node);
  const parent = formula?.parentNode ?? null;
  if (!formula || !parent) return { container: node, offset };
  const index = indexOfChild(parent, formula);
  if (index < 0) return { container: node, offset };
  return { container: parent, offset: edge === "start" ? index : index + 1 };
}

/** Child-index path from `row` down to `node`, or `null` when it is not inside. */
function pathFrom(row, node) {
  const path = [];
  let current = node;
  for (let hops = 0; current && current !== row; hops += 1) {
    if (hops > MAX_PATH_HOPS) return null;
    const parent = current.parentNode ?? null;
    if (!parent) return null;
    const index = indexOfChild(parent, current);
    if (index < 0) return null;
    path.unshift(index);
    current = parent;
  }
  return current === row ? path : null;
}

/** Walk a child-index path back down from `row`; `null` when it no longer fits. */
function nodeAtPath(row, path) {
  if (!Array.isArray(path)) return null;
  let current = row;
  for (const index of path) {
    const children = current?.childNodes ?? null;
    if (!children || !Number.isInteger(index) || index < 0 || index >= children.length) return null;
    current = children[index] ?? null;
    if (!current) return null;
  }
  return current;
}

/** The tail of a subtree's text, at most `size` characters. */
function subtreeTail(node, size) {
  if (node?.nodeType === 3) return String(node.data ?? "").slice(-size);
  return String(node?.textContent ?? "").slice(-size);
}

/** The head of a subtree's text, at most `size` characters. */
function subtreeHead(node, size) {
  if (node?.nodeType === 3) return String(node.data ?? "").slice(0, size);
  return String(node?.textContent ?? "").slice(0, size);
}

/**
 * At most `size` characters of text just before `(node, offset)`, read from the
 * row and nothing outside it. Nearest siblings first, so the usual case — one
 * text node, or a handful of inline siblings — costs a couple of steps; the
 * walk is bounded so a huge row still answers cheaply.
 */
function textBefore(row, node, offset, size) {
  const chunks = [];
  let length = 0;
  let current = node;
  let at = Number.isInteger(offset) ? offset : 0;
  for (let hops = 0; current && hops <= MAX_CONTEXT_HOPS && length < size; hops += 1) {
    if (current.nodeType === 3) {
      const data = String(current.data ?? "");
      const slice = data.slice(0, Math.max(0, Math.min(data.length, at)));
      chunks.push(slice);
      length += slice.length;
    } else if (current.nodeType === 1 || current.nodeType === 11) {
      const children = current.childNodes ?? [];
      const from = Math.max(0, Math.min(children.length, at));
      for (let index = from - 1; index >= 0 && length < size; index -= 1) {
        const chunk = subtreeTail(children[index], size);
        chunks.push(chunk);
        length += chunk.length;
      }
    }
    if (current === row) break;
    const parent = current.parentNode ?? null;
    if (!parent) break;
    at = indexOfChild(parent, current);
    if (at < 0) break;
    current = parent;
  }
  return chunks.reverse().join("").slice(-size);
}

/** The mirror of `textBefore`: text just after `(node, offset)`, row-scoped. */
function textAfter(row, node, offset, size) {
  const chunks = [];
  let length = 0;
  let current = node;
  let at = Number.isInteger(offset) ? offset : 0;
  for (let hops = 0; current && hops <= MAX_CONTEXT_HOPS && length < size; hops += 1) {
    if (current.nodeType === 3) {
      const data = String(current.data ?? "");
      const slice = data.slice(Math.max(0, Math.min(data.length, at)));
      chunks.push(slice);
      length += slice.length;
    } else if (current.nodeType === 1 || current.nodeType === 11) {
      const children = current.childNodes ?? [];
      for (let index = Math.max(0, Math.min(children.length, at)); index < children.length && length < size; index += 1) {
        const chunk = subtreeHead(children[index], size);
        chunks.push(chunk);
        length += chunk.length;
      }
    }
    if (current === row) break;
    const parent = current.parentNode ?? null;
    if (!parent) break;
    const index = indexOfChild(parent, current);
    if (index < 0) break;
    at = index + 1;
    current = parent;
  }
  return chunks.join("").slice(0, size);
}

/** Whitespace is layout, not source: compare passages through this. */
function collapse(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/** The passage's text, formulas as their TeX, exactly as the quote reads it. */
function rangeQuote(range) {
  try {
    const exact = readSelectionText(range);
    if (typeof exact === "string") return exact;
  } catch {
    // An unreadable fragment falls back to the browser's own text below.
  }
  try {
    return String(range?.toString?.() ?? "");
  } catch {
    return "";
  }
}

function contextOf(row, start, end) {
  return Object.freeze({
    before: collapse(textBefore(row, start.container, start.offset, CONTEXT_CHARS)).slice(-CONTEXT_CHARS),
    after: collapse(textAfter(row, end.container, end.offset, CONTEXT_CHARS)).slice(0, CONTEXT_CHARS),
  });
}

/** Id-bearing elements seen per descriptor, so a scroll re-measure does not search the DOM. */
const baseCache = new WeakMap();

/**
 * Take an anchor from a live selection.
 *
 * Returns a frozen descriptor, or `null` when the selection cannot stand for a
 * source passage: collapsed or empty, spread over more than one row, in chrome,
 * a field or an inert subtree, in a row that is not mounted, or in a row whose
 * message id disagrees with `messageId`. `messageId` is the id the caller means
 * (usually the one `describeSelection` reported); `null`/`undefined` accepts the
 * row's own id.
 */
export function captureSourceAnchor(selection, messageId) {
  if (!selection || typeof selection !== "object") return null;
  if ((selection.rangeCount ?? 0) === 0 || selection.isCollapsed === true) return null;

  let range = null;
  try {
    range = selection.getRangeAt?.(0) ?? null;
  } catch {
    return null;
  }
  if (!range || !range.startContainer || !range.endContainer) return null;
  if (range.collapsed === true) return null;

  const row = closestRow(range.commonAncestorContainer);
  if (!row) return null;
  // One row only: a drag across rows has no single passage to mark.
  if (closestRow(range.startContainer) !== row) return null;
  if (closestRow(range.endContainer) !== row) return null;
  if (row.isConnected === false) return null;
  // Never anchor to the action bar, the composer, a field or an inert subtree.
  if (isOffLimits(range.startContainer) || isOffLimits(range.endContainer)) return null;

  // The id the host put on this message: the row's own, or the one on a
  // descendant that holds both ends of the selection.
  const base = messageBaseOf(range.startContainer, range.endContainer);
  if (!base || base.element.isConnected === false) return null;
  if (rowOfBase(base.element) !== row) return null;
  const rowId = base.id;
  if (messageId !== undefined && messageId !== null && String(messageId) !== rowId) return null;

  const start = snapBoundary(range.startContainer, range.startOffset | 0, "start");
  const end = snapBoundary(range.endContainer, range.endOffset | 0, "end");
  const startPath = pathFrom(base.element, start.container);
  const endPath = pathFrom(base.element, end.container);
  if (!startPath || !endPath) return null;

  const quote = rangeQuote(range);
  if (!quote.trim()) return null;

  let liveRange = null;
  if (typeof range.cloneRange === "function") {
    try {
      liveRange = range.cloneRange();
    } catch {
      liveRange = null;
    }
  }

  const anchor = Object.freeze({
    version: SOURCE_ANCHOR_VERSION,
    messageId: rowId,
    quote,
    start: Object.freeze({ path: Object.freeze(startPath), offset: start.offset }),
    end: Object.freeze({ path: Object.freeze(endPath), offset: end.offset }),
    context: contextOf(row, start, end),
    // In memory only: the exact range while its DOM is mounted. A Range cannot
    // be frozen usefully, so the descriptor is the frozen part and this is
    // treated as read-only by everything here.
    liveRange,
  });
  baseCache.set(anchor, base.element);
  return anchor;
}

/** An attribute value as a CSS string, so an odd id cannot break the selector. */
function escapeAttribute(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * The id-bearing element a descriptor belongs to: the one it was captured from
 * while that node is still mounted and still the same message, otherwise one
 * lookup by id. A virtualized list that swaps the row for a fresh element is
 * answered here; a foreign id is not.
 */
function findBase(anchor, doc) {
  const cached = baseCache.get(anchor) ?? null;
  if (cached && cached.isConnected !== false && idOf(cached) === anchor.messageId) return cached;

  baseCache.delete(anchor);
  let holder = null;
  try {
    holder = doc.querySelector?.(`[${MESSAGE_ATTRIBUTE}="${escapeAttribute(anchor.messageId)}"]`) ?? null;
  } catch {
    return null;
  }
  if (!holder || idOf(holder) !== anchor.messageId) return null;
  baseCache.set(anchor, holder);
  return holder;
}

/** The live cloned range, while both of its ends still belong to this row. */
function liveRangeIn(anchor, row) {
  const live = anchor.liveRange;
  if (!live || !live.startContainer || !live.endContainer) return null;
  // Replacing the row's inner subtree can leave a live range collapsed or
  // pointing at detached nodes; the stored paths get their turn then.
  if (live.collapsed === true) return null;
  if (closestRow(live.startContainer) !== row || closestRow(live.endContainer) !== row) return null;
  return live;
}

/** The range rebuilt from the stored paths, or `null` when they no longer fit. */
function rebuiltRange(anchor, base, row, doc) {
  const startNode = nodeAtPath(base, anchor.start.path);
  const endNode = nodeAtPath(base, anchor.end.path);
  if (!startNode || !endNode) return null;
  if (closestRow(startNode) !== row || closestRow(endNode) !== row) return null;

  let range = null;
  try {
    range = doc.createRange?.() ?? null;
    if (!range) return null;
    range.setStart(startNode, anchor.start.offset);
    range.setEnd(endNode, anchor.end.offset);
  } catch {
    return null;
  }
  if (range.collapsed === true) return null;
  return range;
}

/**
 * Is this still the very passage that was captured? Same text, and the same
 * words on both sides: a re-render that moved, shortened or rewrote the source
 * fails here and the mark stays hidden instead of pointing at the wrong words.
 */
function sameSource(row, range, anchor) {
  if (collapse(rangeQuote(range)) !== collapse(anchor.quote)) return false;
  const start = { container: range.startContainer, offset: range.startOffset | 0 };
  const end = { container: range.endContainer, offset: range.endOffset | 0 };
  const context = contextOf(row, start, end);
  return context.before === anchor.context.before && context.after === anchor.context.after;
}

/** A DOM rect as plain numbers, so callers never hold a live `DOMRect`. */
function boxOf(rect) {
  const left = Number(rect?.left);
  const top = Number(rect?.top);
  const width = Number(rect?.width);
  const height = Number(rect?.height);
  if (![left, top, width, height].every(Number.isFinite)) return null;
  return { left, top, width, height, right: left + width, bottom: top + height };
}

/** Where the selected text ends: the last painted line of the range. */
function endBoxOf(range) {
  let rects = null;
  try {
    rects = typeof range.getClientRects === "function" ? Array.from(range.getClientRects()) : null;
  } catch {
    rects = null;
  }
  if (rects && rects.length > 0) {
    for (let index = rects.length - 1; index >= 0; index -= 1) {
      const box = boxOf(rects[index]);
      if (box && (box.width > 0 || box.height > 0)) return box;
    }
  }
  try {
    return boxOf(range.getBoundingClientRect?.());
  } catch {
    return null;
  }
}

/** The viewport a mark is placed in: the caller's, or the current window's. */
function frameOf(viewport) {
  const width = Number(viewport?.width);
  const height = Number(viewport?.height);
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return { width, height };
  }
  const win = globalThis.window;
  const innerWidth = Number(win?.innerWidth);
  const innerHeight = Number(win?.innerHeight);
  if (Number.isFinite(innerWidth) && Number.isFinite(innerHeight) && innerWidth > 0 && innerHeight > 0) {
    return { width: innerWidth, height: innerHeight };
  }
  return null;
}

/**
 * The boxes a row's text is actually painted through: the viewport and every
 * ancestor that scrolls its content. A row scrolled under the composer still has
 * valid viewport coordinates for its text, so only these clip rects tell the
 * truth. The ancestor list is discovered once per row and only re-measured.
 */
const scrollerCache = new WeakMap();

/** Whether an element actually clips its content (`overflow` is not visible). */
function clipsContent(element) {
  const win = globalThis.window;
  if (typeof win?.getComputedStyle !== "function") return true; // no style engine: the metrics decide
  try {
    const style = win.getComputedStyle(element);
    return [style.overflowX, style.overflowY].some((value) => value && value !== "visible");
  } catch {
    return false;
  }
}

function scrollersOf(row) {
  const cached = scrollerCache.get(row);
  if (cached) return cached;
  const scrollers = [];
  let element = row?.parentElement ?? row?.parentNode ?? null;
  for (let hops = 0; element && element.nodeType === 1 && hops < MAX_PATH_HOPS; hops += 1) {
    // `scrollHeight > clientHeight` is a layout read, not a style computation,
    // and together with a non-visible overflow it is what clips a scrolled
    // transcript — content that merely overflows a visible box does not.
    const scrollsY = Number(element.scrollHeight) > Number(element.clientHeight) + 1;
    const scrollsX = Number(element.scrollWidth) > Number(element.clientWidth) + 1;
    if ((scrollsY || scrollsX) && clipsContent(element)) scrollers.push(element);
    element = element.parentElement ?? element.parentNode ?? null;
  }
  scrollerCache.set(row, scrollers);
  return scrollers;
}

/** The clip rects for a row: the viewport plus every scroller above it. */
function clipRects(row, frame) {
  const rects = [];
  if (frame) rects.push({ left: 0, top: 0, right: frame.width, bottom: frame.height });
  for (const element of scrollersOf(row)) {
    let box = null;
    try {
      box = element.getBoundingClientRect?.() ?? null;
    } catch {
      box = null;
    }
    if (!box) continue;
    // Content is clipped to the padding box, which starts inside the border.
    const left = box.left + (Number(element.clientLeft) || 0);
    const top = box.top + (Number(element.clientTop) || 0);
    const width = Number(element.clientWidth);
    const height = Number(element.clientHeight);
    rects.push({
      left,
      top,
      right: left + (Number.isFinite(width) && width > 0 ? width : box.width),
      bottom: top + (Number.isFinite(height) && height > 0 ? height : box.height),
    });
  }
  return rects;
}

/** The part of a box inside every clip rect, or `null` when none of it is. */
function intersect(box, rects) {
  let left = box.left;
  let top = box.top;
  let right = box.right;
  let bottom = box.bottom;
  for (const rect of rects) {
    left = Math.max(left, rect.left);
    top = Math.max(top, rect.top);
    right = Math.min(right, rect.right);
    bottom = Math.min(bottom, rect.bottom);
  }
  if (right - left <= 0 || bottom - top <= 0) return null;
  return { left, top, width: right - left, height: bottom - top, right, bottom };
}

/** Whether the passage's last line is fully inside every clip rect. */
function endIsVisible(end, rects) {
  const slack = 1;
  return rects.every(
    (rect) =>
      end.left >= rect.left - slack &&
      end.right <= rect.right + slack &&
      end.top >= rect.top - slack &&
      end.bottom <= rect.bottom + slack,
  );
}

/**
 * Where the mark for `anchor` stands right now, or `null` when it must not be
 * shown. Reads the live document only: the cached row and the stored paths are
 * preferred, a re-created row is found by message id, and the result is only
 * accepted when the passage verifies and the end of it is not clipped away.
 *
 * The returned `range` is the descriptor's own clone: read it, never write it.
 */
export function resolveSourceAnchor(anchor, viewport) {
  if (!anchor || typeof anchor !== "object") return null;
  if (anchor.version !== SOURCE_ANCHOR_VERSION) return null;
  const doc = globalThis.document;
  if (!doc) return null;

  try {
    const base = findBase(anchor, doc);
    if (!base) return null;
    const row = rowOfBase(base);
    if (!row) return null;

    // The live range is exact while its DOM is mounted; after the host replaced
    // the row's subtree it can collapse or drift, so the rebuilt range gets its
    // turn before the mark is written off.
    let range = liveRangeIn(anchor, row);
    if (!range || !sameSource(row, range, anchor)) {
      const rebuilt = rebuiltRange(anchor, base, row, doc);
      if (!rebuilt || !sameSource(row, rebuilt, anchor)) return null;
      range = rebuilt;
    }

    const rect = boxOf(range.getBoundingClientRect?.());
    if (!rect) return null;
    if (rect.width <= 0 && rect.height <= 0) return null;

    const end = endBoxOf(range);
    if (!end) return null;

    // The end of the passage must be painted, not scrolled under the composer or
    // the title bar: viewport coordinates alone would still look valid there.
    const rects = clipRects(row, frameOf(viewport));
    if (!endIsVisible(end, rects)) return null;
    const visible = rects.length === 0 ? rect : intersect(rect, rects);
    if (!visible) return null;

    return { row, range, rect, end, visible };
  } catch {
    // A half-removed subtree, a cross-document range: nothing to show.
    return null;
  }
}

/** A small chip's height, matched by `.ra-mark` in the stylesheet. */
export const SOURCE_MARK_HEIGHT = 20;
/** Clearance between the end of the passage and its chip. */
export const SOURCE_MARK_GAP = 4;
/** Vertical step between chips that share one position. */
export const SOURCE_MARK_STEP = 22;
/** Slack kept from the viewport edge. */
export const SOURCE_MARK_MARGIN = 8;
/** Room a chip needs to its right before it moves to the left side. */
export const SOURCE_MARK_ROOM = 64;
/** Chips one position may stack before the rest are dropped. */
export const MAX_SOURCE_MARKS = 8;
/** Positions closer than this are the same position. */
const GROUP_PRECISION = 8;

function numberOption(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Where each mark goes: beside the end of its passage, stacked downwards when
 * several passages end at the same place so no chip hides another, flipped to
 * the left of the passage when the right side would run off screen, and kept
 * inside the viewport. Entries past `MAX_SOURCE_MARKS` in one stack come back
 * `hidden`, so a flood of identical positions cannot paper over the transcript.
 *
 * `placed` is `[{ id, label, end }]` with `end` the box the passage ends in
 * (`resolveSourceAnchor(...).end`). Pure arithmetic; no DOM is read.
 */
export function layoutSourceMarks(placed, viewport, options = {}) {
  const list = Array.isArray(placed) ? placed.filter((entry) => entry && entry.end) : [];
  if (list.length === 0) return [];

  const height = numberOption(options.height, SOURCE_MARK_HEIGHT);
  const gap = numberOption(options.gap, SOURCE_MARK_GAP);
  const step = numberOption(options.step, SOURCE_MARK_STEP);
  const margin = numberOption(options.margin, SOURCE_MARK_MARGIN);
  const room = numberOption(options.room, SOURCE_MARK_ROOM);
  const max = numberOption(options.max, MAX_SOURCE_MARKS);
  const frame = frameOf(viewport);

  // Marks whose passage ends at the same spot share one stack.
  const stacks = new Map();
  for (const entry of list) {
    const key = `${Math.round(entry.end.right / GROUP_PRECISION)}:${Math.round(entry.end.bottom / GROUP_PRECISION)}`;
    const stack = stacks.get(key);
    if (stack) stack.push(entry);
    else stacks.set(key, [entry]);
  }

  const out = [];
  for (const stack of stacks.values()) {
    const end = stack[0].end;
    const side = frame && frame.width - (end.right + gap) < room ? "left" : "right";
    const left = side === "right" ? end.right + gap : end.left - gap;
    // Vertically centred on the passage's last line.
    const base = end.top + (Math.max(end.bottom - end.top, height) - height) / 2;
    const shown = Math.min(stack.length, max);
    let top = base;
    if (frame) {
      const lowest = base + (shown - 1) * step + height;
      if (lowest > frame.height - margin) {
        top = Math.max(margin, frame.height - margin - height - (shown - 1) * step);
      }
    }
    stack.forEach((entry, index) => {
      const x = frame ? clamp(left, margin, Math.max(margin, frame.width - margin)) : left;
      out.push({
        id: entry.id,
        label: entry.label,
        side,
        left: x,
        top: top + index * step,
        hidden: index >= max,
      });
    });
  }
  return out;
}
