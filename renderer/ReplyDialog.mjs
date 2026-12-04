/**
 * The reply dialog: the quoted passage, one answer field, and the single action
 * that puts the reply in the composer.
 *
 * Writing the answer and placing it is one step — an intermediate "add this
 * reply" list only asked the user to confirm the same text twice.
 *
 * The quote is **editable**: it sits under a `引用` label as a field, so it can
 * be selected, copied and rewritten before it is placed. What the user leaves in
 * that box is what the chip carries.
 *
 * A passage that holds a formula can also be read rendered: one small toggle
 * swaps the field for a read-only preview (KaTeX MathML, no font or stylesheet
 * fetched at run time) and back. The text field stays the only state — the
 * preview reads it and never writes back — so an edit that is momentarily
 * invalid is still safe to leave and return from.
 *
 * Both fields grow to fit their text (up to a share of the window), so reading a
 * long passage or writing a long answer does not mean scrolling a small box.
 * Nothing here sends a prompt: the insert only writes a draft chip the user still
 * has to send.
 */
import { createElement as h, useEffect, useRef, useState } from "react";
import { MathQuote, looksLikeMath } from "./QuoteMath.mjs";
import { draftWithMarks, replaceMarkDraft } from "./reply-annotations.mjs";
/** The largest a field grows before it scrolls on its own, in px. */
function growCap(fraction) {
  const height = globalThis.window?.innerHeight ?? 800;
  return Math.max(120, Math.round(height * fraction));
}

/**
 * Height that shows `value` without a scrollbar, updated whenever the text or
 * the window changes. A field is capped so one long passage cannot push the
 * buttons off-screen; past the cap that field scrolls by itself.
 */
/**
 * Height that shows `value` without a scrollbar, updated whenever the text or
 * the window changes. A field is capped so one long passage cannot push the
 * buttons off-screen; past the cap that field scrolls by itself. `shown` is a
 * dependency because a field that was hidden measured nothing.
 */
function useAutoGrow(value, cap, shown = true) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !shown) return;
    const fit = () => {
      node.style.height = "0px";
      node.style.height = `${Math.min(Math.max(node.scrollHeight, 26), cap())}px`;
    };
    fit();
    const win = globalThis.window;
    win?.addEventListener("resize", fit);
    return () => win?.removeEventListener("resize", fit);
  }, [value, cap, shown]);
  return ref;
}

const quoteCap = () => growCap(0.34);
const answerCap = () => growCap(0.42);

/**
 * The quoted passage: a `引用` label over the text itself. The text is a field,
 * not a label, so it can be selected and rewritten, and it grows to fit what it
 * holds instead of hiding lines behind a scrollbar.
 *
 * A quote that holds math opens rendered, because a formula is the part that is
 * unreadable as source; `编辑原文` brings the field back. The toggle stays while
 * the field holds math at all — the quote opened with it, or the edit does — so
 * halving a delimiter mid-edit never strands the user without a way back to the
 * preview. A plain quote is the field, exactly as before, with no toggle.
 */
function QuoteBlock({ value, onChange }) {
  /** Whether this passage ever offered a rendering; keeps the toggle reachable. */
  const [mathQuote] = useState(() => looksLikeMath(value));
  const [preview, setPreview] = useState(mathQuote);
  const field = useAutoGrow(value, quoteCap, !preview);
  /** Only a press on the toggle moves the caret into the field. */
  const focusField = useRef(false);
  useEffect(() => {
    if (preview || !focusField.current) return;
    focusField.current = false;
    field.current?.focus();
  }, [preview, field]);
  const toggleable = mathQuote || looksLikeMath(value);
  return h(
    "section",
    { className: "ra-section ra-section-quote", "data-reply-quote": "" },
    h(
      "div",
      { className: "ra-quote-head" },
      h("span", { className: "ra-quote-label" }, "引用"),
      toggleable
        ? h(
            "button",
            {
              type: "button",
              className: "ra-quote-toggle",
              "data-reply-quote-toggle": preview ? "preview" : "edit",
              "aria-label": preview ? "编辑引用的原文" : "预览引用里的公式",
              title: preview ? "编辑引用的原文" : "预览引用里的公式",
              onClick: () => {
                focusField.current = preview;
                setPreview((current) => !current);
              },
            },
            preview ? "编辑原文" : "预览",
          )
        : null,
    ),
    // The field stays mounted, so the source is always a real editable field
    // and losing the preview cannot lose the text.
    h("textarea", {
      ref: field,
      className: "ra-quote-input",
      "data-reply-quote-input": "",
      "aria-label": "引用的内容，可修改",
      hidden: preview,
      value,
      onChange: (event) => onChange(event.target.value),
    }),
    preview ? h(MathQuote, { text: value, className: "ra-quote-preview" }) : null,
  );
}

