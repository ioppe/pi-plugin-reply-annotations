/**
 * The `[引用 N]` marks a placed chip leaves beside the passage it quotes.
 *
 * Each entry is `{ id, label, anchor }`: `id` is whatever the caller keys its
 * own state by, `label` is the chip's name (`引用 3`) and `anchor` is the
 * descriptor `captureSourceAnchor` took. A mark is a real `<button>` in the
 * plugin's own fixed layer next to the **end of the selected text** — never a
 * node inside a message row, so the transcript's markup, the user's selection,
 * copy behavior and KaTeX MathML stay exactly as the host wrote them.
 *
 * Timing is the hard part, and it lives in `source-anchor.mjs`: on every scroll
 * and resize, and once per coalesced frame after the transcript changes, each
 * anchor is resolved again against the current document. A row that was
 * replaced or virtualized is found by message id, the passage by cached node
 * paths, and the result is accepted only when the text and its context still
 * match. Anything else hides the mark: a gone row, another message, a rewritten
 * passage, or a box that no longer touches the viewport.
 *
 * A press on a mark only ever calls `onEdit(id)`. It changes no draft, and it
 * does not collapse the text selection, because the press is answered before
 * the browser can move the caret.
 */
import { createElement as h, useEffect, useRef, useState } from "react";
import { layoutSourceMarks, resolveSourceAnchor } from "./source-anchor.mjs";

// Match the stock plugin-mark glyph. The host's composer-chip classes supply
// the geometry, contrast, and typography for the active theme.
const puzzleIcon = h("span", { className: "composer-chip-icon", "aria-hidden": true },
  h("svg", {
    width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", focusable: "false",
  }, h("path", { d: "M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z" })),
);

const EMPTY = Object.freeze([]);

/** Any painted modal hides the marks: the caller is looking at something else. */
const MODAL_SELECTOR = "[aria-modal='true'], .ra-backdrop";

/** Whether a modal is actually on screen, not merely left mounted and inert. */
function modalOnScreen(doc) {
  let modal = null;
  try {
    modal = doc.querySelector?.(MODAL_SELECTOR) ?? null;
  } catch {
    return false;
  }
  if (!modal) return false;
  const rects = modal.getClientRects?.();
  if (!rects) return true;
  for (const rect of rects) {
    if (rect && (rect.width > 0 || rect.height > 0)) return true;
  }
  return false;
}

/** Two placements are the same when nothing visible about them changed. */
function placementKey(list) {
  return list
    .map((mark) => `${mark.id}|${mark.label}|${Math.round(mark.left)}|${Math.round(mark.top)}|${mark.side}|${mark.hidden ? 1 : 0}`)
    .join(";");
}

/**
 * The marks for `entries`, in the plugin's own fixed overlay.
 *
 * `entries` empty is a valid state and renders nothing — the caller passes an
 * empty list while a dialog is open. `onEdit(id)` receives the entry's own id.
 */
export function SourceQuoteMarks({ entries = EMPTY, onEdit }) {
  const list = Array.isArray(entries) ? entries : EMPTY;
  /** `[{ id, label, left, top, side, hidden }]`, viewport coordinates. */
  const [placed, setPlaced] = useState(EMPTY);
  /** A modal covers the transcript, or the window is gone: show nothing. */
  const [blocked, setBlocked] = useState(false);
  const root = useRef(null);
  /** The latest `entries` prop, read by the measurement outside a render. */
  const latest = useRef(list);
  const schedule = useRef(() => {});

  // One set of listeners for the component's whole life; the entries arrive
  // through a ref so a new array from the caller never re-subscribes.
  useEffect(() => {
    const win = globalThis.window;
    const doc = globalThis.document;
    if (!win || !doc) return undefined;

    let frame = 0;
    const measure = () => {
      frame = 0;
      const viewport = { width: win.innerWidth, height: win.innerHeight };
      const found = [];
      for (const entry of latest.current) {
        if (!entry || !entry.anchor) continue;
        const resolved = resolveSourceAnchor(entry.anchor, viewport);
        if (!resolved) continue;
        found.push({ id: entry.id, label: entry.label, end: resolved.end });
      }
      const next = layoutSourceMarks(found, viewport);
      setPlaced((previous) => (placementKey(previous) === placementKey(next) ? previous : next));
      const nextBlocked = modalOnScreen(doc);
      setBlocked((previous) => (previous === nextBlocked ? previous : nextBlocked));
    };
    const request = () => {
      if (frame) return;
      frame = win.requestAnimationFrame?.(measure) ?? 0;
      if (!frame) measure();
    };
    schedule.current = request;

    doc.addEventListener("scroll", request, true);
    win.addEventListener("resize", request);

    // Same-message DOM replacement and virtualization: the row can be swapped
    // without any scroll at all. One coalesced frame per mutation batch, and a
    // batch inside this component's own layer is ignored, so the layer cannot
    // feed itself.
    let observer = null;
    const Observer = win.MutationObserver ?? globalThis.MutationObserver;
    if (typeof Observer === "function" && doc.body) {
      observer = new Observer((records) => {
        for (const record of records) {
          const target = record.target;
          if (root.current && target && (target === root.current || root.current.contains?.(target))) continue;
          request();
          return;
        }
      });
      observer.observe(doc.body, {
        childList: true, characterData: true, subtree: true, attributes: true,
        attributeFilter: ["hidden", "inert", "data-message-id"],
      });
    }

    measure();
    return () => {
      doc.removeEventListener("scroll", request, true);
      win.removeEventListener("resize", request);
      observer?.disconnect();
      if (frame) win.cancelAnimationFrame?.(frame);
      schedule.current = () => {};
    };
  }, []);

  // New entries, or a changed chip list: place them at once.
  useEffect(() => {
    latest.current = list;
    schedule.current();
  }, [list]);

  const visible = blocked ? EMPTY : placed.filter((mark) => !mark.hidden);
  if (visible.length === 0) return null;

  return h(
    "div",
    { className: "ra-marks", "data-reply-source-layer": "", ref: root },
    visible.map((mark) =>
      h(
        "button",
        {
          key: mark.id,
          type: "button",
          className: `composer-chip ra-mark${mark.side === "left" ? " ra-mark-left" : ""}`,
          "data-plugin-mark": "mark",
          "aria-haspopup": "dialog",
          // The chip's name is its label, and it is what the mark stands for.
          "data-reply-source-mark": mark.label,
          style: { left: `${mark.left}px`, top: `${mark.top}px` },
          title: `${mark.label}：编辑这条引用`,
          "aria-label": `${mark.label}：编辑这条引用`,
          // Keep the text selection alive: a plain press would collapse it
          // before the click that opens the chip reaches us.
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => onEdit?.(mark.id),
        },
        puzzleIcon,
        h("span", { className: "composer-chip-name" }, mark.label),
      ),
    ),
  );
}
