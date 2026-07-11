# Changelog

## Unreleased

- Added OpenCode `--sync-models <profile>` and an interactive menu route to import every model from an OpenAI-compatible `/models` endpoint.
- Added safe model discovery with request timeout, endpoint validation, redirect blocking, and non-destructive model merging.
- Added rollback protection for profile application and model synchronization across profile storage and native configuration files.

## 0.1.0

- Rebuilt the project as `agent-cli`.
- Added named connection profiles for Claude Code, Codex, and OpenCode.
- Added interactive native-config and JSON editing routes for all three tools.
