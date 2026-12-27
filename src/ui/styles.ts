export const NEXT_PROMPT_STYLES = `
[data-input-scroll] > :has(> [data-composer-placeholder] [data-dsh-next-prompt="ready"]) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
[data-input-scroll] > :has(> [data-composer-placeholder] [data-dsh-next-prompt="ready"]) > [data-composer-input],
[data-input-scroll] > :has(> [data-composer-placeholder] [data-dsh-next-prompt="ready"]) > [contenteditable],
[data-input-scroll] > :has(> [data-composer-placeholder] [data-dsh-next-prompt="ready"]) > [data-composer-placeholder] {
  grid-area: 1 / 1;
  min-width: 0;
}
[data-input-scroll] [data-composer-placeholder]:has([data-dsh-next-prompt="ready"]) {
  position: static;
  inset: auto;
  display: block;
  box-sizing: border-box;
  min-height: 36px;
  padding: 4px 8px 0 14px;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  overflow: visible;
  text-overflow: clip;
  -webkit-line-clamp: unset;
  line-clamp: unset;
  font-size: inherit;
  line-height: inherit;
  pointer-events: none;
  user-select: none;
}
[data-input-scroll] > :has(> [data-composer-input][data-composer-composing]) > [data-composer-placeholder],
[data-input-scroll] > :has(> [contenteditable][data-composer-composing]) > [data-composer-placeholder] {
  position: absolute;
  visibility: hidden;
}
.dsh-np-ghost {
  display: inline;
  color: var(--dsw-alias-label-caption);
  opacity: 0.92;
}
.dsh-np-text {
  display: inline;
}
.dsh-np-loading {
  font-style: italic;
  opacity: 0.72;
}
.dsh-np-badge {
  display: inline-flex;
  align-items: center;
  vertical-align: 1px;
  margin-left: 7px;
  padding: 0 6px;
  height: 18px;
  border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 72%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 10.5px;
  line-height: 1;
  font-weight: 500;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.dsh-np-settings,
.dsh-np-settings * {
  box-sizing: border-box;
}
.dsh-np-settings {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  padding: 2px 0 18px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.5;
}
.dsh-np-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.dsh-np-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dsh-np-title {
  margin: 0;
  font-size: 19px;
  font-weight: 650;
}
.dsh-np-ver {
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 10.5px;
}
.dsh-np-sub {
  margin: 5px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
}
.dsh-np-card {
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 13px;
  background: var(--dsw-alias-bg-layer-1);
  overflow: hidden;
}
.dsh-np-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 16px;
}
.dsh-np-row + .dsh-np-row {
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.dsh-np-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-np-label {
  font-size: 13px;
  font-weight: 580;
  color: var(--dsw-alias-label-primary);
}
.dsh-np-hint {
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-np-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 9px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  gap: 2px;
  flex: none;
}
.dsh-np-seg-btn {
  padding: 4px 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dsh-np-seg-btn-active {
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.dsh-np-seg-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dsh-np-model-ctrl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.dsh-np-select {
  min-width: 210px;
  max-width: 290px;
  padding: 6px 9px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
}
.dsh-np-select:disabled,
.dsh-np-switch:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dsh-np-range-wrap {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 200px;
}
.dsh-np-range {
  flex: 1;
  accent-color: var(--dsw-alias-brand-primary);
  cursor: pointer;
}
.dsh-np-val {
  min-width: 48px;
  text-align: right;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}
.dsh-np-switch {
  position: relative;
  flex: none;
  width: 36px;
  height: 20px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  cursor: pointer;
}
.dsh-np-switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--dsw-alias-label-secondary);
  transition: transform 120ms ease;
}
.dsh-np-switch[aria-checked="true"] {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
}
.dsh-np-switch[aria-checked="true"]::after {
  transform: translateX(16px);
  background: var(--dsw-alias-bg-base);
}
.dsh-np-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.dsh-np-status {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-np-actions {
  display: flex;
  gap: 8px;
}
.dsh-np-btn {
  padding: 6px 11px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dsh-np-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dsh-np-kbd {
  display: inline-block;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
}
`
