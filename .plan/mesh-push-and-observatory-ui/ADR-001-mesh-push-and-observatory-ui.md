# ADR-001: Layer 2 Push Wakeup & Observatory UI

## Decision
- Store cross-session push wakeup subscriptions in `~/.plan-taskos/mesh.sqlite` (`mesh_push_targets`).
- Support loopback-guarded HTTP webhooks and Antigravity `ConversationService/CreateConversation` triggers on `@mention` or Magpie job completion.
- Expose blocking zero-token `mesh_wait` and `swarm_job_wait` MCP tools so host LLMs never burn tokens polling or rely on manual cron schedules.
- Render live Global Cross-Project Mesh sessions/feed and Magpie background jobs directly inside Observatory's Swarm tab.