export function ReplyDialog({ excerpt, answer: initialAnswer, editing, pi, onClose }) {
  /** The passage as it will be placed; the user may rewrite it. */
  const [quote, setQuote] = useState(excerpt);
  const [answer, setAnswer] = useState(initialAnswer ?? "");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const field = useAutoGrow(answer, answerCap);

  useEffect(() => {
    field.current?.focus();
  }, []);

  /** The one action: place this reply as a chip in the composer. */
  const place = async () => {
    if (!answer.trim() || busy) {
      setError(answer.trim() ? null : "先写下这条回复。");
      return;
    }
    if (!quote.trim()) {
      setError("引用的内容不能为空。");
      return;
    }
    setBusy(true);
    try {
      const item = { excerpt: quote, comment: answer };
      // The chip goes where the user's own draft already is: read it first, then
      // replace it with the same text plus one `引用 N` chip — or, when editing,
      // with the same chips where that one carries the rewritten text.
      const snapshot = await pi.dispatch("composer.readDraft", {});
      const pluginId = pi.plugin?.id;
      const next = editing
        ? replaceMarkDraft(snapshot, editing.label, item, pluginId)
        : draftWithMarks(snapshot, [item], pluginId);
      if (!next) {
        setError("这枚引用已经不在输入框里了，重新选一段吧。");
        return;
      }
      await pi.dispatch("composer.replaceDraft", {
        expectedGeneration: snapshot.generation,
        text: next.text,
        marks: next.marks,
      });
      onClose();
    } catch (failure) {
      setError(`写入输入框失败：${failure?.message ?? failure}`);
    } finally {
      setBusy(false);
    }
  };

  return h(
    "div",
    {
      className: "ra-backdrop",
      "data-reply-dialog": "",
      // A press that starts on the backdrop discards the dialog; one that
      // starts inside it and ends here (a text drag) does not.
      onMouseDown: (event) => {
        if (event.target === event.currentTarget) onClose();
      },
      onKeyDown: (event) => {
        if (event.key === "Escape" && !event.isComposing) onClose();
        // Cmd/Ctrl+Enter places the reply without reaching for the button.
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) {
          event.preventDefault();
          void place();
        }
      },
    },
    h(
      "div",
      {
        className: "ra-dialog",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": "回复",
      },
      h(
        "header",
        { className: "ra-header" },
        h("span", { className: "ra-title" }, editing ? `编辑 ${editing.label}` : "回复"),
        h(
          "button",
          { type: "button", className: "ra-close", title: "关闭", "aria-label": "关闭", onClick: onClose },
          "✕",
        ),
      ),
      h(QuoteBlock, { value: quote, onChange: setQuote }),
      h(
        "section",
        { className: "ra-section ra-section-answer" },
        h("span", { className: "ra-answer-label" }, "回复"),
        h("textarea", {
          ref: field,
          className: "ra-answer-input",
          value: answer,
          placeholder: "写下你对这段内容的回复…",
          "aria-label": "回复内容",
          "data-reply-field": "",
          onChange: (event) => setAnswer(event.target.value),
        }),
      ),
      error ? h("span", { className: "ra-error", role: "alert" }, error) : null,
      h(
        "footer",
        { className: "ra-footer" },
        h(
          "button",
          {
            type: "button",
            className: "ra-primary",
            "data-reply-insert": "",
            disabled: busy,
            onClick: () => void place(),
          },
          busy ? (editing ? "更新中…" : "插入中…") : editing ? "更新引用" : "插入到输入框",
        ),
        h("button", { type: "button", className: "ra-secondary", onClick: onClose }, "关闭"),
      ),
    ),
  );
}
