/**
 * Computes Persona-5 Riot Stage node coordinates, lightning beams, and Live Manga Feed entries
 * directly from the live `ObservatorySnapshot`.
 */

import type {
  AgentEcosystemEntry,
  AgentSessionTelemetry,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  SwarmMemberRow,
} from "../../types.js";
import type {
  FeedAccent,
  MangaFeedItem,
  PortraitKey,
  RiotBeam,
  RiotClashEntry,
  RiotLayoutMode,
  RiotNode,
  RiotSceneGraph,
} from "./riot-types.js";

const AGENT_COLORS = ["#00f0ff", "#ff7b00", "#ffe600", "#ff2a85", "#7cff4d", "#a855f7", "#38bdf8", "#f43f5e"];
const PORTRAITS: readonly PortraitKey[] = ["bu-guru", "kid-red", "kid-cyan", "kid-yellow"];
const BEAM_TAGS = ["DALAM GARIS!", "BINTANG 100!!", "CRAYON BOOST!", "PAMERAN!!", "STEMPEL SAH!"];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function positionFor(
  kind: RiotNode["kind"],
  index: number,
  total: number,
  layout: RiotLayoutMode,
  w: number,
  h: number,
): { x: number; y: number } {

  const safeTotal = Math.max(1, total);
  const ratio = (index + 0.5) / safeTotal;

  if (layout === "lanes") {
    if (kind === "boss") return { x: w * 0.85, y: h * 0.45 };
    const colX = kind === "agent" ? w * 0.14 : kind === "squad" ? w * 0.39 : w * 0.64;
    const padY = h * 0.16;
    return { x: colX, y: padY + ratio * (h - padY * 2) };
  }

  if (layout === "orbit") {
    const cx = w * 0.56;
    const cy = h * 0.48;
    if (kind === "boss") return { x: cx, y: cy };
    const radiusX = kind === "wave" ? w * 0.19 : kind === "squad" ? w * 0.29 : w * 0.39;
    const radiusY = kind === "wave" ? h * 0.24 : kind === "squad" ? h * 0.34 : h * 0.40;
    const offset = kind === "wave" ? 0.2 : kind === "squad" ? 1.1 : 2.3;
    const angle = offset + (index / safeTotal) * Math.PI * 2;
    return {
      x: clamp(cx + Math.cos(angle) * radiusX, 64, w - 64),
      y: clamp(cy + Math.sin(angle) * radiusY, 64, h - 64),
    };
  }

  if (layout === "beams") {
    const cx = w * 0.56;
    const cy = h * 0.46;
    if (kind === "boss") return { x: cx, y: cy };
    if (kind === "wave") {
      const angle = -Math.PI / 2 + (index / safeTotal) * Math.PI * 2;
      return { x: cx + Math.cos(angle) * (w * 0.18), y: cy + Math.sin(angle) * (h * 0.22) };
    }
    const spread = kind === "agent" ? 0.38 : 0.28;
    const side = kind === "agent" ? -1 : 1;
    const angle = (side > 0 ? 0.3 : Math.PI - 0.3) + (ratio - 0.5) * 2.2;
    return {
      x: clamp(cx + Math.cos(angle) * (w * spread), 70, w - 70),
      y: clamp(cy + Math.sin(angle) * (h * spread), 70, h - 70),
    };
  }

  if (layout === "stage") {
    if (kind === "boss") return { x: w * 0.52, y: h * 0.24 };
    if (kind === "wave") {
      return { x: w * (0.24 + ratio * 0.56), y: h * 0.46 + (index % 2 === 0 ? -18 : 18) };
    }
    if (kind === "squad") {
      return { x: w * (0.18 + ratio * 0.68), y: h * 0.74 + Math.sin(index * 1.4) * 16 };
    }
    const leftSide = index % 2 === 0;
    const slot = Math.floor(index / 2) / Math.max(1, Math.ceil(safeTotal / 2));
    return {
      x: leftSide ? w * 0.11 : w * 0.89,
      y: h * (0.22 + slot * 0.55),
    };
  }

  // Default "war" layout (mirrors the iconic Persona 5 Riot Observatory stage)
  if (kind === "boss") return { x: w * 0.79, y: h * 0.36 };
  if (kind === "agent") {
    return {
      x: w * (index % 2 === 0 ? 0.095 : 0.185),
      y: h * (0.13 + ratio * 0.72),
    };
  }
  if (kind === "squad") {
    const col = index % 5;
    const row = Math.floor(index / 5);
    return {
      x: w * (0.27 + col * 0.092),
      y: h * (0.58 + row * 0.16) + (col % 2 === 0 ? -14 : 14),
    };
  }
  // Wave / project folders clustered in mid-right lane before Boss
  return {
    x: w * (0.56 + (index % 2) * 0.065),
    y: h * (0.2 + ratio * 0.58),
  };
}

