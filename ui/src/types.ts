export type SwarmRole = "worker" | "verifier" | "monitor" | "coordinator";
export type SwarmMemberState = "waiting" | "working" | "stopped" | "killed" | "errored";
export type SwarmMessageKind = "brief" | "post" | "done" | "stall" | "system";

export interface DiscoveredService {
  readonly id: string;
  readonly name: string;
  readonly port: number;
  readonly url: string;
  readonly online: boolean;
  readonly latencyMs: number;
}

export interface DetectedProcessAgent {
  readonly id: string;
  readonly name: string;
  readonly processCount: number;
}

export interface AgentSessionTelemetry {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly category: "ide" | "cli" | "orchestrator";
  readonly sessionId: string;
  readonly status: "working" | "active" | "idle" | "waiting" | "offline";
  readonly model?: string;
  readonly projectName?: string;
  readonly projectPath?: string;
  readonly pid?: number;
  readonly processCount?: number;
  readonly taskCode?: string;
  readonly source: "process" | "session-file" | "heartbeat" | "lease";
  readonly startedAt?: string;
  readonly lastSeenAt: string;
}

export interface AgentEcosystemEntry {
  readonly id: string;
  readonly name: string;
  readonly category: "ide" | "cli" | "orchestrator";
  readonly installed: boolean;
  readonly running: boolean;
  readonly processCount: number;
  readonly skillSynced: boolean;
  readonly steeringSynced: boolean;
  readonly mcpConfigured: boolean;
  readonly homePaths: readonly string[];
  readonly activeSessions?: readonly AgentSessionTelemetry[];
  readonly activeModel?: string;
  readonly activeProjects?: readonly string[];
  readonly lastActivityAt?: string;
}

