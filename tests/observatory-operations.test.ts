import { describe, it, expect } from "vitest";
import {
  annotateLeases,
  distinctRuntimes,
  distinctTiers,
  filterHeartbeats,
  filterLeases,
  formatLeaseTime,
  isLeaseStale,
  leaseTaskCode,
} from "../ui/src/components/operations-helpers.js";
import type { ActiveLeaseRow, HeartbeatRow } from "../ui/src/types.js";

const LEASE: ActiveLeaseRow = {
  taskUrn: "urn:mw:work:local/repo:plan:W0/T01",
  agentRuntime: "claude",
  sessionId: "s-1",
  modelTier: "standard",
  acquiredAt: "2026-11-28T10:00:00.000Z",
  expiresAt: "2026-11-28T10:30:00.000Z",
  renewedAt: "2026-11-28T10:00:00.000Z",
};

function heartbeat(overrides: Partial<HeartbeatRow> = {}): HeartbeatRow {
  return {
    heartbeat_id: "hb-1",
    agent_runtime: "claude",
    session_id: "s-1",
    task_urn: "urn:mw:work:local/repo:plan:W0/T01",
    status: "working",
    note: "editing file",
    model_tier: "standard",
    recorded_at: "2026-11-28T10:05:00.000Z",
    ...overrides,
  };
}

describe("operations helpers", () => {
  it("marks a lease stale when expiresAt is before the snapshot time", () => {
    expect(isLeaseStale(LEASE, Date.parse("2026-11-28T10:31:00.000Z"))).toBe(true);
    expect(isLeaseStale(LEASE, Date.parse("2026-11-28T10:29:00.000Z"))).toBe(false);
  });

  it("annotates leases with status and parsed expiry", () => {
    const annotated = annotateLeases([LEASE], Date.parse("2026-11-28T10:31:00.000Z"));
    expect(annotated).toHaveLength(1);
    expect(annotated[0]?.status).toBe("stale");
    expect(annotated[0]?.expiresAtMs).toBe(Date.parse(LEASE.expiresAt));
  });

  it("filters leases by runtime, tier, task, and status", () => {
    const stale = annotateLeases([LEASE], Date.parse("2026-11-28T10:31:00.000Z"));
    expect(filterLeases(stale, { runtime: "claude", tier: "standard", task: "T01", status: "stale" })).toHaveLength(1);
    expect(filterLeases(stale, { runtime: "codex", tier: "all", task: "", status: "all" })).toHaveLength(0);
    expect(filterLeases(stale, { runtime: "all", tier: "fast", task: "", status: "all" })).toHaveLength(0);
    expect(filterLeases(stale, { runtime: "all", tier: "all", task: "", status: "active" })).toHaveLength(0);
  });

  it("filters heartbeats by task and runtime", () => {
    const rows = [heartbeat(), heartbeat({ heartbeat_id: "hb-2", agent_runtime: "codex", task_urn: "urn:x/T02" })];
    expect(filterHeartbeats(rows, "T01", "all")).toHaveLength(1);
    expect(filterHeartbeats(rows, "", "codex")).toHaveLength(1);
    expect(filterHeartbeats(rows, "missing", "all")).toHaveLength(0);
  });

  it("collects distinct runtime and tier values", () => {
    expect(distinctRuntimes([LEASE], [heartbeat({ agent_runtime: "codex" })], [{ id: "a", name: "opencode", processCount: 1 }]))
      .toEqual(["claude", "codex", "opencode"]);
    expect(distinctTiers([LEASE])).toEqual(["standard"]);
  });

  it("formats lease time and extracts task code", () => {
    expect(formatLeaseTime(LEASE.expiresAt)).toBe("10:30:00Z");
    expect(formatLeaseTime("not-a-date")).toBe("not-a-date");
    expect(leaseTaskCode(LEASE.taskUrn)).toBe("T01");
  });
});
