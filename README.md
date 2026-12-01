# Reply Annotations

Quote a passage of a conversation in PI-Desktop and answer it — the reply lands
in the composer as a compact `引用` chip that carries both the quoted text and
your answer.

`ioppe.reply-annotations` · MIT · one permission (`renderer.extension`)

## How it works

1. **Select text inside one message.** A small **回复** button floats above the
   selection. Nothing is raised without a selection: replying to a whole message
   needs no plugin, the composer already sits below it.
2. Click it, write the answer, and **插入到输入框** places it — one step. The
   passage sits under a `引用` label as an editable field, so you can select,
   copy or rewrite it before it is placed; the answer field grows with its text.
3. Repeat for another passage. Each reply becomes its own chip:

   ```
   your draft        [引用 1] [引用 2]
   ```

4. Click a placed chip to read what it carries, and **编辑** to rewrite that
   chip in place (same label, same position).

Nothing is sent by the plugin. The chips are draft content; you still press
Send.

## What the chips carry

Each chip's replace-with text is the quoted passage followed by your answer:

```text
▍ the passage you selected
  second line

what you think about it

what you type in the composer
```

The chip's text ends with a blank line, so whatever you type after it in the
composer starts a paragraph of its own instead of continuing the answer's line.

A new chip lands right after the chip already in the draft, not on a new
paragraph: a plugin cannot read the composer caret (`replaceDraft` carries no
caret), so the end of the chip run is the closest stand-in for "where the user
is". With no chip yet, it goes at the end of the draft.

A user message in this host is rendered as **plain text** — no Markdown — so
`> quote` and `**bold**` would appear literally. The structure is therefore
drawn with one character: the quoted passage opens with a `▍` rail (its
continuation lines two spaces in, a blank line inside the passage keeping the
rail), then one blank line, then the answer as plain text. The rail is what makes
the first half read as a quotation, and it is also the boundary
`splitReplySend` uses. Hard line
breaks from the passage stay, and long lines wrap to the bubble width.

So the prompt the model receives contains every quote and every answer in
order, while the composer stays short.

Chips are renumbered `引用 1..N` in draft order on every write, so deleting one
never leaves two chips with the same label. Renumbering happens on a write
rather than on the delete, because the host refuses a draft write while the
composer has focus.

## Install

- **From the plugin center**: PI-Desktop → Extensions → Marketplace → search
  *Reply Annotations*.
- **From this folder (development)**: Extensions → 已安装 → 加载本地插件 → pick
  this directory, then grant `renderer.extension`.

## Permissions

| Permission | Why |
|---|---|
| `renderer.extension` | The plugin draws its own button and dialog in the chat window and reads your text selection. |

No `fs.*`, no `net.*`, no agent tools, no background service. It never sends a
prompt, never creates a session, and writes nothing outside the composer draft.

## Files

| Path | What it is |
|---|---|
| `manifest.json` | Identity, the two composer words, the one permission |
| `main.js` | Empty headless entry — the work is all renderer-side |
| `renderer/index.mjs` | Opens the layer, mounts the overlay, unmounts on unload |
| `renderer/ReplyOverlay.mjs` | Selection watcher, floating button, chip panel |
| `renderer/selection.mjs` | Which selections qualify, where the button sits |
| `renderer/ReplyDialog.mjs` | The dialog: editable quote, answer, one action |
| `renderer/reply-annotations.mjs` | Chip text, draft writes, renumbering |
| `renderer/styles.mjs` | Scoped `ra-` stylesheet on the app's design tokens |

## Publishing

```bash
pi-plugin check   .
pi-plugin publish .        # writes dist/<id>-<version>.piplug + submission.json
```

`publish` pins the repository, the tag and the commit the package was built
from, so tag before publishing:

```bash
git tag v0.1.0 && git push origin main --tags
```

## License

MIT — see [LICENSE](LICENSE).