export interface SwarmSessionRow {
  readonly swarm_id: string;
  readonly plan_id: string;
  readonly title: string;
  readonly coordinator_runtime: string;
  readonly workspace_root: string;
  readonly status: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface SwarmMemberRow {
  readonly name: string;
  readonly swarm_id: string;
  readonly role: SwarmRole;
  readonly runtime: string;
  readonly model: string;
  readonly model_tier: string;
  readonly state: SwarmMemberState;
  readonly workspace_mode: string;
  readonly workspace_path: string;
  readonly task_code: string;
  readonly task_urn: string;
  readonly pid: number | null;
  readonly last_read_seq: number;
  readonly last_post_seq: number;
  readonly last_active_at: string;
  readonly meta_json: string;
  readonly parent_member?: string;
  readonly depth?: number;
  readonly job_id?: string;
  readonly process_start_time?: string;
  readonly host_id?: string;
  readonly last_heartbeat_at?: string;
  readonly crash_reason?: string;
}

export interface SwarmMessageRow {
  readonly seq: number;
  readonly swarm_id: string;
  readonly agent: string;
  readonly kind: SwarmMessageKind;
  readonly text: string;
  readonly mentions_json: string;
  readonly task_code: string;
  readonly created_at: string;
}

export interface SwarmThreadRow {
  readonly thread_id: string;
  readonly swarm_id: string;
  readonly title: string;
  readonly goal: string;
  readonly members_json: string;
  readonly status: string;
  readonly updated_at: string;
}

export interface SwarmSnapshot {
  readonly session: SwarmSessionRow | null;
  readonly members: readonly SwarmMemberRow[];
  readonly messages: readonly SwarmMessageRow[];
  readonly threads: readonly SwarmThreadRow[];
  readonly head: number;
  readonly stalledMembers: readonly string[];
}

export interface WorkspaceRepoState {
  readonly name: string;
  readonly branch: string;
  readonly dirtyCount: number;
}

export interface ObservatoryTaskRow {
  readonly code: string;
  readonly urn: string;
  readonly planId: string;
  readonly waveId: string;
  readonly title: string;
  readonly status: string;
  readonly tier: string;
  readonly risk: string;
  readonly attempts: number;
  readonly ownerFiles: readonly string[];
  readonly dependsOn: readonly string[];
  readonly ready: boolean;
  readonly kind: "task" | "milestone" | "epic" | "subtask" | "gate";
  readonly deliveryStage: "local" | "verified_dev" | "in_main" | "released" | "na";
  readonly ownerGlobs: readonly string[];
  readonly invariants: readonly { readonly id: string; readonly rule: string }[];
  readonly doNot: readonly string[];
  readonly verifyCommands: readonly {
    readonly cmd: string;
    readonly expectedExitCode?: number;
    readonly expectedOutput?: string;
  }[];
  readonly acceptanceCriteria: readonly string[];
  readonly depth: number;
  readonly onCriticalPath: boolean;
  readonly workspacePath?: string;
  readonly workspaceName?: string;
  readonly githubAccount?: string;
  readonly githubAccounts?: readonly string[];
  readonly source?: "taskos" | "github";
  readonly githubUrl?: string;
  readonly githubRepo?: string;
  readonly githubLabels?: readonly string[];
  readonly githubAssignees?: readonly string[];
  readonly hasConflict?: boolean;
  readonly conflictKinds?: readonly string[];
  readonly duplicateCount?: number;
}

export interface ObservatoryHealthSummary {
  readonly readyTasks: number;
  readonly blockedTasks: number;
  readonly inProgressTasks: number;
  readonly activeLeases: number;
  readonly staleLeases: number;
  readonly dirtyRepositories: number;
  readonly offlineServices: number;
  readonly proofCount: number;
}

export interface ObservatoryNextAction {
  readonly kind: "claim" | "inspect" | "recover" | "verify" | "idle";
  readonly label: string;
  readonly planId?: string;
  readonly taskCode?: string;
  readonly reason: string;
  readonly target?: string;
}

export interface ObservatoryArtifact {
  readonly id: string;
  readonly path: string;
  readonly kind: "proof" | "evidence" | "report" | "screenshot" | "other";
  readonly sha256: string;
  readonly size: number;
  readonly modifiedAt: string;
  readonly planId?: string;
  readonly taskCode?: string;
}

export interface ObservatoryTimelineEvent {
  readonly id: string;
  readonly kind: "heartbeat" | "lease" | "proof" | "artifact";
  readonly at: string;
  readonly label: string;
  readonly detail: string;
  readonly planId?: string;
  readonly taskCode?: string;
}

export interface ObservatoryPlanSnapshot {
  readonly planId: string;
  readonly title: string;
  readonly total: number;
  readonly done: number;
  readonly blocked: number;
  readonly inProgress: number;
  readonly pct: number;
  readonly frontier: readonly string[];
  readonly waves: readonly { id: string; title: string; done: number; total: number }[];
  readonly tasks: readonly ObservatoryTaskRow[];
  readonly workspacePath?: string;
  readonly workspaceName?: string;
  readonly githubAccount?: string;
  readonly source?: "taskos" | "github";
}

export interface ActiveLeaseRow {
  readonly taskUrn: string;
  readonly agentRuntime: string;
  readonly sessionId: string;
  readonly modelTier: string;
  readonly acquiredAt: string;
  readonly expiresAt: string;
  readonly renewedAt: string;
}

export interface HeartbeatRow {
  readonly heartbeat_id: string;
  readonly agent_runtime: string;
  readonly session_id: string;
  readonly task_urn: string;
  readonly status: string;
  readonly note: string;
  readonly model_tier: string;
  readonly recorded_at: string;
}

export interface ProofRow {
  readonly task_code: string;
  readonly plan_id: string;
  readonly envelope_sha256: string;
  readonly recorded_at: string;
}

export interface EpisodeRow {
  readonly kind: string;
  readonly summary_redacted: string;
  readonly failure_pattern: string;
  readonly recorded_at: string;
}

export interface EscalationItem {
  readonly id: string;
  readonly kind: "member_blocked" | "member_stalled" | "model_escalation" | "episode_escalation";
  readonly target: string;
  readonly taskCode?: string;
  readonly taskUrn?: string;
  readonly severity: "warn" | "critical";
  readonly summary: string;
  readonly at: string;
}

export interface OrmSyncBadgeState {
  readonly state: "in_sync" | "drift" | "unchecked" | "error";
  readonly changesCount: number;
  readonly checkedAt?: string;
  readonly planId?: string;
  readonly message?: string;
}

export interface ObservatorySnapshot {
  readonly generatedAt: string;
  readonly repoRoot: string;
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly health: ObservatoryHealthSummary;
  readonly nextAction: ObservatoryNextAction;
  readonly artifacts: readonly ObservatoryArtifact[];
  readonly timeline: readonly ObservatoryTimelineEvent[];
  readonly leases: readonly ActiveLeaseRow[];
  readonly heartbeats: readonly HeartbeatRow[];
  readonly proofs: readonly ProofRow[];
  readonly episodes: readonly EpisodeRow[];
  readonly services: readonly DiscoveredService[];
  readonly detectedAgents: readonly DetectedProcessAgent[];
  readonly agentEcosystem: readonly AgentEcosystemEntry[];
  readonly agentSessions?: readonly AgentSessionTelemetry[];
  readonly swarm: SwarmSnapshot;
  readonly escalations?: readonly EscalationItem[];
  readonly repos: readonly WorkspaceRepoState[];
  readonly dag: readonly DagSnapshot[];
  readonly serviceSamples: readonly ServiceSample[];
  readonly episodeMetadata: readonly EpisodeMetadata[];
  readonly mode?: "federated" | "single";
  readonly availableGithubAccounts?: readonly string[];
  readonly conflicts?: readonly {
    readonly urn: string;
    readonly kinds: readonly string[];
    readonly reason: string;
    readonly chosenWorkspacePath: string;
  }[];
  readonly stats?: {
    readonly totalWorkspaces: number;
    readonly matchedWorkspaces: number;
    readonly failedWorkspaces: number;
    readonly totalRawTasks: number;
    readonly deduplicatedTasks: number;
    readonly duplicateUrnCount: number;
    readonly conflictCount: number;
  };
}

export interface SchedulerStatus {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly intervalMs: number;
  readonly runs: number;
  readonly lastRunAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastError: string | null;
  readonly lastSyncedTasks: number;
  readonly lastSyncedWorkspaces: number;
  readonly lastPolledIssues: number;
  readonly nextRunAt: string | null;
}

export interface WorkspaceRegistryEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: "plan-hub" | "repo-hub" | "git-repo";
  readonly planIds: readonly string[];
  readonly gitRepoCount: number;
  readonly score: number;
  readonly lastSeenAt: string;
  readonly githubAccount?: string;
  readonly githubAccounts?: readonly string[];
}

