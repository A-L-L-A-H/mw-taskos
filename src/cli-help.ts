/**
 * CLI Help Text & Usage Formatting
 *
 * Extracted from cli.ts for maintainability.
 */

export function printHelp(): void {
  process.stdout.write(
    [
      "plan-taskos — Cognitive WorkGraph OS CLI",
      "",
      "Usage: plan-taskos <command> [args] [flags]",
      "",
      "Commands:",
      "  init <plan-id> --title <t>     scaffold a new plan bundle",
      "  status [plan-id]               show wave completion, leases, and ready frontier",
      "  wave add <plan-id> --id <W>    append a wave JSON + spec markdown shard",
      "  task add <plan-id> --wave <W>  append a validated micro-task + spec section",
      "  compile-spec [plan-id] --from  compile a blueprint JSON into a full plan bundle",
      "  lint [plan-id]                 validate schemas, ownership disjointness, cycles",
      "  reindex                        rebuild .plan/.brain/taskos.sqlite from Git",
      "  dag [plan-id]                  wave stats, frontier, Boss Critical Path",
      "  next [plan-id] [--claim]       O(1) Cognitive Micro-Brief for next ready task",
      "  recall <query>                 hybrid BM25+Ollama Brain recall",
      "  impact <file-or-urn>           2-hop blast radius",
      "  claim <task-id>                claim a task lease",
      "  verify <task-id>               run the task's verify commands",
      "  complete <task-id> [--commit]  seal proof + optional atomic commit",
      "  fail <task-id> --reason <m>    record a failure",
      "  block <task-id> --reason <m>   mark a task blocked",
      "  sleep                          Non-REM episodic consolidation",
      "  sync [--target md|taskos|docs|github|orm] [--check]",
      "                                 run Split-Authority projection adapters",
      "  reconcile [plan-id] [--target local,taskos] [--json]",
      "                                 read-only authority/projection audit",
      "  intake --github-issue <path>   convert GitHub issue JSON into intake draft",
      "  export-swarm [plan-id] [--wave W1] [--max-parallel 4]",
      "                                 disjoint /swarm worker briefs",
      "  swarm <title|add|post|read|wait|status|model|thread|monitor|kill|runtimes>",
      "                                 universal vendor-agnostic multi-agent swarm OS",
      "  doctor                          local health check (brain/proof/DAG/leases)",
      "  verify-workspace [plan-id] [--strict] [--json]",
      "                                  cross-repo composite verifier (drift + plans + leases + protected + brain)",
      "  serve [--port 4550] [--daemon] [--if-not-running] [--open]",
      "                                  start OS-auto-discovering Observatory UI + Magpie AI",
      "  setup [--port 4550] [--dry-run] [--uninstall] [--no-service]",
      "                                  all-in-one owner onboarding (scan + AI + skills + MCP + autostart)",
      "  service [install|uninstall|status|start|stop|print-systemd]",
      "                                  manage Windows autostart / Linux systemd user service",
      "  registry [list|scan]            list or rescan OS repo/git/.plan workspaces",
      "  ask <question> [--mode <m>]     query local Magpie AI (127.0.0.1:3425/v1) on live plan",
      "  heartbeat <task> --agent <id>   record agent live status telemetry",
      "  lease [list|reap] [--force urn] inspect or reap expired/stalled task leases",
      "  watch [plan-id] [--once]        stream terminal DAG/frontier/agent watch",
      "  preflight [files...] [--strict] run KG blast radius + episodic pitfall gate",
      "  autopilot [plan-id] [--dry-run] dispatch disjoint ready frontier to swarm",
      "  mcp [--allow-write]             start stdio JSON-RPC MCP server",
      "",
      "Global flags: --json, --plan <id>, --repo <path>, --check, --apply",
      "",
    ].join("\n")
  );
}

export function formatLintText(results: unknown[]): string {
  const lines: string[] = [];
  for (const r of results as Array<Record<string, unknown>>) {
    lines.push(
      `${r.ok ? "PASS" : "FAIL"} ${r.plan_id} ` +
        `(errors=${r.validation_errors}, conflicts=${r.ownership_conflicts}, cycles=${r.cycles})`
    );
  }
  return lines.join("\n");
}