/**
 * Reply Annotations — headless entry (`local.reply-annotations`).
 *
 * The whole feature is renderer-side: the button in a message's action bar,
 * the quote, the reply fields, and the block written into the composer all
 * live in `renderer/`. Every plugin still needs a main entry, so this one
 * declares nothing, holds nothing, and registers no agent tool.
 *
 * With no `rendererCallMethods` the renderer never reaches this process:
 * the feature needs `composer.insertText` and nothing else.
 */

async function onLoad() {}

async function onUnload() {}

module.exports = {
  onLoad,
  onUnload,
};
