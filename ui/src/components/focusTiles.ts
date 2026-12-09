import type { ObservatorySnapshot } from "../types.js";

export interface FocusTile {
  readonly label: string;
  readonly value: string | number;
  readonly detail: string;
  readonly accent: "yellow" | "cyan" | "green" | "magenta" | "violet";
  readonly attention: boolean;
}

function countOnline(snapshot: ObservatorySnapshot | null): number {
  return (snapshot?.services ?? []).filter((service) => service.online).length;
}

function nextActionTile(snapshot: ObservatorySnapshot | null): FocusTile {
  const next = snapshot?.nextAction;
  return {
    label: "Next action",
    value: next?.label ?? "idle",
    detail: next?.reason ?? "no action",
    accent: "yellow",
    attention: Boolean(next && next.kind !== "idle"),
  };
}

function serviceHealthTile(snapshot: ObservatorySnapshot | null): FocusTile {
  const offline = snapshot?.health?.offlineServices ?? 0;
  const total = snapshot?.services.length ?? 0;
  return {
    label: "Service health",
    value: `${countOnline(snapshot)}/${total}`,
    detail: `${offline} offline services`,
    accent: "cyan",
    attention: offline > 0,
  };
}

function activeLeasesTile(snapshot: ObservatorySnapshot | null): FocusTile {
  const leases = snapshot?.leases.length ?? 0;
  return {
    label: "Active leases",
    value: snapshot?.health?.activeLeases ?? 0,
    detail: `${leases} lease rows`,
    accent: "green",
    attention: false,
  };
}

function blockedTasksTile(snapshot: ObservatorySnapshot | null): FocusTile {
  const blocked = snapshot?.health?.blockedTasks ?? 0;
  const ready = snapshot?.health?.readyTasks ?? 0;
  return {
    label: "Blocked tasks",
    value: blocked,
    detail: `${ready} ready tasks`,
    accent: "magenta",
    attention: blocked > 0,
  };
}

function staleLeasesTile(snapshot: ObservatorySnapshot | null): FocusTile {
  const stale = snapshot?.health?.staleLeases ?? 0;
  return {
    label: "Stale leases",
    value: stale,
    detail: "expired before snapshot time",
    accent: "yellow",
    attention: stale > 0,
  };
}

function offlineServicesTile(snapshot: ObservatorySnapshot | null): FocusTile {
  const offline = snapshot?.health?.offlineServices ?? 0;
  return {
    label: "Offline services",
    value: offline,
    detail: "loopback probe misses",
    accent: "violet",
    attention: offline > 0,
  };
}

function swarmStallsTile(snapshot: ObservatorySnapshot | null): FocusTile {
  const stalled = snapshot?.swarm.stalledMembers.length ?? 0;
  const members = snapshot?.swarm.members.length ?? 0;
  return {
    label: "Swarm stalls",
    value: stalled,
    detail: `${members} swarm members`,
    accent: "magenta",
    attention: stalled > 0,
  };
}

function proofsTile(snapshot: ObservatorySnapshot | null): FocusTile {
  const proofs = snapshot?.proofs.length ?? 0;
  const counted = snapshot?.health?.proofCount ?? 0;
  return {
    label: "Proofs",
    value: proofs,
    detail: `${counted} health count`,
    accent: "green",
    attention: false,
  };
}

export function buildTiles(snapshot: ObservatorySnapshot | null): FocusTile[] {
  return [
    nextActionTile(snapshot),
    serviceHealthTile(snapshot),
    activeLeasesTile(snapshot),
    blockedTasksTile(snapshot),
    staleLeasesTile(snapshot),
    offlineServicesTile(snapshot),
    swarmStallsTile(snapshot),
    proofsTile(snapshot),
  ];
}
