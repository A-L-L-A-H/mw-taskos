# ADR-001: Global Unified Plan-TaskOS MCP Rollout

## Context
Antigravity, Claude Code, Codex CLI, and Cursor maintain separate global MCP configuration formats (`.gemini/config/mcp_config.json`, `.claude.json`, `.codex/config.toml`, `.cursor/mcp.json`).

## Decision
- Extend `sync-manager.ts` to support safe, idempotent merging/upgrading of both JSON (`mcpServers["plan-taskos"]`) and TOML (`[mcp_servers.plan-taskos]`) configs while preserving all existing entries (`magpie`, `bili`, `[projects.*]`, `[model_providers.magpie]`).
- Omit fixed `--repo` in global MCP args so every coding agent binds dynamically to its current workspace folder.
