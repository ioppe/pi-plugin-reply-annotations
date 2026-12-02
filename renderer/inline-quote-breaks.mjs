/** The value stays a real LF; only its layout after our own mark is compact. */
import { DRAFT_MARK, usesDraftBreak } from "./reply-annotations.mjs";

const EDITOR = '.composer-input[contenteditable="true"]';

// The host projects marks in draft order. Require both a mark written in the
// new format and the actual following LF. In particular, do not collapse a
// user-authored break after an older quote or another plugin's mark.
function draftSlots(snapshot, pluginId) {
  if (!snapshot?.marks?.length || typeof snapshot.text !== "string") return null;
  if (!snapshot.marks.some(m => m.kind === "plugin" && m.pluginId === pluginId && usesDraftBreak(m.send))) {
    return null;
  }
  let from = 0;
  const slots = [];
  const labels = new Set();
  for (const mark of snapshot.marks) {
    const at = snapshot.text.indexOf(DRAFT_MARK, from);
    if (at < 0) return null;
    from = at + 1;
    const own = mark.kind === "plugin" && mark.pluginId === pluginId;
    if (own && labels.has(mark.label)) return null;
    if (own) labels.add(mark.label);
    slots.push({ kind: mark.kind, label: mark.label, pluginId: mark.pluginId,
      compact: own && usesDraftBreak(mark.send) && snapshot.text[from] === "\n" });
  }
  return !snapshot.text.includes(DRAFT_MARK, from) && slots.some(s => s.compact) ? slots : null;
}

function matchingBreaks(editor, slots) {
  const chips = editor.querySelectorAll('.composer-chip');
  if (chips.length !== slots.length) return [];
  const next = [];
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i], chip = chips[i];
    const kind = chip.dataset.pluginMark;
    const expected = slot.kind === "plugin" ? "mark" : slot.kind === "fold" ? "fold" : undefined;
    if (kind !== expected || chip.querySelector('.composer-chip-name')?.textContent !== slot.label ||
        (kind === "mark" && chip.title !== slot.pluginId)) return [];
    if (slot.compact && chip.nextSibling?.nodeName === "BR") next.push(chip.nextSibling);
  }
  return next;
}

/** Follow host repaints, restoring only BRs whose visibility this binding changed. */
export function bindInlineQuoteBreaks(doc, pluginId) {
  const owned = new Set();
  let slots = null, editor = null, observer = null, disposed = false;
  function reconcile() {
    const wanted = new Set(editor && slots ? matchingBreaks(editor, slots) : []);
    for (const br of owned) {
      if (!wanted.has(br)) { br.hidden = false; owned.delete(br); }
    }
    for (const br of wanted) {
      if (!br.hidden) { br.hidden = true; owned.add(br); }
    }
  }
  function attach(next) {
    if (next !== editor) {
      observer?.disconnect();
      observer = null;
      editor = next;
      if (editor) {
        observer = new doc.defaultView.MutationObserver(reconcile);
        // paintEditorValue replaces children; our own attribute writes do not trigger this observer.
        observer.observe(editor, { childList: true, subtree: true });
      }
    }
    reconcile();
  }
  return {
    update(snapshot) {
      if (disposed) return;
      slots = draftSlots(snapshot, pluginId);
      const editors = slots ? doc.querySelectorAll(EDITOR) : [];
      attach(editors.length === 1 ? editors[0] : null);
    },
    dispose() {
      disposed = true;
      slots = null;
      attach(null);
    },
  };
}
