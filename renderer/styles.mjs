/**
 * Reply Annotations — the plugin's own sheet.
 *
 * The host scopes these rules to this plugin's mounts and layers through
 * `@scope ([data-pi-plugin="<id>"])`, so `ra-` names cannot leak into the app.
 * Colors and radii come from the app's design tokens, so both themes are
 * covered without the plugin knowing which one is on.
 */
export const REPLY_STYLES = `
/* The layer is a zero-size fixed element; its content fills the viewport but
   only the controls inside it take the pointer. */
.ra-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

/* The button that follows the selection. Its anchor point is its bottom
   center, which is where floatingAnchor() puts it. */
.ra-pick {
  position: fixed;
  transform: translate(-50%, -100%);
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--ds-border-default, rgb(255 255 255 / 0.12));
  background: var(--ds-bg-elevated-opaque, #262626);
  color: var(--ds-text-primary, #f2f2f2);
  font: inherit;
  font-size: var(--text-xs, 12px);
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 6px 18px rgb(0 0 0 / 0.34);
  white-space: nowrap;
}

.ra-pick:hover {
  background: var(--ds-bg-secondary, #2e2e2e);
  border-color: var(--ds-border-strong, rgb(255 255 255 / 0.2));
}

.ra-backdrop {
  position: fixed;
  inset: 0;
  pointer-events: auto;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgb(0 0 0 / 0.34);
}

/* A card that follows its fields: both grow to fit their text, so the dialog
   gets taller instead of hiding lines behind a scrollbar. */
.ra-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(620px, 100%);
  max-height: min(90vh, 820px);
  padding: 14px;
  border: 1px solid var(--ds-border-default, rgb(255 255 255 / 0.08));
  border-radius: var(--radius-md, 12px);
  background: var(--ds-bg-elevated-opaque, #1f1f1f);
  color: var(--ds-text-primary, #f2f2f2);
  box-shadow: 0 18px 48px rgb(0 0 0 / 0.45);
  font-size: var(--text-sm, 13px);
  overflow: auto;
}

/* Two labelled panes: the quote reads as a quiet excerpt, the answer as the
   user's own prose. Different background, border, size and color. */
.ra-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
}

/* Both panes size to their content; the fields cap themselves. */
.ra-section-quote,
.ra-section-answer {
  flex: 0 0 auto;
}

.ra-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ra-title {
  font-size: var(--text-md, 14px);
  font-weight: 600;
}

.ra-close {
  border: 0;
  background: transparent;
  color: var(--ds-text-muted, rgb(255 255 255 / 0.55));
  cursor: pointer;
  border-radius: var(--radius-2xs, 6px);
  padding: 2px 6px;
  line-height: 1;
}

.ra-close:hover {
  background: var(--ds-bg-hover, rgb(255 255 255 / 0.08));
  color: var(--ds-text-primary, #f2f2f2);
}

/* The quoted passage: a quiet inset excerpt with a left rule, clearly not the
   user's own writing. Its text is a field, so it can be selected and rewritten. */
.ra-quote {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 12px 10px;
  border: 1px solid var(--ds-border-subtle, rgb(255 255 255 / 0.06));
  border-left: 3px solid var(--ds-border-strong, rgb(255 255 255 / 0.28));
  border-radius: var(--radius-xs, 8px);
  background: var(--ds-bg-inset, rgb(0 0 0 / 0.3));
}

.ra-quote:focus-within {
  border-color: var(--ds-border-strong, rgb(255 255 255 / 0.18));
}

.ra-quote-label {
  color: var(--ds-text-muted, rgb(255 255 255 / 0.5));
  font-size: var(--text-xs, 12px);
}

/* The quote's head: its label, and — only when the passage holds math — the one
   toggle between reading it rendered and editing its source. */
.ra-quote-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ra-quote-toggle {
  padding: 0 6px;
  border: 1px solid var(--ds-border-default, rgb(255 255 255 / 0.12));
  border-radius: var(--radius-2xs, 6px);
  background: transparent;
  color: var(--ds-text-muted, rgb(255 255 255 / 0.6));
  font: inherit;
  font-size: var(--text-xs, 12px);
  line-height: 1.5;
  cursor: pointer;
}

.ra-quote-toggle:hover {
  background: var(--ds-bg-hover, rgb(255 255 255 / 0.08));
  color: var(--ds-text-primary, #f2f2f2);
}

.ra-quote-toggle:focus-visible {
  outline: 2px solid var(--ds-focus, #f2f2f2);
  outline-offset: 1px;
}

/* The read-only rendering of the quote. It reads the field's text; the field is
   the source and the only thing that is edited. */
.ra-quote-preview {
  display: block;
  min-height: 26px;
  max-height: 34vh;
  overflow: auto;
  padding: 0;
  color: var(--ds-text-secondary, rgb(255 255 255 / 0.66));
  font-size: var(--text-xs, 12px);
  line-height: 1.6;
  user-select: text;
}

/* KaTeX's MathML only: Chromium lays it out itself, so there is no stylesheet,
   font or image to fetch — these rules only place it in the flow. */
.ra-math-quote {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ra-math-quote math {
  font-size: 1.1em;
}

.ra-math-block {
  display: block;
  margin: 4px 0;
  overflow-x: auto;
  overflow-y: hidden;
}

/* A formula the editor cannot parse yet: show exactly the characters typed. */
.ra-math-literal {
  color: var(--ds-text-muted, rgb(255 255 255 / 0.55));
  white-space: pre-wrap;
}

/* Height comes from the text (useAutoGrow); past the cap it scrolls itself. */
.ra-quote-input {
  width: 100%;
  min-height: 26px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ds-text-secondary, rgb(255 255 255 / 0.66));
  font-family: inherit;
  font-size: var(--text-xs, 12px);
  line-height: 1.5;
  resize: none;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}

.ra-quote-input:focus {
  outline: none;
  color: var(--ds-text-primary, #f2f2f2);
}

/* What a placed 引用 chip shows when it is clicked: the passage and the answer
   that chip carries. */
.ra-peek {
  position: fixed;
  transform: translateY(-100%);
  pointer-events: auto;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: min(460px, 60vw);
  max-height: 220px;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--ds-border-default, rgb(255 255 255 / 0.12));
  border-radius: var(--radius-xs, 8px);
  background: var(--ds-bg-elevated-opaque, #262626);
  color: var(--ds-text-secondary, rgb(255 255 255 / 0.72));
  box-shadow: 0 10px 28px rgb(0 0 0 / 0.4);
  font-size: var(--text-sm, 13px);
}

.ra-peek-label {
  color: var(--ds-text-muted, rgb(255 255 255 / 0.5));
  font-size: var(--text-xs, 12px);
}

.ra-peek-quote {
  color: var(--ds-text-muted, rgb(255 255 255 / 0.55));
  font-size: var(--text-xs, 12px);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ra-peek-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ra-peek-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding-top: 2px;
  border-top: 1px solid var(--ds-border-subtle, rgb(255 255 255 / 0.06));
}

.ra-answer-label {
  color: var(--ds-text-muted, rgb(255 255 255 / 0.5));
  font-size: var(--text-xs, 12px);
}

.ra-answer-input {
  width: 100%;
  min-height: 96px;
  padding: 10px 12px;
  border-radius: var(--radius-xs, 8px);
  border: 1px solid var(--ds-border-default, rgb(255 255 255 / 0.12));
  background: var(--ds-field-inset-bg, rgb(255 255 255 / 0.05));
  color: var(--ds-text-primary, #f2f2f2);
  font-family: inherit;
  font-size: var(--text-md, 14px);
  line-height: 1.55;
  resize: none;
  overflow: auto;
}

.ra-answer-input:focus {
  outline: none;
  border-color: var(--ds-focus, #f2f2f2);
}

.ra-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ra-footer {
  justify-content: flex-end;
  padding-top: 2px;
  border-top: 1px solid var(--ds-border-subtle, rgb(255 255 255 / 0.06));
}

.ra-primary,
.ra-secondary {
  padding: 5px 12px;
  border-radius: var(--radius-xs, 8px);
  font: inherit;
  cursor: pointer;
}

.ra-primary {
  border: 1px solid transparent;
  background: var(--ds-accent, #f2f2f2);
  color: var(--ds-bg-primary, #111);
}

.ra-primary:disabled {
  opacity: 0.45;
  cursor: default;
}

.ra-secondary {
  border: 1px solid var(--ds-border-default, rgb(255 255 255 / 0.12));
  background: transparent;
  color: var(--ds-text-secondary, rgb(255 255 255 / 0.75));
}

.ra-error {
  color: var(--ds-danger, #ff6b6b);
  font-size: var(--text-xs, 12px);
}

/* A source mark: the small [引用 N] chip a placed reply leaves beside the end of
   the passage it quotes. It lives in its own layer, not in the message row, so
   the transcript's markup and the text selection are untouched.

   Both the layer and the chip are fixed to the viewport. The layer takes no
   pointer, and the chip turns the pointer back on for itself — the plugin's
   root layer above it is transparent to the pointer on purpose, and a chip
   there would otherwise be unclickable. The chip stays below the Reply button
   (z-index 0 here, drawn later in the tree) and below this plugin's own
   dialog and peek panel, which use 1 and 2. */
.ra-marks {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}

/* The host paints .composer-chip[data-plugin-mark]. The plugin owns the
   anchor position and the focus indication of its edit button. */
.ra-mark {
  position: fixed;
  pointer-events: auto;
  appearance: none;
  border: 0;
  font-family: inherit;
  font-weight: inherit;
  cursor: pointer;
}

.ra-mark:focus-visible {
  outline: 2px solid var(--ds-focus, #f2f2f2);
  outline-offset: 1px;
}

/* A chip placed to the left of the passage end hangs from its right edge, which
   is the point source-anchor.mjs computed. */
.ra-mark-left {
  transform: translateX(-100%);
}

`;