function buildAgentEntries(snapshot: ObservatorySnapshot | null): Array<{
  id: string;
  label: string;
  subtitle: string;
  badge: string;
  active: boolean;
  meta: string[];
}> {
  const sessions: readonly AgentSessionTelemetry[] = snapshot?.agentSessions ?? [];
  const eco: readonly AgentEcosystemEntry[] = snapshot?.agentEcosystem ?? [];
  const seen = new Set<string>();
  const items: Array<{
    id: string;
    label: string;
    subtitle: string;
    badge: string;
    active: boolean;
    meta: string[];
  }> = [];

  for (const s of sessions) {
    if (items.length >= 8) break;
    const key = s.agentId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      id: `agent:${s.id}`,
      label: s.agentName,
      subtitle: s.model ?? s.projectName ?? s.category.toUpperCase(),
      badge: s.status.toUpperCase(),
      active: s.status === "working" || s.status === "active",
      meta: [
        `Category: ${s.category.toUpperCase()} · Source: ${s.source}`,
        `Model: ${s.model ?? "auto / default"}`,
        `Project: ${s.projectName ?? "global"}${s.pid ? ` · PID ${s.pid}` : ""}`,
      ],
    });
  }

  for (const entry of eco) {
    if (items.length >= 8) break;
    if (!entry.installed && !entry.running) continue;
    const key = entry.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      id: `agent:${entry.id}`,
      label: entry.name,
      subtitle: entry.activeModel ?? (entry.running ? `${entry.processCount} proc` : "INSTALLED"),
      badge: entry.running ? "LIVE" : "READY",
      active: entry.running,
      meta: [
        `Category: ${entry.category.toUpperCase()} · Procs: ${entry.processCount}`,
        `Skills Synced: ${entry.skillSynced ? "Yes" : "No"} · MCP: ${entry.mcpConfigured ? "Yes" : "No"}`,
      ],
    });
  }

  return items;
}

function buildSquadEntries(snapshot: ObservatorySnapshot | null): Array<{
  id: string;
  label: string;
  subtitle: string;
  badge: string;
  active: boolean;
  meta: string[];
}> {
  const swarmMembers: readonly SwarmMemberRow[] = (snapshot?.swarm.members ?? []).filter(
    (m) => m.state !== "killed",
  );
  const sessions: readonly AgentSessionTelemetry[] = snapshot?.agentSessions ?? [];
  const list: Array<{
    id: string;
    label: string;
    subtitle: string;
    badge: string;
    active: boolean;
    meta: string[];
  }> = [];

  for (const member of swarmMembers.slice(0, 10)) {
    list.push({
      id: `squad:${member.name}`,
      label: member.name,
      subtitle: member.task_code || member.runtime,
      badge: member.state.toUpperCase(),
      active: member.state === "working",
      meta: [
        `Runtime: ${member.runtime} · Role: ${member.role}`,
        `Model: ${member.model || member.model_tier}`,
        `Task: ${member.task_code || "Standby"}`,
      ],
    });
  }

  for (const sess of sessions) {
    if (list.length >= 8) break;
    if (list.some((item) => item.label === sess.agentName)) continue;
    list.push({
      id: `squad:sess-${sess.id}`,
      label: sess.agentName,
      subtitle: sess.projectName ?? sess.model ?? sess.category,
      badge: sess.status.toUpperCase(),
      active: sess.status === "working" || sess.status === "active",
      meta: [
        `Session: ${sess.sessionId}`,
        `Model: ${sess.model ?? "auto / default"}`,
        `Project: ${sess.projectName ?? "global"}`,
      ],
    });
  }

  return list;
}

