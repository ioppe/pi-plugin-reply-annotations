import test from "node:test";
import assert from "node:assert/strict";
import { splitQuoteMath } from "../renderer/quote-math.mjs";
import { replySendText, splitReplySend } from "../renderer/reply-annotations.mjs";

test("quote preview keeps inline and display equations at their positions, including authored whitespace", () => {
  const input = String.raw`设 \(O_i\) 为 5，且 \(r_i=2\)。` + "\n\n" + String.raw`\[Q=\max(5,4)+\max(2,1)=7\]`;
  const parts = splitQuoteMath(input);
  assert.deepEqual(parts.filter(p => p.kind === "math").map(p => [p.tex, p.display]), [
    ["O_i", false], ["r_i=2", false], [String.raw`Q=\max(5,4)+\max(2,1)=7`, true],
  ]);
  assert.equal(parts.map(p => p.raw ?? p.text).join(""), input);
  const item = { excerpt: input, comment: "请解释这个公式。" };
  assert.deepEqual(splitReplySend(replySendText(item)), item);
});

test("literal code, prices, escaped delimiters and incomplete equations remain editable text", () => {
  for (const value of ["付 $5 或 $10。", "`$x$` 与 `\\(x_i\\)`", String.raw`\\(x_i\\)`, String.raw`\(no closing`, "$$unfinished"]) {
    assert.deepEqual(splitQuoteMath(value), [{ kind: "text", text: value }]);
  }
  const parts = splitQuoteMath(String.raw`$10 对应 \(O_i\)，也可写 $O_i$。`);
  assert.deepEqual(parts.filter(p => p.kind === "math").map(p => p.tex), ["O_i", "O_i"]);
  assert.deepEqual(splitQuoteMath("价钱 $5，公式 $x_i$。").filter(p => p.kind === "math").map(p => p.tex), ["x_i"]);
  assert.deepEqual(splitQuoteMath("$$\na+b\n$$"), [{ kind: "math", raw: "$$\na+b\n$$", tex: "\na+b\n", display: true }]);
});
