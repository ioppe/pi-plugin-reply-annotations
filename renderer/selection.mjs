/**
 * Which selection deserves a Reply button, and where that button goes.
 *
 * The rules are deliberately strict, because the whole point of this plugin is
 * that a reply is anchored to a passage the user picked:
 *
 * - a non-collapsed selection of non-blank text,
 * - inside **one** message row (a drag across rows raises nothing),
 * - in the row's readable body — never in the action bar, a plugin slot, the
 *   composer, or a field the user is typing in,
 * - a non-empty on-screen box, so an off-screen or detached range raises
 *   nothing either.
 *
 * `describeSelection` reads the DOM; `floatingAnchor` is pure arithmetic.
 */

import { readSelectionText } from "./selection-math.mjs";

/** Attributes and classes the host puts on the surfaces this plugin reads. */
export const ROW_CLASS = "message-row";
const ROW_SELECTOR = `.${ROW_CLASS}`;
/** Chrome that must never anchor a reply. */
const CHROME_SELECTORS = [".message-actions", ".pi-plugin-slot", "[data-composer-dock]", ".composer"];
/** Fields the user types in: their selection is not a transcript passage. */
const FIELD_SELECTOR = "textarea, input, [contenteditable='true']";

function elementOf(node) {
  if (!node) return null;
  return node.nodeType === 1 ? node : (node.parentElement ?? null);
}

/**
 * What the current selection means to this plugin, or `null` when it must not
 * raise a button. `selection` is a DOM `Selection`; the result carries the
 * excerpt text, the message it came from, and its viewport box.
 */
export function describeSelection(selection) {
  if (!selection || (selection.rangeCount ?? 0) === 0) return null;
  if (selection.isCollapsed) return null;
  const selected = String(selection.toString?.() ?? "");
  if (!selected.trim()) return null;
  const range = selection.getRangeAt?.(0);
  const element = elementOf(range?.commonAncestorContainer);
  if (!element || typeof element.closest !== "function") return null;
  // One row only: a range whose ends sit in different rows has the transcript
  // as its common ancestor, and there is no row to anchor to.
  const row = element.closest(ROW_SELECTOR);
  if (!row) return null;
  for (const chrome of CHROME_SELECTORS) if (element.closest(chrome)) return null;
  if (element.closest(FIELD_SELECTOR)) return null;

  const raw = range.getBoundingClientRect?.();
  const box =
    raw && (raw.width > 0 || raw.height > 0)
      ? { left: raw.left, top: raw.top, width: raw.width, height: raw.height }
      : null;
  if (!box) return null;

  const messageId =
    row.getAttribute?.("data-message-id") ??
    element.closest("[data-message-id]")?.getAttribute?.("data-message-id") ??
    null;
  if (!messageId) return null;

  // A rendered formula's two layers duplicate each other in `toString`; where
  // the passage holds one, quote the author's TeX instead. A plain passage is
  // left exactly as the browser reported it.
  const text = readSelectionText(range) ?? selected;

  return { text, messageId, rect: box };
}

/** `value` kept inside `[min, max]`; an inverted range collapses to `min`. */
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Where a floating button anchored to `rect` sits: horizontally centered on the
 * selection, `gap` above it, clamped into a viewport of `viewport` with
 * `margin` of slack. The button paints itself with
 * `transform: translate(-50%, -100%)`, so this is the point it hangs from.
 */
export function floatingAnchor(rect, viewport, { gap = 8, margin = 8 } = {}) {
  const width = Math.max(0, Number(viewport?.width) || 0);
  const height = Math.max(0, Number(viewport?.height) || 0);
  const left = (Number(rect?.left) || 0) + (Number(rect?.width) || 0) / 2;
  const top = (Number(rect?.top) || 0) - gap;
  return {
    left: clamp(left, margin, width - margin),
    top: clamp(top, margin, height - margin),
  };
}