function buildWaveEntries(
  snapshot: ObservatorySnapshot | null,
  activePlan: ObservatoryPlanSnapshot | undefined,
): Array<{
  id: string;
  label: string;
  subtitle: string;
  badge: string;
  progressPct: number;
  doneCount: number;
  totalCount: number;
  taskCode?: string;
  meta: string[];
}> {
  if (activePlan && activePlan.waves.length > 0) {
    return activePlan.waves.slice(0, 6).map((wave) => {
      const pct = wave.total > 0 ? Math.round((wave.done / wave.total) * 100) : 0;
      const firstTask =
        activePlan.tasks.find((t) => t.waveId === wave.id && t.status !== "done") ??
        activePlan.tasks.find((t) => t.waveId === wave.id);
      return {
        id: `wave:${wave.id}`,
        label: `${wave.id} — ${wave.title}`,
        subtitle: `${wave.done}/${wave.total} SEALED`,
        badge: `${pct}%`,
        progressPct: pct,
        doneCount: wave.done,
        totalCount: wave.total,
        taskCode: firstTask?.code,
        meta: [
          `Wave ${wave.id}: ${wave.title}`,
          `Progress: ${wave.done}/${wave.total} tasks (${pct}%)`,
          firstTask ? `Focus task: ${firstTask.code} (${firstTask.status})` : "No tasks loaded",
        ],
      };
    });
  }

  return (snapshot?.repos ?? []).slice(0, 5).map((repo) => ({
    id: `wave:repo-${repo.name}`,
    label: repo.name,
    subtitle: `${repo.branch} · ${repo.dirtyCount} dirty`,
    badge: repo.branch,
    progressPct: repo.dirtyCount === 0 ? 100 : 50,
    doneCount: repo.dirtyCount === 0 ? 1 : 0,
    totalCount: 1,
    meta: [`Repo: ${repo.name}`, `Branch: ${repo.branch}`, `Dirty files: ${repo.dirtyCount}`],
  }));
}

