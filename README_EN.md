# DSH Prompt Tab

[![GitHub stars](https://img.shields.io/github/stars/jhlbzl/dsh-prompt-tab?style=social)](https://github.com/jhlbzl/dsh-prompt-tab) · English | [简体中文](./README.md)

A lightweight, context-aware **next-prompt ghost-text** plugin for **DeepSeek Harness (DSH)**. When an agent turn finishes, it infers your most likely next prompt from the recent compact conversation context, displays it as subtle inline ghost text in the empty composer, and inserts it on **`Tab`** (never auto-sends; single-step `Ctrl+Z` undo).

## Highlights

- **Ultra-lean footprint**: Client bundle `~32 KB` (`24 KB` npm tarball), only 7 focused settings, zero session-log writes, zero DSH core edits, and zero credential access.
- **Two switchable prompt styles (`Alt+S`)**:
  - **Complete (default)**: 1–3 tight sentences adding clear goal, file/scope boundary, and verification criteria (wraps cleanly across multiple lines inside the composer so you can read the full suggestion before pressing `Tab` with zero layout jump).
  - **Concise (1 line)**: Short, direct single-sentence follow-up.
- **Fast, low-cost inference**:
  - Pick a dedicated lightweight model (e.g. Flash) in Settings, or leave empty to follow the active session model.
  - Automatically lowers reasoning effort to the minimum supported level (`none` / `off` / `minimal` / `low`), strips long code blocks and base64 payloads, and caps context character budget.
  - Auto mode predicts once when a live turn finishes (0 cost when browsing historical sessions), backed by an in-memory 64-entry LRU cache. Pressing `Alt+P` again actively generates a fresh alternative.
- **Conflict-free composer UX**: `Tab` activates only when the composer is focused, empty, idle, not composing IME input, and no `/` or `@` menu is open. Cross-platform hotkeys (`Alt+P` / `Alt+S` / `Esc`) match physical key codes for macOS and IME reliability.
- **Native bilingual UI**: Automatically follows DeepSeek Harness's Chinese / English UI locale.

## Hotkeys (active when the empty composer is focused)

| Shortcut | Action |
| --- | --- |
| `Tab` | Insert ghost text into the composer (undoable with `Ctrl+Z`, never auto-sends) |
| `Alt + P` | Manually predict / regenerate a different angle |
| `Alt + S` | Toggle between **Complete** and **Concise** style |
| `Esc` | Dismiss the current suggestion |

## Installation

### Option 1: DSH Plugin Manager (Recommended)

Open DeepSeek Harness → **Plugins** → **Add Plugin**, and install:

```text
@jamesdasd/dsh-prompt-tab
```

### Option 2: DSH CLI

```bash
dsh plugin --profile desktop add @jamesdasd/dsh-prompt-tab
```

Restart DeepSeek Harness, then open **Plugins → Prompt Tab** to optionally choose a fast lightweight model override and your preferred default style.

## Local Development

```bash
git clone https://github.com/jhlbzl/dsh-prompt-tab.git
cd dsh-prompt-tab
npm install
npm run verify   # typecheck + unit tests + build lib/index.js and lib/client.js
```

Link a local checkout to your desktop profile:

```bash
dsh plugin --profile desktop add "link:$(pwd)"
```

## Privacy & Safety

- Reads only recent visible text turns of the active session inside the local DSH Host and calls models you already configured in DSH.
- Predictions stay in memory only (64-entry LRU cache cleared on unload), are never persisted to session logs, and are never sent to external servers.

## Support

Maintained in spare time as a free, open-source project. If this plugin saves you time, a free ⭐ **Star** on GitHub is always appreciated—or you can optionally buy me a coffee:

<details>
<summary>☕ WeChat Appreciation Code (Optional)</summary>
<p align="center">
  <img src="https://raw.githubusercontent.com/jhlbzl/dsh-prompt-tab/main/assets/sponsor.png" alt="WeChat Appreciation Code" width="220" />
</p>
</details>

## License

[MIT](./LICENSE)