export interface WorkspaceRegistry {
  readonly schemaVersion: "1.0.0";
  readonly updatedAt: string;
  readonly entries: readonly WorkspaceRegistryEntry[];
}

export interface ResolvedWhatsAppConfig {
  readonly enabled: boolean;
  readonly phoneNumber: string;
  readonly targetJid: string;
  readonly authDir: string;
  readonly configured: boolean;
  readonly paired: boolean;
}

export interface AiProviderStatus {
  readonly online: boolean;
  readonly provider: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly availableModels: readonly string[];
  readonly latencyMs: number;
}

export type ReconciliationStatus =
  | "in_sync"
  | "missing"
  | "added"
  | "changed"
  | "stale"
  | "conflict"
  | "unreadable"
  | "unauthorized";

export interface ReconciliationFinding {
  readonly status: ReconciliationStatus;
  readonly plane: "git_spec" | "taskos_v2" | "markdown" | "github" | "orm" | "swarm";
  readonly plan_id: string;
  readonly task_urn?: string;
  readonly task_code?: string;
  readonly authority: string;
  readonly needs_triage: boolean;
  readonly safe_action: "none" | "inspect" | "refresh" | "triage";
  readonly message: string;
  readonly source?: string;
  readonly expected_hash?: string;
  readonly observed_hash?: string;
}

export interface ReconciliationReport {
  readonly schema_version: "1.0.0";
  readonly plan_id: string;
  readonly source_path: string;
  readonly generated_at: string;
  readonly targets: readonly string[];
  readonly findings: readonly ReconciliationFinding[];
  readonly summary: Readonly<Record<ReconciliationStatus, number>>;
  readonly clean: boolean;
  readonly noop: boolean;
}

export interface AiAnalysisResult {
  readonly ok: boolean;
  readonly provider: string;
  readonly model: string;
  readonly mode: string;
  readonly answer: string;
  readonly latencyMs: number;
  readonly error?: string;
}

export interface DagSnapshot {
  readonly planId: string;
  readonly nodes: readonly DagNodeSnapshot[];
  readonly cycles: readonly (readonly string[])[];
  readonly criticalPathIds: readonly string[];
  readonly adjacency: readonly { readonly from: string; readonly to: string }[];
}

export interface DagNodeSnapshot {
  readonly code: string;
  readonly urn: string;
  readonly title: string;
  readonly state: "done" | "active" | "ready" | "blocked" | "skipped";
  readonly depth: number;
  readonly dependsOn: readonly string[];
  readonly ownerFiles: readonly string[];
  readonly onCriticalPath: boolean;
  readonly priority: string;
  readonly waveOrder: number;
}

export interface ServiceSample {
  readonly serviceId: string;
  readonly timestamp: string;
  readonly online: boolean;
  readonly latencyMs: number;
}

export interface EpisodeMetadata {
  readonly id: string;
  readonly kind: string;
  readonly summaryRedacted: string;
  readonly failurePattern: string;
  readonly recordedAt: string;
  readonly taskUrn?: string;
  readonly taskCode?: string;
  readonly path?: string;
  readonly importance: number;
  readonly accessCount: number;
  readonly status: string;
  readonly provenanceHash: string;
}
