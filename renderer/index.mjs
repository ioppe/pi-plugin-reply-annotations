/**
 * Reply Annotations — the renderer entry (`local.reply-annotations`).
 *
 * One layer for the whole feature: the floating Reply button that follows a
 * text selection, and the dialog it opens. The host scopes the injected sheet
 * to this plugin (`data-pi-plugin`), which covers the layer element too.
 *
 * There is no slot registration and no message-wide button: selecting a passage
 * is the entry point (`./ReplyOverlay.mjs`), and the only thing the plugin asks
 * of the host is `composer.insertText` to write the block into the draft.
 */
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { ReplyOverlay } from "./ReplyOverlay.mjs";
import { REPLY_STYLES } from "./styles.mjs";

/** The mounted root; unloading the plugin is what ends the overlay. */
let mounted = null;

export function onLoad(pi) {
  pi.ui.injectStyle(REPLY_STYLES);
  // A layer instead of a slot: the button hangs over the transcript near the
  // selection, and the dialog needs to escape the row's clipping and stacking
  // context.
  const layer = pi.ui.openLayer();
  mounted = createRoot(layer.element);
  mounted.render(h(ReplyOverlay, { pi }));
}

export function onUnload() {
  mounted?.unmount();
  mounted = null;
}
