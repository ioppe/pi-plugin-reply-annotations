/**
 * Math inside a quoted passage: the source stays the only state, this only
 * paints a read-only rendering of it.
 *
 * The dialog and the placed-chip panel show a quote with the same code. The
 * supplied splitter decides which runs are math — it is the only judge, so a
 * price like `$5` never becomes a formula here either — and KaTeX turns each run
 * into MathML that Chromium lays out itself: no KaTeX stylesheet, no web font,
 * nothing fetched at runtime.
 *
 * Nothing here interprets the quote as markup. Text runs become text nodes and a
 * formula is rendered straight into a plugin-owned `<span>`, so a passage that
 * happens to contain `<b>` or `<img onerror=…>` stays text. The container is
 * written only by this module, never by React, and never from an HTML string.
 *
 * Bounds: past `MAX_TEXT` characters nothing renders, past `MAX_FORMULAS`
 * formulas the remaining ones stay literal, and KaTeX itself is capped by
 * `maxExpand` / `maxSize` so one `\def`-heavy passage cannot stall the renderer.
 */
import { createElement as h, useEffect, useRef } from "react";
import { splitQuoteMath } from "./quote-math.mjs";

/** Longer passages are shown as plain text; a preview is not worth the cost. */
const MAX_TEXT = 20000;
/** How many formulas one passage may render before the rest stay literal. */
const MAX_FORMULAS = 24;
/** Ceiling on KaTeX macro expansion, so `\def` chains cannot run away. */
const MAX_EXPAND = 200;
/** Largest delimiter size a formula may ask for, in em. */
const MAX_SIZE = 20;

/**
 * The passage's parts when it holds at least one formula, otherwise `null`.
 * Detection is the splitter's own verdict, so the 预览 toggle appears exactly
 * when there is something to render.
 */
function mathSegments(text) {
  if (text.length > MAX_TEXT) return null;
  const segments = splitQuoteMath(text);
  return segments.some((part) => part.kind === "math") ? segments : null;
}

export function looksLikeMath(text) {
  return mathSegments(text) !== null;
}

/** Loaded once per page, and only once a quote actually has math to show. */
let katexLoading;

function loadKatex() {
  // A missing or broken module resolves to `null`: the quote then stays literal.
  katexLoading ??= import("./vendor/katex.mjs").then(
    (module) => module.default,
    () => null,
  );
  return katexLoading;
}

function appendText(fragment, doc, text) {
  if (text) fragment.appendChild(doc.createTextNode(text));
}

/** One formula, or its literal source when KaTeX cannot read it. */
function appendMath(fragment, doc, part, katex) {
  const box = doc.createElement("span");
  box.className = part.display ? "ra-math-block" : "ra-math-inline";
  try {
    katex.render(part.tex, box, {
      output: "mathml",
      displayMode: part.display,
      throwOnError: true,
      trust: false,
      strict: "ignore",
      maxExpand: MAX_EXPAND,
      maxSize: MAX_SIZE,
    });
  } catch {
    // An edit in progress is allowed to be invalid: show exactly what was
    // typed, and keep the text around it.
    box.className = "ra-math-literal";
    box.textContent = part.raw;
  }
  fragment.appendChild(box);
}

/**
 * Paint `text` into `node`: text runs as text, formulas as MathML. Returns a
 * cancel function, because KaTeX loads asynchronously and the quote may have
 * changed (or the panel closed) by the time it arrives.
 */
export function paintQuoteMath(node, text) {
  let live = true;
  const cancel = () => {
    live = false;
  };
  // The literal source is what is shown until (and unless) a rendering exists.
  node.textContent = text;
  const segments = mathSegments(text);
  if (!segments) return cancel;
  const doc = node.ownerDocument;

  void loadKatex().then((katex) => {
    if (!live || !katex) return;
    const fragment = doc.createDocumentFragment();
    let formulas = 0;
    for (const part of segments) {
      if (part.kind !== "math") {
        appendText(fragment, doc, part.text);
      } else if ((formulas += 1) > MAX_FORMULAS) {
        appendText(fragment, doc, part.raw);
      } else {
        appendMath(fragment, doc, part, katex);
      }
    }
    if (!live) return;
    node.textContent = "";
    node.appendChild(fragment);
  });

  return cancel;
}

/**
 * The read-only rendering of a quote. React owns the element but never its
 * children: the effect above is the only writer, which is what keeps the
 * rendering out of the component tree and out of any HTML string.
 */
export function MathQuote({ text, className }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    return paintQuoteMath(node, text);
  }, [text]);
  return h("span", {
    ref,
    className: ["ra-math-quote", className].filter(Boolean).join(" "),
    "data-reply-quote-preview": "",
  });
}
