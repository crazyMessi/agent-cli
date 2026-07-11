# Changelog

## Unreleased

- Redesigned the default CLI around user tasks: connect a supplier, switch a supplier, refresh OpenCode models, or open advanced settings.
- Added `connect`, `use`, `models`, and `advanced` commands while preserving the existing per-tool commands and JSON editing routes.
- Added a quick OpenAI-compatible connection flow that derives provider metadata, uses safer auth-file defaults, discovers the complete OpenCode model catalog, and leaves the default model unselected.
- Added transactional multi-tool application so a Codex + OpenCode activation has one confirmation and rolls back native files and profiles if any target fails.
- Quick connections now clear stale native default-model selections, validate safe HTTP(S) Base URLs before accepting credentials, and avoid provider-ID collisions with saved or unmanaged native providers.
- Profile rollback now restores whether `profiles.json` existed at all, not only its JSON content.
- Added OpenCode `--sync-models <profile>` and an interactive menu route to import every model from an OpenAI-compatible `/models` endpoint.
- Added safe model discovery with request timeout, endpoint validation, redirect blocking, and non-destructive model merging.
- Added rollback protection for profile application and model synchronization across profile storage and native configuration files.

## 0.1.0

- Rebuilt the project as `agent-cli`.
- Added named connection profiles for Claude Code, Codex, and OpenCode.
- Added interactive native-config and JSON editing routes for all three tools.
