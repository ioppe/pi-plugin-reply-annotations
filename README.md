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
3. Set the caret in the composer before selecting a passage. Each chip is
   inserted at that position, including the first one. With no saved caret,
   placement starts at the end of the draft. After insertion, continue typing
   immediately after the new chip. For example:

   ```
   1. [引用 1]
   2. supporting text
   3. [引用 2]
   ```

4. Each newly quoted passage also gets a clickable **引用 N** next to its
   source in the conversation. Click it to edit that reply, or click the
   composer chip and choose **编辑**. Saving from either place updates the
   same draft chip in place. Source buttons follow the active unsent draft
   while the plugin is loaded. Removing or sending a chip clears its marker.

Nothing is sent by the plugin. The chips are draft content; you still press
Send.

## Quoting a formula

Select prose and formulas together. The reply dialog displays each formula in
place, including subscripts, fractions and display equations. **编辑原文**
opens the editable TeX and **预览** returns to the typeset passage. A click
on a placed draft chip shows the saved passage again. The model receives the
same TeX source in the ordinary blockquote. The preview runs offline using
KaTeX 0.16.47, bundled with its MIT license in `renderer/vendor/`.

## What the chips carry

The model receives the selected passage as a Markdown blockquote. Each quoted
line starts with `> `, and an empty line inside the passage becomes `>`.
The reply you wrote for that passage follows after a blank line. Text you type
directly after the chips starts flush left, one blank line below the last
reply. Additional spaces and newlines you type yourself are kept.

```text
> First line of the selected passage
> Second line of the selected passage

Explain how these two steps are related.

I also have a question about the next section.
```

PI-Desktop shows the `>` characters in sent user messages. Each chip stays
compact in the composer. You can place several chips side by side and edit a
quote from an earlier draft.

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
version=$(node -p 'require("./manifest.json").version')
git tag "v$version" && git push origin main "refs/tags/v$version"
```

## License

MIT — see [LICENSE](LICENSE).
