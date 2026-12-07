/**
 * Composer caret — where the user's own caret was, in the draft's coordinates.
 *
 * The reply button is drawn while the transcript holds the selection, so by the
 * time the dialog writes a chip the composer's caret is long gone. This module
 * remembers the last caret the stock composer editor really had, converts it to
 * an offset in the draft snapshot's `text` (UTF-16, one unit per chip, one per
 * `<br>`, never a chip's label width), and puts the caret back on the chip a
 * write just landed on.
 *
 * The stock editor is `.composer-input[contenteditable="true"]`. It is read
 * through the small DOM surface any editor offers, so a test can hand it a
 * plain object tree: `nodeType`, `childNodes`, `nodeValue`, `getAttribute`,
 * `classList`, `contains`, `focus`, plus `doc.getSelection`,
 * `doc.activeElement`, `doc.addEventListener` and `doc.defaultView`.
 */
import { DRAFT_MARK, chipLabel } from "./reply-annotations.mjs";

/** The composer editor this host renders. */
export const EDITOR_SELECTOR = ".composer-input[contenteditable='true']";

/** The chip element the host draws for one mark. */
const CHIP_CLASS = "composer-chip";

/** Elements whose boundaries the draft keeps as a line break. */
const BLOCK_TAGS = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIGCAPTION",
  "FIGURE", "FOOTER", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "LI", "MAIN",
  "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TBODY", "TD", "TH", "TR", "UL",
]);

/** The events that can move or keep a caret worth remembering. */
const LISTENED = ["selectionchange", "keyup", "input", "click", "focusout", "pointerdown", "keydown"];

const HIGH_SURROGATE = /[\uD800-\uDBFF]/;
const LOW_SURROGATE = /[\uDC00-\uDFFF]/;

/** How many paints a restore waits for the host to show the new draft. */
const RESTORE_FRAMES = 12;

const tagOf = (node) => String(node?.tagName ?? node?.nodeName ?? "").toUpperCase();

const attr = (node, name) =>
  typeof node?.getAttribute === "function" ? node.getAttribute(name) : node?.attributes?.[name] ?? null;

function hasClass(node, name) {
  if (!node) return false;
  if (node.classList && typeof node.classList.contains === "function") return node.classList.contains(name) === true;
  return String(attr(node, "class") ?? node.className ?? "").split(/\s+/).includes(name);
}

/** One draft character whatever it shows: a `<br>`, or a chip's whole label. */
function isAtomic(node) {
  if (node?.nodeType !== 1) return false;
  return tagOf(node) === "BR" || hasClass(node, CHIP_CLASS);
}

const children = (node) => Array.from(node?.childNodes ?? []);

/**
 * The draft `root` shows, as units in document order. Each unit knows the
 * offset it starts at, so a caret can be converted both ways. When `stop`
 * names a DOM position, the walk also reports that position's offset.
 */
export function measureEditor(root, stop = null) {
  const units = [];
  const state = { length: 0, caret: undefined, done: false };

  const push = (unit) => {
    units.push({ ...unit, start: state.length });
    state.length += unit.length;
  };

  const visit = (node, parent, index) => {
    if (state.done || !node) return;
    if (node.nodeType === 3) {
      const value = String(node.nodeValue ?? "");
      push({ kind: "text", node, parent, index, length: value.length });
      if (stop && stop.container === node) {
        const inside = Math.min(Math.max(stop.offset, 0), value.length);
        state.caret = state.length - value.length + inside;
        state.done = true;
      }
      return;
    }
    if (node.nodeType !== 1) return;
    if (tagOf(node) === "BR") {
      push({ kind: "br", node, parent, index, length: 1 });
      if (stop && stop.container === node) {
        state.caret = state.length;
        state.done = true;
      }
      return;
    }
    if (hasClass(node, CHIP_CLASS)) {
      push({ kind: "mark", node, parent, index, length: 1 });
      if (stop && stop.container === node) {
        state.caret = state.length;
        state.done = true;
      }
      return;
    }
    const kids = children(node);
    // A caret the editor reports on an element sits before child `offset`, so
    // only the children in front of it are part of what the caret follows.
    const bounded = stop && stop.container === node ? Math.min(Math.max(stop.offset, 0), kids.length) : kids.length;
    let block = false;
    for (let child = 0; child < bounded && !state.done; child += 1) {
      const element = kids[child];
      const isBlock = element?.nodeType === 1 && BLOCK_TAGS.has(tagOf(element)) && !isAtomic(element);
      if (isBlock && block) {
        // A block wrapper next to another one is a line break in the draft.
        push({ kind: "block", node: element, parent: node, index: child, length: 1 });
      }
      if (isBlock) block = true;
      visit(element, node, child);
    }
    if (stop && stop.container === node) {
      state.caret = state.length;
      state.done = true;
    }
  };

  visit(root, null, 0);
  return { units, length: state.length, caret: state.caret };
}

