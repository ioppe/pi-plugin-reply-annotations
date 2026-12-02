import assert from "node:assert/strict";
import test from "node:test";
import { bindInlineQuoteBreaks } from "../renderer/inline-quote-breaks.mjs";
import { DRAFT_MARK as M, replySendText } from "../renderer/reply-annotations.mjs";

const id = "ioppe.reply-annotations";
const current = replySendText({ excerpt: "quoted", comment: "answer" });
const mark = (label, send = current, pluginId = id) => ({ kind: "plugin", pluginId, label, send });
const br = (hidden = false) => ({ nodeName: "BR", hidden });
function chip(m, nextSibling) {
  return { dataset: { pluginMark: m.kind === "plugin" ? "mark" : undefined },
    title: m.pluginId || m.label, nextSibling, querySelector: () => ({ textContent: m.label }) };
}
function fixture() {
  const f = { chips: [], active: true, ambiguous: false, observed: null };
  const editor = { querySelectorAll: () => f.chips };
  class Observer {
    constructor(cb) { this.cb = cb; }
    observe(e, options) { assert.equal(e, editor); assert.equal(options.attributes, undefined); f.observed = this; }
    disconnect() { f.observed = null; }
  }
  const doc = { defaultView: { MutationObserver: Observer },
    querySelectorAll: () => !f.active ? [] : f.ambiguous ? [editor, editor] : [editor] };
  f.binding = bindInlineQuoteBreaks(doc, id);
  return f;
}

test("only the managed quote's first LF is compact, never a foreign or user break", () => {
  const f = fixture();
  const marks = [mark("引用 1"), mark("引用 2", current + "\n"),
    mark("引用 3", current, "other.plugin"), { kind: "host", label: "a.txt" }];
  const breaks = marks.map(() => br());
  const typed = br(); breaks[0].nextSibling = typed;
  f.chips = marks.map((m, i) => chip(m, breaks[i]));
  f.binding.update({ text: `${M}\n\n${M}\n${M}\n${M}\nbody`, marks });
  assert.deepEqual(breaks.map(b => b.hidden), [true, false, false, false]);
  assert.equal(typed.hidden, false);
  const repainted = br(); f.chips[0].nextSibling = repainted; f.observed.cb();
  assert.equal(repainted.hidden, true); assert.equal(breaks[0].hidden, false);
  f.binding.update({ text: `${M}x${M}\n${M}\n${M}\nbody`, marks });
  assert.equal(repainted.hidden, false, "an LF seen only in the DOM is not ours");
  assert.equal(f.observed, null);
});

test("ambiguous/stale views, cleanup, and already hidden nodes fail closed", () => {
  const f = fixture(), marks = [mark("引用 1"), mark("引用 2")];
  const first = br(), second = br(true), snapshot = { text: `${M}\n${M}\n`, marks };
  f.chips = [chip(marks[0], first), chip(marks[1], second)];
  f.binding.update(snapshot); assert.equal(first.hidden, true);
  f.chips.reverse(); f.observed.cb(); assert.equal(first.hidden, false);
  f.chips.reverse(); f.binding.update(snapshot);
  f.ambiguous = true; f.binding.update(snapshot); assert.equal(first.hidden, false);
  f.ambiguous = false; f.binding.update(snapshot); f.binding.update(null);
  assert.equal(f.observed, null); assert.equal(first.hidden, false);
  f.binding.update(snapshot); f.binding.dispose(); f.binding.update(snapshot);
  assert.equal(first.hidden, false); assert.equal(second.hidden, true, "not hidden by us");
  assert.equal(f.observed, null);
});