export function computeRiotSceneGraph(
  snapshot: ObservatorySnapshot | null,
  activePlan: ObservatoryPlanSnapshot | undefined,
  layout: RiotLayoutMode,
  width: number,
  height: number,
): RiotSceneGraph {
  const safeW = Math.max(480, width);
  const safeH = Math.max(320, height);

  const agents = buildAgentEntries(snapshot);
  const squad = buildSquadEntries(snapshot);
  const waves = buildWaveEntries(snapshot, activePlan);

  const nodes: RiotNode[] = [];

  agents.forEach((agent, idx) => {
    const pos = positionFor("agent", idx, agents.length, layout, safeW, safeH);
    const color = AGENT_COLORS[idx % AGENT_COLORS.length]!;
    nodes.push({
      id: agent.id,
      kind: "agent",
      label: agent.label,
      subtitle: agent.subtitle,
      badge: agent.badge,
      x: pos.x,
      y: pos.y,
      radius: 26,
      color,
      glowColor: color,
      active: agent.active,
      filterKey: agent.label,
      metaLines: agent.meta,
    });
  });

  squad.forEach((member, idx) => {
    const pos = positionFor("squad", idx, squad.length, layout, safeW, safeH);
    const color = member.active ? "#00f0ff" : "#a855f7";
    nodes.push({
      id: member.id,
      kind: "squad",
      label: member.label,
      subtitle: member.subtitle,
      badge: member.badge,
      x: pos.x,
      y: pos.y,
      radius: 20,
      color,
      glowColor: member.active ? "#ffe600" : "#ff2a85",
      active: member.active,
      portraitKey: PORTRAITS[idx % PORTRAITS.length]!,
      filterKey: member.label,
      metaLines: member.meta,
    });
  });

  waves.forEach((wave, idx) => {
    const pos = positionFor("wave", idx, waves.length, layout, safeW, safeH);
    nodes.push({
      id: wave.id,
      kind: "wave",
      label: wave.label,
      subtitle: wave.subtitle,
      badge: wave.badge,
      x: pos.x,
      y: pos.y,
      radius: 28,
      color: "#ffbe0b",
      glowColor: "#ffe600",
      active: wave.progressPct < 100,
      progressPct: wave.progressPct,
      doneCount: wave.doneCount,
      totalCount: wave.totalCount,
      taskCode: wave.taskCode,
      metaLines: wave.meta,
    });
  });

  const bossTotal = activePlan?.total ?? 0;
  const bossDone = activePlan?.done ?? 0;
  const bossPct = activePlan?.pct ?? 0;
  const bossRemaining = Math.max(0, 100 - bossPct);
  const bossPos = positionFor("boss", 0, 1, layout, safeW, safeH);
  const nextTask = snapshot?.nextAction?.taskCode;

  const bossNode: RiotNode = {
    id: "boss:core",
    kind: "boss",
    label: `BOSS: ${activePlan?.title ?? "MoonWitness WorkGraph"}`,
    subtitle: `${bossDone}/${bossTotal} tasks · ${bossRemaining}% HP left`,
    badge: bossPct === 100 && bossTotal > 0 ? "CLEARED!" : `${bossRemaining}% HP`,
    x: bossPos.x,
    y: bossPos.y,
    radius: 52,
    color: "#ff2a85",
    glowColor: "#ffe600",
    active: bossPct < 100 || bossTotal === 0,
    progressPct: bossRemaining,
    doneCount: bossDone,
    totalCount: bossTotal,
    taskCode: nextTask,
    metaLines: [
      `Plan: ${activePlan?.planId ?? "all-plans"} (${bossDone}/${bossTotal} sealed)`,
      `Next Action: ${snapshot?.nextAction?.label ?? "Idle"}${nextTask ? ` (${nextTask})` : ""}`,
      `Ready frontier: ${activePlan?.frontier.length ?? 0} task(s)`,
    ],
  };
  nodes.push(bossNode);

  // Wire lightning beams: Agents -> Squad -> Waves -> Boss
  const beams: RiotBeam[] = [];
  const agentNodes = nodes.filter((n) => n.kind === "agent");
  const squadNodes = nodes.filter((n) => n.kind === "squad");
  const waveNodes = nodes.filter((n) => n.kind === "wave");

  agentNodes.forEach((agent, idx) => {
    const target = squadNodes[idx % Math.max(1, squadNodes.length)] ?? waveNodes[0] ?? bossNode;
    beams.push({
      id: `beam:a-${idx}`,
      fromId: agent.id,
      toId: target.id,
      color: idx % 2 === 0 ? "#ffe600" : "#ff2a85",
      tag: BEAM_TAGS[idx % BEAM_TAGS.length]!,
      seed: idx * 17 + 3,
      intensity: agent.active ? 1 : 0.45,
    });
  });

  squadNodes.forEach((sq, idx) => {
    const target = waveNodes[idx % Math.max(1, waveNodes.length)] ?? bossNode;
    beams.push({
      id: `beam:s-${idx}`,
      fromId: sq.id,
      toId: target.id,
      color: idx % 2 === 0 ? "#00f0ff" : "#ffe600",
      tag: BEAM_TAGS[(idx + 2) % BEAM_TAGS.length]!,
      seed: idx * 23 + 7,
      intensity: sq.active ? 0.95 : 0.5,
    });
  });

  waveNodes.forEach((wv, idx) => {
    beams.push({
      id: `beam:w-${idx}`,
      fromId: wv.id,
      toId: bossNode.id,
      color: idx % 2 === 0 ? "#ff2a85" : "#7cff4d",
      tag: "DAG STRIKE!",
      seed: idx * 31 + 11,
      intensity: wv.active ? 1 : 0.65,
    });
  });

  const liveSwarm = (snapshot?.swarm.members ?? []).filter((m) => m.state === "working").length;
  const totalSwarm = (snapshot?.swarm.members ?? []).filter((m) => m.state !== "killed").length;
  const liveSessions = (snapshot?.agentSessions ?? []).filter(
    (s) => s.status === "working" || s.status === "active",
  ).length;

  return {
    width: safeW,
    height: safeH,
    nodes,
    beams,
    bossHpRemainingPct: bossRemaining,
    bossDone,
    bossTotal,
    squadLive: Math.max(liveSwarm, liveSessions),
    squadTotal: Math.max(totalSwarm, (snapshot?.agentSessions ?? []).length),
  };
}