/**
 * The draft an editor shows, in the model's own words: the text it would state,
 * and the label every chip in it would state (or `null` for a mark that is not
 * ours). This is what tells a bookmark from a draft that has since changed.
 */
export function projectDraft(root) {
  const model = measureEditor(root);
  let text = "";
  const chips = [];
  for (const unit of model.units) {
    if (unit.kind === "text") text += String(unit.node.nodeValue ?? "");
    else if (unit.kind === "mark") {
      text += DRAFT_MARK;
      chips.push(chipLabel(attr(unit.node, "aria-label")));
    } else text += "\n";
  }
  return { text, chips, length: model.length };
}

/** Whether an editor shows exactly the draft a snapshot states. */
export function showsSnapshot(root, snapshot) {
  if (!root || typeof snapshot?.text !== "string") return false;
  const projected = projectDraft(root);
  if (projected.text !== snapshot.text) return false;
  const marks = Array.isArray(snapshot.marks) ? snapshot.marks : [];
  if (projected.chips.length !== marks.length) return false;
  const stated = marks.map((mark) => chipLabel(mark?.label)).filter(Boolean);
  return stated.length === projected.chips.filter(Boolean).length &&
    stated.every((label, index) => label === projected.chips.filter(Boolean)[index]);
}

/** Where the draft offset `target` is: a `{ container, offset }` DOM position. */
export function locateOffset(root, target) {
  const { units, length } = measureEditor(root);
  if (typeof target !== "number" || Number.isNaN(target)) return null;
  const at = Math.min(Math.max(Math.trunc(target), 0), length);
  // Prefer a text unit, so typing continues inside the user's own text.
  for (const unit of units) {
    if (unit.kind !== "text") continue;
    if (at >= unit.start && at <= unit.start + unit.length) {
      let offset = at - unit.start;
      if (offset > 0 && offset < unit.length) {
        const value = String(unit.node.nodeValue ?? "");
        if (HIGH_SURROGATE.test(value[offset - 1]) && LOW_SURROGATE.test(value[offset])) offset -= 1;
      }
      return { container: unit.node, offset };
    }
  }
  for (const unit of units) {
    if (at < unit.start || at > unit.start + unit.length) continue;
    const offset = at > unit.start ? (unit.index ?? 0) + 1 : unit.index ?? 0;
    return { container: unit.parent ?? root, offset };
  }
  return { container: root, offset: children(root).length };
}

/** Whether two bookmarks/snapshots describe the same draft. */
function sameDraft(left, right) {
  if (!left || !right) return false;
  if (left === right) return true;
  return typeof left.generation === "number" && left.generation === right.generation;
}

/** Whether a stored editor is still a live editor this module may touch. */
function usable(editor) {
  if (!editor) return false;
  return editor.isConnected !== false;
}

function contains(root, node) {
  if (!root || !node) return false;
  if (typeof root.contains === "function") return root.contains(node) === true;
  for (let walk = node; walk; walk = walk.parentNode) if (walk === root) return true;
  return false;
}

/**
 * Bind a document's composer editor. Returns `{ update, bookmark, offset,
 * restore, dispose }`:
 *
 * - `update(snapshot)` states the draft the host last reported.
 * - `bookmark()` remembers the caret the selection is at right now, if it is
 *   collapsed inside the composer.
 * - `offset(snapshot, bookmark)` answers that caret as a `text` offset, or
 *   `undefined` when the draft no longer matches it — no bookmark, a bookmark
 *   from another draft, a detached or ambiguous editor. `undefined` is what
 *   makes a caller append at the end instead of guessing.
 * - `restore(snapshot, caret)` puts the caret back in the editor the bookmark
 *   came from, once that editor shows exactly `snapshot` again; never in
 *   another editor, never over a draft that moved on.
 */
