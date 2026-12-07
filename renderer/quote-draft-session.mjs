/** Source attachments live only as long as the corresponding active draft marks. */
import { bindComposerCaret } from "./composer-caret.mjs";
import { bindInlineQuoteBreaks } from "./inline-quote-breaks.mjs";
import { planQuoteWrite } from "./reply-annotations.mjs";

function ownQuotes(snapshot, pluginId) {
  return (snapshot?.marks ?? []).filter(mark => mark.kind === "plugin" && mark.pluginId === pluginId &&
    typeof mark.id === "string" && typeof mark.send === "string" && mark.label.startsWith("引用 "));
}

/** The host allocates new mark IDs during a whole-draft write. Pair by slot
 * only after confirming the acknowledged snapshot, never by quote contents. */
function confirms(plan, snapshot, receipt, pluginId) {
  return snapshot?.generation === receipt?.generation && snapshot?.text === plan.text &&
    Array.isArray(snapshot.marks) && snapshot.marks.length === plan.marks.length && plan.marks.every((input, i) => {
      const mark = snapshot.marks[i];
      return "id" in input ? mark.id === input.id : mark.kind === "plugin" && mark.pluginId === pluginId &&
        mark.label === input.label && mark.send === input.send;
    });
}

export function bindQuoteDraftSession(pi, doc, publish) {
  const pluginId = pi.plugin.id;
  const caret = bindComposerCaret(doc);
  const breaks = bindInlineQuoteBreaks(doc, pluginId);
  let latest = null;
  let anchors = new Map();
  let disposed = false;
  function notify() {
    const chips = ownQuotes(latest, pluginId);
    const live = new Set(chips.map(chip => chip.id));
    for (const id of anchors.keys()) if (!live.has(id)) anchors.delete(id);
    publish({ chips, entries: chips.filter(chip => anchors.has(chip.id)).map(chip => ({
      id: chip.id, label: chip.label, anchor: anchors.get(chip.id),
    })) });
  }
  const unsubscribe = pi.composer.subscribeDraft(snapshot => {
    latest = snapshot;
    breaks.update(snapshot);
    caret.update(snapshot);
    notify();
  });
  return {
    opening() { return { generation: latest?.generation, bookmark: caret.bookmark() }; },
    async place(dialog, item, current) {
      const before = await pi.dispatch("composer.readDraft", {});
      if (disposed || !current()) return;
      if (before.generation !== dialog.generation) throw new Error("输入框已变化，请关闭弹窗后重新选择引用。");
      const plan = planQuoteWrite(before, item, pluginId, dialog.editing
        ? { editId: dialog.editing.id } : { offset: caret.offset(before, dialog.bookmark) });
      if (!plan) throw new Error(dialog.editing ? "这枚引用已不在输入框中。" : "无法在当前草稿中插入引用。");
      const prior = new Map(anchors);
      const receipt = await pi.dispatch("composer.replaceDraft", {
        expectedGeneration: before.generation, text: plan.text, marks: plan.marks,
      });
      if (disposed) return;
      // The stock host publishes its new draft before resolving replaceDraft.
      // A later generation already belongs to a different edit or session.
      if (!confirms(plan, latest, receipt, pluginId)) return;
      const next = new Map();
      plan.slotIds.forEach((oldId, i) => {
        const anchor = oldId == null && i === plan.targetIndex ? dialog.anchor : prior.get(oldId);
        if (anchor) next.set(latest.marks[i].id, anchor);
      });
      anchors = next;
      notify();
      if (!dialog.editing && current()) caret.restore(latest, plan.caret);
    },
    dispose() {
      disposed = true;
      unsubscribe?.();
      breaks.dispose();
      caret.dispose();
      anchors.clear();
      latest = null;
    },
  };
}