export function buildMangaFeedItems(
  snapshot: ObservatorySnapshot | null,
  clashLogs: readonly RiotClashEntry[],
  filterText: string,
  filterKind: "all" | "agent" | "swarm" | "timeline",
): readonly MangaFeedItem[] {
  const items: MangaFeedItem[] = [];

  for (const clash of clashLogs) {
    items.push({
      id: clash.id,
      agent: `ALL-OUT x${clash.combo}`,
      category: "clash",
      accent: "magenta",
      headline: clash.headline,
      detail: clash.detail,
      at: clash.at,
      taskCode: clash.taskCode,
    });
  }

  for (const msg of snapshot?.swarm.messages ?? []) {
    const accent: FeedAccent = msg.kind === "done" ? "lime" : msg.kind === "stall" ? "magenta" : "yellow";
    items.push({
      id: `swarm-${msg.seq}`,
      agent: msg.agent,
      category: "swarm",
      accent,
      headline: msg.text,
      detail: `Swarm #${msg.seq} · ${msg.kind.toUpperCase()}`,
      at: msg.created_at,
      taskCode: msg.task_code || undefined,
    });
  }

  for (const sess of snapshot?.agentSessions ?? []) {
    const accent: FeedAccent =
      sess.status === "working" ? "lime" : sess.status === "active" ? "cyan" : "yellow";
    items.push({
      id: `sess-${sess.id}`,
      agent: sess.agentName,
      category: "agent",
      accent,
      headline: `${sess.model ?? "auto / default"} · ${sess.projectName ?? "global"}`,
      detail: `${sess.category.toUpperCase()} (${sess.source})${sess.pid ? ` · PID ${sess.pid}` : ""}`,
      at: sess.lastSeenAt,
      taskCode: sess.taskCode,
    });
  }

  for (const ev of snapshot?.timeline ?? []) {
    const accent: FeedAccent =
      ev.kind === "proof" ? "lime" : ev.kind === "lease" ? "magenta" : "cyan";
    items.push({
      id: `ev-${ev.id}`,
      agent: ev.kind.toUpperCase(),
      category: "timeline",
      accent,
      headline: ev.label,
      detail: ev.detail,
      at: ev.at,
      taskCode: ev.taskCode,
    });
  }

  const query = filterText.trim().toLowerCase();
  return items
    .filter((item) => {
      if (filterKind !== "all" && item.category !== "clash" && item.category !== filterKind) {
        return false;
      }
      if (!query) return true;
      return `${item.agent} ${item.headline} ${item.detail} ${item.taskCode ?? ""}`
        .toLowerCase()
        .includes(query);
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 40);
}

export function hitTestRiotNode(
  graph: RiotSceneGraph,
  worldX: number,
  worldY: number,
): RiotNode | null {
  const priority: Record<RiotNode["kind"], number> = { boss: 3, squad: 2, wave: 1, agent: 0 };
  const sorted = [...graph.nodes].sort((a, b) => priority[b.kind] - priority[a.kind]);
  for (const node of sorted) {
    if (node.kind === "wave") {
      if (Math.abs(worldX - node.x) <= 52 && Math.abs(worldY - node.y) <= 26) {
        return node;
      }
    } else if (Math.hypot(worldX - node.x, worldY - node.y) <= node.radius + 8) {
      return node;
    }
  }
  return null;
}