export function bindComposerCaret(doc) {
  const view = doc?.defaultView ?? null;
  const schedule = (fn) => {
    if (typeof view?.requestAnimationFrame === "function") view.requestAnimationFrame(() => fn());
    else if (typeof view?.setTimeout === "function") view.setTimeout(fn, 0);
    else if (typeof globalThis.setTimeout === "function") globalThis.setTimeout(fn, 0);
  };

  let current = null;
  let last = null;
  let pending = null;
  let disposed = false;

  const editors = () => {
    const found = typeof doc?.querySelectorAll === "function" ? Array.from(doc.querySelectorAll(EDITOR_SELECTOR)) : [];
    return found.filter((element) => attr(element, "contenteditable") === "true");
  };

  /** The collapsed selection, or `null` for no selection at all. */
  function caretPosition() {
    const selection = typeof doc?.getSelection === "function" ? doc.getSelection() : null;
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const container = range?.startContainer ?? null;
    if (!container || range.collapsed === false) return null;
    const offset = range.startOffset;
    if (offset === null || offset === undefined) return null;
    return { container, offset };
  }

  /** Remember the caret, when the selection is collapsed inside the composer. */
  function capture() {
    if (disposed || !current) return;
    const position = caretPosition();
    if (!position) return;
    const editor = editors().find((element) => contains(element, position.container));
    if (!editor) return;
    const measured = measureEditor(editor, position);
    if (typeof measured.caret !== "number") return;
    last = { editor, offset: measured.caret, snapshot: current };
  }

  const onEvent = (event) => {
    if (disposed) return;
    // A press anywhere takes the caret away from where a restore planned to
    // put it; the click that follows may capture a new one. `pointerdown`
    // runs in the capture phase, before the transcript's own selection.
    if (event?.type === "pointerdown") {
      pending = null;
      capture();
      return;
    }
    if (event?.type === "input" || event?.type === "keydown") pending = null;
    if (event?.type === "focusout") return;
    capture();
  };

  const listeners = [];
  if (typeof doc?.addEventListener === "function") {
    for (const type of LISTENED) {
      const capturePhase = type === "pointerdown" || type === "focusout";
      doc.addEventListener(type, onEvent, capturePhase);
      listeners.push([type, onEvent, capturePhase]);
    }
  }

  return {
    /**
     * The draft the host last reported. A different draft voids every bookmark,
     * except the one the editor can state again right now: a caret the user is
     * really holding belongs to the draft on screen, so it is re-taken.
     */
    update(snapshot) {
      if (!sameDraft(current, snapshot)) {
        pending = null;
        if (last) last = { ...last, snapshot: null };
      }
      current = snapshot;
      if (last?.snapshot && sameDraft(last.snapshot, snapshot)) return;
      const position = caretPosition();
      if (position && editors().some((element) => contains(element, position.container))) capture();
    },

    bookmark() {
      capture();
      return last ? { editor: last.editor, offset: last.offset, snapshot: last.snapshot } : null;
    },

    offset(snapshot, bookmark) {
      if (disposed) return undefined;
      const mark = bookmark ?? last;
      if (!mark || typeof mark.offset !== "number") return undefined;
      if (!usable(mark.editor) || !editors().includes(mark.editor)) return undefined;
      if (!sameDraft(current, snapshot)) return undefined;
      // A bookmark is bound to the draft it was taken on: a stale one, from
      // another session or a draft that moved on, is never a usable offset.
      if (!sameDraft(mark.snapshot, snapshot)) return undefined;
      // The editor must still show exactly this draft, chips and labels
      // included: the same length alone would let a shifted draft through.
      if (!showsSnapshot(mark.editor, snapshot)) return undefined;
      const { length } = measureEditor(mark.editor);
      return mark.offset <= length ? mark.offset : undefined;
    },

    restore(snapshot, caret) {
      if (disposed) return false;
      if (!sameDraft(current, snapshot)) return false;
      if (typeof caret !== "number" || Number.isNaN(caret)) return false;
      const editor = last?.editor ?? null;
      // The editor must be the one the bookmark came from, and it must show
      // exactly the draft that was just written; nothing else is restored.
      if (!usable(editor) || !editors().includes(editor)) return false;
      const active = doc?.activeElement ?? null;
      // Never take focus from another editor the user is in.
      if (active && active !== editor && !contains(editor, active) && editors().includes(active)) return false;
      pending = { snapshot, caret, editor, frames: 0 };
      const attempt = () => {
        if (disposed || !pending || pending.snapshot !== snapshot) return;
        pending.frames += 1;
        if (pending.frames > RESTORE_FRAMES || !sameDraft(current, snapshot) || !usable(editor)) {
          pending = null;
          return;
        }
        // The host has not painted the written draft yet: wait for it.
        if (!showsSnapshot(editor, snapshot)) {
          schedule(attempt);
          return;
        }
        const spot = locateOffset(editor, caret);
        const selection = typeof doc?.getSelection === "function" ? doc.getSelection() : null;
        if (!spot || !selection) {
          pending = null;
          return;
        }
        if (typeof selection.setBaseAndExtent === "function") {
          selection.setBaseAndExtent(spot.container, spot.offset, spot.container, spot.offset);
        } else {
          const range = doc.createRange?.();
          if (!range) {
            pending = null;
            return;
          }
          range.setStart(spot.container, spot.offset);
          range.collapse?.(true);
          selection.removeAllRanges?.();
          selection.addRange?.(range);
        }
        editor.focus?.();
        pending = null;
      };
      schedule(attempt);
      return true;
    },

    dispose() {
      disposed = true;
      pending = null;
      last = null;
      current = null;
      if (typeof doc?.removeEventListener === "function") {
        for (const [type, handler, capturePhase] of listeners) {
          doc.removeEventListener(type, handler, capturePhase);
        }
      }
      listeners.length = 0;
    },
  };
}
