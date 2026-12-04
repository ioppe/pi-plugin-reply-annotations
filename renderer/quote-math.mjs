/** Read math fences in quote text while retaining the exact source for edits and sending. */
export function splitQuoteMath(text) {
  const parts = [];
  let emitted = 0;
  let open = null;
  let codeFence = "";
  for (const match of text.matchAll(/\\[\s\S]|`+|\$+|\r?\n/g)) {
    const token = match[0];
    const at = match.index;
    if (open) {
      // Single-dollar spans end with their line. Prose prices can open a
      // candidate, but a dollar before a digit cannot close that candidate.
      if (open.close === "$" && token.endsWith("\n")) open = null;
      if (open && token === open.close) {
        if (open.close === "$" && (/\s/.test(text[at - 1]) || /\d/.test(text[at + 1] ?? ""))) {
          if (text[at + 1] && !/\s/.test(text[at + 1])) open = { ...open, start: at, body: at + 1 };
          continue;
        }
        const tex = text.slice(open.body, at);
        if (tex.trim()) {
          if (open.start > emitted) parts.push({ kind: "text", text: text.slice(emitted, open.start) });
          emitted = at + token.length;
          parts.push({ kind: "math", raw: text.slice(open.start, emitted), tex, display: open.display });
        }
        open = null;
        continue;
      }
      // A literal or unmatched dollar should never claim a later equation
      // extracted from the selection with explicit TeX delimiters.
      if (open && (token === "\\(" || token === "\\[")) open = null;
      if (open) continue;
    }
    if (token.startsWith("`")) {
      if (!codeFence) codeFence = token;
      else if (codeFence === token) codeFence = "";
      continue;
    }
    if (codeFence) continue;
    const close = token === "\\(" ? "\\)" : token === "\\[" ? "\\]"
      : token === "$$" ? "$$" : token === "$" && text[at + 1] && !/\s/.test(text[at + 1]) ? "$" : null;
    if (close) open = { start: at, body: at + token.length, close, display: token === "\\[" || token === "$$" };
  }
  if (emitted < text.length) parts.push({ kind: "text", text: text.slice(emitted) });
  return parts;
}
