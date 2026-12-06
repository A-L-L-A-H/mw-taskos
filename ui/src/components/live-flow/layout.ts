import type {
  ActiveLeaseRow,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  ObservatoryTaskRow,
  SwarmMemberRow,
} from "../../types.js";
import type {
  AgentLiveness,
  CameraState,
  FlowAgentNode,
  FlowDependencyEdge,
  FlowEscalationArc,
  FlowHierarchyEdge,
  FlowLeaseTether,
  FlowTaskNode,
  FlowWaveBand,
  FlowWaveClusterNode,
  LiveFlowLayoutOptions,
  LiveFlowScene,
  WorldPoint,
  WorldRect,
} from "./types.js";

export const WAVE_CLUSTER_THRESHOLD = 20;
export const LABEL_ZOOM_THRESHOLD = 0.55;

export const TASK_NODE_WIDTH = 176;
export const TASK_NODE_HEIGHT = 56;
export const CLUSTER_PILL_WIDTH = 264;
export const CLUSTER_PILL_HEIGHT = 82;
export const AGENT_RADIUS = 24;

const WORLD_PADDING = 72;
const FLEET_LANE_TOP = 64;
const FLEET_LEVEL_GAP_Y = 96;
const FLEET_SIBLING_GAP_X = 168;
const DAG_GAP_BELOW_FLEET = 84;
const WAVE_COLUMN_GAP_X = 68;
const TASK_ROW_GAP_Y = 18;
const WAVE_HEADER_HEIGHT = 38;
const WAVE_INNER_PAD = 16;
const TASKS_PER_SUBCOLUMN = 10;
const SUBCOLUMN_GAP_X = 24;

function isDoneStatus(status: string): boolean {
  const s = status.trim().toLowerCase();
  return s === "done" || s === "sealed" || s === "completed" || s === "skipped" || s === "cancelled";
}

function isActiveStatus(status: string): boolean {
  const s = status.trim().toLowerCase();
  return s === "in_progress" || s === "active" || s === "claimed" || s === "review" || s === "verifying";
}

function isBlockedStatus(status: string): boolean {
  const s = status.trim().toLowerCase();
  return s === "blocked" || s === "failed" || s === "errored";
}

