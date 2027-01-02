# Changelog

All notable changes to `@jamesdasd/dsh-prompt-tab` will be documented in this file.

## [0.1.2] - 2027-01-02

### Added
- Subtle GitHub Star and collapsible optional support footer in Settings and READMEs.

## [0.1.1] - 2027-01-01

### Fixed
- Corrected npm package repository metadata to `jhlbzl/dsh-prompt-tab` so plugin catalogs and npm-based detection associate the package with the renamed repository.

## [0.1.0] - 2026-12-27

### Added
- Inline next-prompt ghost text in DSH's native `conversation.input.placeholder` slot with `Tab` completion (single-step `Ctrl+Z` undo, never auto-sends).
- Switchable **Complete** (boundary-complete 1–3 sentences) and **Concise** (1 sentence) prompt styles via Settings or `Alt+S`, with full multi-line auto-grow ghost rendering and an inline trailing `Tab` badge (zero truncation and zero layout jump on `Tab`).
- Dedicated lightweight auxiliary model selector in Settings with parallel provider discovery and on-demand refresh, plus automatic reasoning-effort lowering (`efforts[0]` / `none` / `off` / `minimal` / `low`) and safe output headroom for thinking-only models.
- Switchable `auto` (predict once per completed turn) and `manual` (`Alt+P`) modes, in-memory 64-entry LRU cache, fresh-angle regeneration on repeat `Alt+P`, and brief non-intrusive inline feedback on manual errors.
- Cross-platform hotkey matching (`event.code`), native Chinese & English UI dictionaries, and strict Cordis Proxy + bundle-size unit test coverage (`lib/client.js` ~32 KB, `< 35 KB` budget).
