/**
 * The whole surface: a Reply button that follows the user's text selection, the
 * dialog it opens, and the panel a placed `引用 N` chip opens.
 *
 * There is no message-wide entry point on purpose. Selecting a passage *is* the
 * gesture — replying to a whole message needs no plugin, the composer already
 * sits below it. So the button appears only while a selection exists inside one
 * message row, and it carries the passage it was raised for.
 *
 * The draft is the only source of truth about placed chips: `subscribeDraft`
 * reports what the composer holds, so a deleted chip takes its panel with it and
 * a renumbered chip shows up under its new label without any bookkeeping here.
 *
 * The overlay lives in the plugin's own layer (viewport-fixed, above the app),
 * because a button anchored to a selection cannot live inside a message row: the
 * row clips its content and its action bar fades out when the pointer leaves.
 */
import { createElement as h, useEffect, useRef, useState } from "react";
import { MathQuote, looksLikeMath } from "./QuoteMath.mjs";
import { ReplyDialog } from "./ReplyDialog.mjs";
import { bindQuoteDraftSession } from "./quote-draft-session.mjs";
import { captureSourceAnchor } from "./source-anchor.mjs";
import { SourceQuoteMarks } from "./SourceQuoteMarks.mjs";
import { chipLabel, clampExcerpt, splitReplySend } from "./reply-annotations.mjs";
import { describeSelection, floatingAnchor } from "./selection.mjs";

/** How far above the selection the button floats, and its viewport margin. */
const GAP = 8;
const MARGIN = 8;