function parseMetaJson(metaJson: string | undefined): Record<string, unknown> {
  if (!metaJson) return {};
  try {
    const parsed: unknown = JSON.parse(metaJson);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function classifyMemberLiveness(
  member: SwarmMemberRow,
  stalledSet: ReadonlySet<string>,
  nowMs: number
): AgentLiveness {
  const meta = parseMetaJson(member.meta_json);
  const crashReason = typeof meta.crash_reason === "string" ? meta.crash_reason : "";
  const rawLiveness = typeof meta.liveness === "string" ? meta.liveness.toLowerCase() : "";

  if (rawLiveness === "zombie") return "zombie";
  if (rawLiveness === "crashed" || crashReason.length > 0) return "crashed";
  if (rawLiveness === "dead" || member.state === "killed" || member.state === "errored") {
    return member.state === "errored" ? "crashed" : "dead";
  }
  if (member.state === "stopped") return "dead";
  if (stalledSet.has(member.name) || rawLiveness === "stalled") return "stalled";

  if (member.state === "working") {
    const lastMs = member.last_active_at ? Date.parse(member.last_active_at) : NaN;
    if (Number.isFinite(lastMs) && nowMs - lastMs > 30 * 60_000) {
      return "zombie";
    }
    return "working";
  }

  return member.state === "waiting" ? "idle" : "alive";
}

interface RawAgentSeed {
  readonly id: string;
  readonly name: string;
  readonly role: FlowAgentNode["role"];
  readonly parentId: string | null;
  readonly runtime: string;
  readonly model: string;
  readonly modelTier: string;
  readonly liveness: AgentLiveness;
  readonly taskCode?: string;
  readonly taskUrn?: string;
  readonly pid?: number | null;
  readonly crashReason?: string;
  readonly lastActiveAt?: string;
}

function collectAgentSeeds(
  snapshot: ObservatorySnapshot | null,
  activePlan: ObservatoryPlanSnapshot | undefined,
  nowMs: number
): RawAgentSeed[] {
  const seeds: RawAgentSeed[] = [];
  const seenNames = new Set<string>();
  const stalledSet = new Set(snapshot?.swarm?.stalledMembers ?? []);
  const members = snapshot?.swarm?.members ?? [];

  const hasCoordinator = members.some((m) => m.role === "coordinator" || m.name === "coordinator");
  if (!hasCoordinator && (members.length > 0 || (snapshot?.leases?.length ?? 0) > 0 || (activePlan?.tasks.length ?? 0) > 0)) {
    seeds.push({
      id: "agent:coordinator",
      name: "coordinator",
      role: "coordinator",
      parentId: null,
      runtime: snapshot?.swarm?.session?.coordinator_runtime || "universal",
      model: "orchestrator",
      modelTier: "deep",
      liveness: members.some((m) => m.state === "working") ? "working" : "alive",
      lastActiveAt: snapshot?.generatedAt,
    });
    seenNames.add("coordinator");
  }

  for (const member of members) {
    seenNames.add(member.name);
    const meta = parseMetaJson(member.meta_json);
    const parentName =
      typeof meta.parent_member === "string" && meta.parent_member.trim()
        ? meta.parent_member.trim()
        : member.role === "coordinator"
          ? null
          : "coordinator";
    const isMagpie =
      member.runtime.toLowerCase().includes("magpie") ||
      member.name.toLowerCase().includes("magpie");
    const role: FlowAgentNode["role"] =
      member.role === "coordinator"
        ? "coordinator"
        : isMagpie
          ? "magpie-wave"
          : member.role;
    const crashReason = typeof meta.crash_reason === "string" ? meta.crash_reason : undefined;
    seeds.push({
      id: `agent:${member.name}`,
      name: member.name,
      role,
      parentId: parentName ? `agent:${parentName}` : null,
      runtime: member.runtime || "auto",
      model: member.model || member.model_tier || "standard",
      modelTier: member.model_tier || "standard",
      liveness: classifyMemberLiveness(member, stalledSet, nowMs),
      taskCode: member.task_code || undefined,
      taskUrn: member.task_urn || undefined,
      pid: member.pid,
      crashReason,
      lastActiveAt: member.last_active_at,
    });
  }

  // Synthesize fleet nodes for active leases whose session isn't already represented as a swarm member.
  const leases: readonly ActiveLeaseRow[] = snapshot?.leases ?? [];
  for (const lease of leases) {
    const label = `${lease.agentRuntime}:${lease.sessionId.slice(0, 8)}`;
    if (seenNames.has(label) || seenNames.has(lease.sessionId)) continue;
    const alreadyMapped = seeds.some(
      (s) => s.taskUrn === lease.taskUrn && Boolean(lease.taskUrn)
    );
    if (alreadyMapped) continue;

    seenNames.add(label);
    const expiresMs = Date.parse(lease.expiresAt);
    const isExpired = Number.isFinite(expiresMs) && expiresMs < nowMs;
    const taskCodeFromUrn = lease.taskUrn.includes("/")
      ? lease.taskUrn.split("/").pop()
      : undefined;

    seeds.push({
      id: `agent:${label}`,
      name: label,
      role: lease.agentRuntime.toLowerCase().includes("magpie") ? "magpie-wave" : "worker",
      parentId: "agent:coordinator",
      runtime: lease.agentRuntime,
      model: lease.modelTier,
      modelTier: lease.modelTier,
      liveness: isExpired ? "stalled" : "working",
      taskCode: taskCodeFromUrn,
      taskUrn: lease.taskUrn,
      lastActiveAt: lease.renewedAt,
    });
  }

  return seeds;
}

function layoutFleetTree(
  seeds: readonly RawAgentSeed[],
  centerAnchorX: number
): { agents: FlowAgentNode[]; hierarchyEdges: FlowHierarchyEdge[]; fleetBottomY: number; minX: number; maxX: number } {
  if (seeds.length === 0) {
    return {
      agents: [],
      hierarchyEdges: [],
      fleetBottomY: FLEET_LANE_TOP,
      minX: WORLD_PADDING,
      maxX: WORLD_PADDING + 400,
    };
  }

  const byId = new Map(seeds.map((s) => [s.id, s]));
  const depthMemo = new Map<string, number>();

  const getDepth = (id: string, visited = new Set<string>()): number => {
    const cached = depthMemo.get(id);
    if (cached !== undefined) return cached;
    if (visited.has(id)) return 1;
    visited.add(id);
    const seed = byId.get(id);
    if (!seed || !seed.parentId || !byId.has(seed.parentId)) {
      depthMemo.set(id, 0);
      return 0;
    }
    const depth = getDepth(seed.parentId, visited) + 1;
    depthMemo.set(id, depth);
    return depth;
  };

  const levels = new Map<number, RawAgentSeed[]>();
  for (const seed of seeds) {
    const d = getDepth(seed.id);
    const bucket = levels.get(d);
    if (bucket) bucket.push(seed);
    else levels.set(d, [seed]);
  }

  const agents: FlowAgentNode[] = [];
  const placedById = new Map<string, FlowAgentNode>();
  let maxDepth = 0;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;

  const sortedDepths = [...levels.keys()].sort((a, b) => a - b);
  for (const depth of sortedDepths) {
    maxDepth = Math.max(maxDepth, depth);
    const row = levels.get(depth) ?? [];
    const totalRowWidth = Math.max(0, (row.length - 1) * FLEET_SIBLING_GAP_X);
    const startX = Math.max(WORLD_PADDING + AGENT_RADIUS * 2, centerAnchorX - totalRowWidth / 2);
    const y = FLEET_LANE_TOP + depth * FLEET_LEVEL_GAP_Y;

    row.forEach((seed, idx) => {
      const x = startX + idx * FLEET_SIBLING_GAP_X;
      const radius = seed.role === "coordinator" ? AGENT_RADIUS + 4 : AGENT_RADIUS;
      const node: FlowAgentNode = {
        ...seed,
        depth,
        x,
        y,
        radius,
      };
      agents.push(node);
      placedById.set(node.id, node);
      minX = Math.min(minX, x - radius - 40);
      maxX = Math.max(maxX, x + radius + 40);
    });
  }

  const hierarchyEdges: FlowHierarchyEdge[] = [];
  for (const agent of agents) {
    if (!agent.parentId) continue;
    const parent = placedById.get(agent.parentId);
    if (!parent) continue;
    hierarchyEdges.push({
      id: `hier:${parent.id}->${agent.id}`,
      parentId: parent.id,
      childId: agent.id,
      fromX: parent.x,
      fromY: parent.y + parent.radius,
      toX: agent.x,
      toY: agent.y - agent.radius,
    });
  }

  const fleetBottomY = FLEET_LANE_TOP + maxDepth * FLEET_LEVEL_GAP_Y + AGENT_RADIUS + 36;
  return { agents, hierarchyEdges, fleetBottomY, minX, maxX };
}

/**
 * Compute full deterministic world-space scene for Live Flow Studio.
 * - Waves with > `clusterThreshold` (default 20) tasks automatically collapse into
 *   expandable Wave Cluster pills unless explicitly listed in `expandedWaves`.
 * - Fleet & subagent hierarchy sits in the top band with curved lease tethers
 *   reaching into task nodes (or their collapsed wave cluster pill).
 */
export function buildLiveFlowScene(
  snapshot: ObservatorySnapshot | null,
  activePlan: ObservatoryPlanSnapshot | undefined,
  options: LiveFlowLayoutOptions = {}
): LiveFlowScene {
  const threshold = options.clusterThreshold ?? WAVE_CLUSTER_THRESHOLD;
  const expandedWaves = options.expandedWaves ?? new Set<string>();
  const nowMs = options.nowMs ?? Date.now();
  const planId = activePlan?.planId ?? "no-plan";
  const tasks = activePlan?.tasks ?? [];

  const taskLookup = new Map<string, ObservatoryTaskRow>();
  for (const task of tasks) {
    taskLookup.set(task.code, task);
  }

  // Group tasks into ordered waves.
  const waveOrder: string[] = [];
  const waveTitles = new Map<string, string>();
  const tasksByWave = new Map<string, ObservatoryTaskRow[]>();

  for (const w of activePlan?.waves ?? []) {
    if (!tasksByWave.has(w.id)) {
      waveOrder.push(w.id);
      tasksByWave.set(w.id, []);
    }
    waveTitles.set(w.id, w.title || w.id);
  }
  for (const task of tasks) {
    const wid = task.waveId || "W0";
    if (!tasksByWave.has(wid)) {
      waveOrder.push(wid);
      tasksByWave.set(wid, []);
      waveTitles.set(wid, wid);
    }
    tasksByWave.get(wid)!.push(task);
  }

  // Pre-compute wave column dimensions so we know horizontal span before placing fleet center.
  interface WaveColumnSpec {
    readonly waveId: string;
    readonly title: string;
    readonly tasks: readonly ObservatoryTaskRow[];
    readonly collapsed: boolean;
    readonly width: number;
    readonly height: number;
    readonly subcolumns: number;
  }

  const columnSpecs: WaveColumnSpec[] = [];
  let totalDagWidth = WORLD_PADDING * 2;
  for (const waveId of waveOrder) {
    const waveTasks = tasksByWave.get(waveId) ?? [];
    const collapsed = waveTasks.length > threshold && !expandedWaves.has(waveId);
    if (collapsed) {
      const width = CLUSTER_PILL_WIDTH + WAVE_INNER_PAD * 2;
      const height = WAVE_HEADER_HEIGHT + CLUSTER_PILL_HEIGHT + WAVE_INNER_PAD * 2;
      columnSpecs.push({
        waveId,
        title: waveTitles.get(waveId) ?? waveId,
        tasks: waveTasks,
        collapsed: true,
        width,
        height,
        subcolumns: 1,
      });
      totalDagWidth += width + WAVE_COLUMN_GAP_X;
    } else {
      const subcolumns = Math.max(1, Math.ceil(waveTasks.length / TASKS_PER_SUBCOLUMN));
      const rowsInSubcolumn = Math.max(1, Math.min(TASKS_PER_SUBCOLUMN, waveTasks.length));
      const width =
        WAVE_INNER_PAD * 2 +
        subcolumns * TASK_NODE_WIDTH +
        Math.max(0, subcolumns - 1) * SUBCOLUMN_GAP_X;
      const height =
        WAVE_HEADER_HEIGHT +
        WAVE_INNER_PAD * 2 +
        rowsInSubcolumn * TASK_NODE_HEIGHT +
        Math.max(0, rowsInSubcolumn - 1) * TASK_ROW_GAP_Y;
      columnSpecs.push({
        waveId,
        title: waveTitles.get(waveId) ?? waveId,
        tasks: waveTasks,
        collapsed: false,
        width,
        height,
        subcolumns,
      });
      totalDagWidth += width + WAVE_COLUMN_GAP_X;
    }
  }

  const agentSeeds = collectAgentSeeds(snapshot, activePlan, nowMs);
  const fleetAnchorX = Math.max(420, totalDagWidth / 2);
  const { agents, hierarchyEdges, fleetBottomY, minX: fleetMinX, maxX: fleetMaxX } =
    layoutFleetTree(agentSeeds, fleetAnchorX);

  const dagTopY = fleetBottomY + DAG_GAP_BELOW_FLEET;

  // Map active agent leases by task code / urn.
  const agentByTaskCode = new Map<string, FlowAgentNode>();
  const agentByTaskUrn = new Map<string, FlowAgentNode>();
  for (const agent of agents) {
    if (agent.taskCode) agentByTaskCode.set(agent.taskCode, agent);
    if (agent.taskUrn) agentByTaskUrn.set(agent.taskUrn, agent);
  }

  const waveBands: FlowWaveBand[] = [];
  const clusters: FlowWaveClusterNode[] = [];
  const taskNodes: FlowTaskNode[] = [];
  const nodeByCode = new Map<string, FlowTaskNode>();
  const clusterByWave = new Map<string, FlowWaveClusterNode>();
  const anchorByTaskCode = new Map<string, { id: string; x: number; y: number; width: number; height: number }>();

  let cursorX = WORLD_PADDING;
  let maxWorldY = dagTopY + 260;

  for (const spec of columnSpecs) {
    const doneCount = spec.tasks.filter((t) => isDoneStatus(t.status)).length;
    const activeCount = spec.tasks.filter((t) => isActiveStatus(t.status)).length;
    const blockedCount = spec.tasks.filter((t) => isBlockedStatus(t.status)).length;
    const readyCount = spec.tasks.filter((t) => t.ready && !isDoneStatus(t.status) && !isActiveStatus(t.status)).length;

    const bandRect: WorldRect = {
      x: cursorX,
      y: dagTopY,
      width: spec.width,
      height: spec.height,
    };
    waveBands.push({
      waveId: spec.waveId,
      title: spec.title,
      total: spec.tasks.length,
      done: doneCount,
      collapsed: spec.collapsed,
      rect: bandRect,
    });
    maxWorldY = Math.max(maxWorldY, bandRect.y + bandRect.height + WORLD_PADDING);

    if (spec.collapsed) {
      const pillX = cursorX + WAVE_INNER_PAD;
      const pillY = dagTopY + WAVE_HEADER_HEIGHT + WAVE_INNER_PAD;
      const cluster: FlowWaveClusterNode = {
        kind: "wave-cluster",
        id: `cluster:${spec.waveId}`,
        waveId: spec.waveId,
        title: spec.title,
        total: spec.tasks.length,
        done: doneCount,
        active: activeCount,
        blocked: blockedCount,
        ready: readyCount,
        progress: spec.tasks.length > 0 ? doneCount / spec.tasks.length : 0,
        collapsed: true,
        taskCodes: spec.tasks.map((t) => t.code),
        x: pillX,
        y: pillY,
        width: CLUSTER_PILL_WIDTH,
        height: CLUSTER_PILL_HEIGHT,
      };
      clusters.push(cluster);
      clusterByWave.set(spec.waveId, cluster);
      for (const task of spec.tasks) {
        anchorByTaskCode.set(task.code, {
          id: cluster.id,
          x: pillX,
          y: pillY,
          width: CLUSTER_PILL_WIDTH,
          height: CLUSTER_PILL_HEIGHT,
        });
      }
    } else {
      spec.tasks.forEach((task, idx) => {
        const subCol = Math.floor(idx / TASKS_PER_SUBCOLUMN);
        const row = idx % TASKS_PER_SUBCOLUMN;
        const x = cursorX + WAVE_INNER_PAD + subCol * (TASK_NODE_WIDTH + SUBCOLUMN_GAP_X);
        const y = dagTopY + WAVE_HEADER_HEIGHT + WAVE_INNER_PAD + row * (TASK_NODE_HEIGHT + TASK_ROW_GAP_Y);

        const hasIncompleteBlocker = task.dependsOn.some((depCode) => {
          const dep = taskLookup.get(depCode);
          return dep ? !isDoneStatus(dep.status) : false;
        });
        const tierLower = (task.tier || "").toLowerCase();
        const isEscalated =
          task.attempts >= 2 ||
          tierLower === "deep" ||
          tierLower === "human" ||
          tierLower === "argon" ||
          isBlockedStatus(task.status);
        const leasedAgent = agentByTaskCode.get(task.code) ?? agentByTaskUrn.get(task.urn);

        const node: FlowTaskNode = {
          kind: "task",
          id: `task:${task.code}`,
          code: task.code,
          urn: task.urn,
          waveId: spec.waveId,
          title: task.title,
          status: task.status,
          tier: task.tier,
          risk: task.risk,
          attempts: task.attempts,
          ready: task.ready,
          onCriticalPath: task.onCriticalPath,
          hasIncompleteBlocker,
          isEscalated,
          dependsOn: task.dependsOn,
          ownerFiles: task.ownerFiles,
          leasedByAgentId: leasedAgent?.id,
          x,
          y,
          width: TASK_NODE_WIDTH,
          height: TASK_NODE_HEIGHT,
        };
        taskNodes.push(node);
        nodeByCode.set(task.code, node);
        anchorByTaskCode.set(task.code, {
          id: node.id,
          x,
          y,
          width: TASK_NODE_WIDTH,
          height: TASK_NODE_HEIGHT,
        });
      });
    }

    cursorX += spec.width + WAVE_COLUMN_GAP_X;
  }

  // Dependency edges (deduplicated when endpoints collapse into cluster pills).
  const dependencyEdges: FlowDependencyEdge[] = [];
  const seenEdgeKey = new Set<string>();
  for (const task of tasks) {
    const toAnchor = anchorByTaskCode.get(task.code);
    if (!toAnchor) continue;
    for (const depCode of task.dependsOn) {
      const fromAnchor = anchorByTaskCode.get(depCode);
      if (!fromAnchor || fromAnchor.id === toAnchor.id) continue;
      const depTask = taskLookup.get(depCode);
      const isBlockerGlow = Boolean(depTask && !isDoneStatus(depTask.status) && !isDoneStatus(task.status));
      const dedupKey = `${fromAnchor.id}->${toAnchor.id}:${isBlockerGlow ? "b" : "n"}`;
      if (seenEdgeKey.has(dedupKey)) continue;
      seenEdgeKey.add(dedupKey);

      dependencyEdges.push({
        id: `dep:${depCode}->${task.code}`,
        fromId: fromAnchor.id,
        toId: toAnchor.id,
        fromCode: depCode,
        toCode: task.code,
        fromX: fromAnchor.x + fromAnchor.width,
        fromY: fromAnchor.y + fromAnchor.height / 2,
        toX: toAnchor.x,
        toY: toAnchor.y + toAnchor.height / 2,
        isBlockerGlow,
        onCriticalPath: Boolean(task.onCriticalPath && depTask?.onCriticalPath),
      });
    }
  }

  // Curved lease tethers connecting agents to leased task nodes (or their wave cluster pill).
  const leaseTethers: FlowLeaseTether[] = [];
  for (const agent of agents) {
    const targetCode =
      agent.taskCode ??
      (agent.taskUrn ? tasks.find((t) => t.urn === agent.taskUrn)?.code : undefined);
    if (!targetCode) continue;
    const anchor = anchorByTaskCode.get(targetCode);
    if (!anchor) continue;
    const fromX = agent.x;
    const fromY = agent.y + agent.radius;
    const toX = anchor.x + anchor.width / 2;
    const toY = anchor.y;
    const midY = fromY + Math.max(40, (toY - fromY) * 0.5);
    leaseTethers.push({
      id: `tether:${agent.id}->${anchor.id}:${targetCode}`,
      agentId: agent.id,
      agentName: agent.name,
      targetId: anchor.id,
      taskCode: targetCode,
      taskUrn: agent.taskUrn ?? taskLookup.get(targetCode)?.urn ?? "",
      liveness: agent.liveness,
      fromX,
      fromY,
      ctrl1X: fromX,
      ctrl1Y: midY,
      ctrl2X: toX,
      ctrl2Y: midY,
      toX,
      toY,
    });
  }

  // Escalation arcs from escalated task nodes up toward the coordinator.
  const coordinator = agents.find((a) => a.role === "coordinator") ?? agents[0];
  const escalationArcs: FlowEscalationArc[] = [];
  if (coordinator) {
    for (const node of taskNodes) {
      if (!node.isEscalated || isDoneStatus(node.status)) continue;
      const fromX = node.x + node.width * 0.85;
      const fromY = node.y;
      const toX = coordinator.x;
      const toY = coordinator.y + coordinator.radius;
      const ctrlX = (fromX + toX) / 2 + 48;
      const ctrlY = Math.min(fromY, toY) - 42;
      escalationArcs.push({
        id: `esc:${node.code}`,
        taskCode: node.code,
        tier: node.tier,
        attempts: node.attempts,
        fromX,
        fromY,
        ctrlX,
        ctrlY,
        toX,
        toY,
      });
    }
  }

  const deadAgents = agents.filter(
    (a) => a.liveness === "dead" || a.liveness === "crashed" || a.liveness === "zombie"
  );
  const stalledAgents = agents.filter((a) => a.liveness === "stalled");

  const minX = Math.min(0, fleetMinX);
  const maxX = Math.max(cursorX + WORLD_PADDING, fleetMaxX + WORLD_PADDING, 960);
  const worldBounds: WorldRect = {
    x: minX,
    y: 0,
    width: Math.max(960, maxX - minX),
    height: Math.max(540, maxWorldY),
  };

  const expandedKey = [...expandedWaves].sort().join(",");
  const statusDigest = tasks.map((t) => `${t.code}:${t.status}:${t.attempts}`).join("|");
  const structureKey = `${planId}#${tasks.length}#${waveOrder.join(",")}#${expandedKey}#${statusDigest}`;

  return {
    structureKey,
    planId,
    worldBounds,
    waveBands,
    agents,
    hierarchyEdges,
    clusters,
    taskNodes,
    dependencyEdges,
    leaseTethers,
    escalationArcs,
    deadAgents,
    stalledAgents,
    taskLookup,
    nodeByCode,
    clusterByWave,
  };
}

export function shouldRenderLabels(zoom: number): boolean {
  return zoom >= LABEL_ZOOM_THRESHOLD;
}

export function screenToWorld(
  screenX: number,
  screenY: number,
  camera: CameraState
): WorldPoint {
  const safeZoom = Math.max(0.1, camera.zoom);
  return {
    x: (screenX - camera.offsetX) / safeZoom,
    y: (screenY - camera.offsetY) / safeZoom,
  };
}

export function worldToScreen(
  worldX: number,
  worldY: number,
  camera: CameraState
): WorldPoint {
  return {
    x: worldX * camera.zoom + camera.offsetX,
    y: worldY * camera.zoom + camera.offsetY,
  };
}

export function computeVisibleWorldRect(
  viewportWidth: number,
  viewportHeight: number,
  camera: CameraState,
  padding = 96
): WorldRect {
  const safeZoom = Math.max(0.1, camera.zoom);
  const x = -camera.offsetX / safeZoom - padding;
  const y = -camera.offsetY / safeZoom - padding;
  const width = viewportWidth / safeZoom + padding * 2;
  const height = viewportHeight / safeZoom + padding * 2;
  return { x, y, width, height };
}

export function isRectVisible(rect: WorldRect, frustum: WorldRect): boolean {
  return (
    rect.x + rect.width >= frustum.x &&
    rect.x <= frustum.x + frustum.width &&
    rect.y + rect.height >= frustum.y &&
    rect.y <= frustum.y + frustum.height
  );
}

export function isSegmentVisible(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  frustum: WorldRect
): boolean {
  const minX = Math.min(x1, x2);
  const minY = Math.min(y1, y2);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  return isRectVisible({ x: minX, y: minY, width, height }, frustum);
}

export function fitCameraToBounds(
  bounds: WorldRect,
  viewportWidth: number,
  viewportHeight: number
): CameraState {
  const safeW = Math.max(320, viewportWidth);
  const safeH = Math.max(240, viewportHeight);
  const scaleX = (safeW - 48) / Math.max(1, bounds.width);
  const scaleY = (safeH - 48) / Math.max(1, bounds.height);
  const zoom = Math.max(0.22, Math.min(1.15, Math.min(scaleX, scaleY)));
  const offsetX = (safeW - bounds.width * zoom) / 2 - bounds.x * zoom;
  const offsetY = (safeH - bounds.height * zoom) / 2 - bounds.y * zoom;
  return { offsetX, offsetY, zoom };
}

export type SceneHitResult =
  | { readonly kind: "task"; readonly node: FlowTaskNode }
  | { readonly kind: "cluster"; readonly cluster: FlowWaveClusterNode }
  | { readonly kind: "agent"; readonly agent: FlowAgentNode }
  | null;

export function hitTestScene(scene: LiveFlowScene, worldX: number, worldY: number): SceneHitResult {
  for (const agent of scene.agents) {
    const dx = worldX - agent.x;
    const dy = worldY - agent.y;
    const r = agent.radius + 8;
    if (dx * dx + dy * dy <= r * r) {
      return { kind: "agent", agent };
    }
  }
  for (const cluster of scene.clusters) {
    if (
      worldX >= cluster.x &&
      worldX <= cluster.x + cluster.width &&
      worldY >= cluster.y &&
      worldY <= cluster.y + cluster.height
    ) {
      return { kind: "cluster", cluster };
    }
  }
  for (const node of scene.taskNodes) {
    if (
      worldX >= node.x &&
      worldX <= node.x + node.width &&
      worldY >= node.y &&
      worldY <= node.y + node.height
    ) {
      return { kind: "task", node };
    }
  }
  return null;
}