export function ReplyOverlay({ pi }) {
  /** What the button currently points at: `{ text, left, top }`. */
  const [target, setTarget] = useState(null);
  /** The open dialog: `{ excerpt, answer, editing }`, or `null`. */
  const [opened, setOpened] = useState(null);
  /** Draft chips and the active source marks associated with their host IDs. */
  const [{ chips, entries }, setDraft] = useState({ chips: [], entries: [] });
  const session = useRef(null);
  const activeDialog = useRef(null);
  function show(dialog) {
    activeDialog.current = dialog;
    setOpened(dialog);
  }
  /** The chip the user asked to read: `{ label, left, top }`, or `null`. */
  const [peek, setPeek] = useState(null);
  const frame = useRef(0);

  useEffect(() => {
    const win = globalThis.window;
    const doc = globalThis.document;
    if (!win || !doc) return undefined;

    const measure = () => {
      frame.current = 0;
      const selection = win.getSelection?.();
      const found = describeSelection(selection);
      if (!found) {
        setTarget(null);
        return;
      }
      const { left, top } = floatingAnchor(
        found.rect,
        { width: win.innerWidth, height: win.innerHeight },
        { gap: GAP, margin: MARGIN },
      );
      const anchor = captureSourceAnchor(selection, found.messageId);
      setTarget({ text: found.text, anchor, left, top });
    };
    const schedule = () => {
      if (frame.current) return;
      frame.current = win.requestAnimationFrame(measure);
    };

    doc.addEventListener("selectionchange", schedule);
    doc.addEventListener("pointerup", schedule, true);
    doc.addEventListener("keyup", schedule, true);
    // Capture: the transcript scrolls inside a container, not the window.
    doc.addEventListener("scroll", schedule, true);
    win.addEventListener("resize", schedule);
    return () => {
      doc.removeEventListener("selectionchange", schedule);
      doc.removeEventListener("pointerup", schedule, true);
      doc.removeEventListener("keyup", schedule, true);
      doc.removeEventListener("scroll", schedule, true);
      win.removeEventListener("resize", schedule);
      if (frame.current) win.cancelAnimationFrame(frame.current);
    };
  }, []);

  useEffect(() => {
    const bound = bindQuoteDraftSession(pi, document, setDraft);
    session.current = bound;
    return () => {
      session.current = null;
      activeDialog.current = null;
      bound.dispose();
    };
  }, [pi]);

  // A placed chip is the host's own element and answers no click of its own, so
  // the plugin opens the panel itself when one of its chips is clicked.
  useEffect(() => {
    const win = globalThis.window;
    const doc = globalThis.document;
    if (!win || !doc) return undefined;
    const onClick = (event) => {
      const node = event.target;
      if (node?.closest?.(".ra-peek")) return;
      const chip = node?.closest?.(".composer-chip");
      if (!chip || chip.hasAttribute("data-reply-source-mark")) {
        setPeek(null);
        return;
      }
      const label = chipLabel(chip.getAttribute?.("aria-label"));
      const own = (chip.title === pi.plugin.id || chip.getAttribute("aria-label")?.endsWith(` — ${pi.plugin.id}`)) &&
        !node.closest?.(".composer-chip-remove");
      const matches = own && label ? chips.filter(entry => entry.label === label) : [];
      if (matches.length !== 1) {
        setPeek(null);
        return;
      }
      const rect = chip.getBoundingClientRect();
      setPeek({ id: matches[0].id, left: rect.left, top: rect.top - GAP });
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !event.isComposing) setPeek(null);
    };
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("keydown", onKeyDown);
    return () => {
      doc.removeEventListener("click", onClick, true);
      doc.removeEventListener("keydown", onKeyDown);
    };
  }, [chips, pi]);

  const openDialog = () => {
    if (!target || !session.current) return;
    show({ ...session.current.opening(), anchor: target.anchor, excerpt: clampExcerpt(target.text), answer: "", editing: null });
    setTarget(null);
  };

  function editChip(id) {
    const chip = chips.find(entry => entry.id === id);
    if (!chip || !session.current) return;
    const { excerpt, comment } = splitReplySend(chip.send);
    show({ ...session.current.opening(), excerpt, answer: comment, editing: { id, label: chip.label } });
    setPeek(null);
    setTarget(null);
  }

  const picker =
    target && !opened
      ? h(
          "button",
          {
            type: "button",
            className: "ra-pick",
            "data-reply-pick": "",
            style: { left: `${target.left}px`, top: `${target.top}px` },
            // Keep the selection alive: a plain press would collapse it before
            // the click that opens the dialog runs.
            onMouseDown: (event) => event.preventDefault(),
            onClick: openDialog,
          },
          "回复",
        )
      : null;

  const dialog = opened
    ? h(ReplyDialog, {
        excerpt: opened.excerpt,
        answer: opened.answer,
        editing: opened.editing,
        onPlace: (item) => session.current?.place(opened, item, () => activeDialog.current === opened),
        onClose: () => { if (activeDialog.current === opened) show(null); },
      })
    : null;

  const peeked = peek
    ? (() => {
        const chip = chips.find(entry => entry.id === peek.id);
        if (!chip) return null;
        const { excerpt, comment } = splitReplySend(chip.send);
        // The panel shows the same quote the dialog does, so a formula reads the
        // same in both. A plain passage stays exactly what it was.
        const quote = looksLikeMath(excerpt)
          ? h(MathQuote, { text: excerpt, className: "ra-peek-quote" })
          : h("span", { className: "ra-peek-quote" }, excerpt);
        return h(
          "div",
          {
            className: "ra-peek",
            "data-reply-peek": chip.label,
            style: { left: `${peek.left}px`, top: `${peek.top}px` },
            role: "group",
            "aria-label": chip.label,
          },
          h("span", { className: "ra-peek-label" }, chip.label),
          quote,
          comment ? h("span", { className: "ra-peek-text" }, comment) : null,
          h(
            "div",
            { className: "ra-peek-actions" },
            h(
              "button",
              { type: "button", className: "ra-secondary", "data-reply-edit": "", onClick: () => editChip(chip.id) },
              "编辑",
            ),
          ),
        );
      })()
    : null;

  return h("div", { className: "ra-root" },
    !opened && entries.length > 0 && h(SourceQuoteMarks, { entries, onEdit: editChip }), picker, peeked, dialog);
}
