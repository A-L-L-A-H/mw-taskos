import { inspect } from "node:util";
import { describe, it, expect, vi } from "vitest";
import {
  GhCliTransport,
  IssuePoller,
  InMemoryPollCursorStore,
  parseGhAuthStatus,
  buildGitHubIssueUrn,
  parseGitHubIssueUrn,
  buildIssueDedupeKey,
  mapRawIssue,
  mergeIssuesAcrossAccounts,
  mapMergedIssueToPlanTaskIR,
  evaluateAutoCloseDrift,
  type GhExecFn,
  type GitHubApiIssue,
  type GitHubTransport,
} from "../src/adapters/github/index.js";

function makeHeaders(init: Record<string, string> = {}): Headers {
  return new Headers(init);
}

function makeJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });
}

const MULTI_ACCOUNT_GH_STATUS = `
github.com
  ✓ Logged in to github.com account alice (keyring)
  - Active account: true
  - Git operations protocol: https
  - Token: gho_************************************
  - Token scopes: 'repo', 'read:org'

  ✓ Logged in to github.com account bob (keyring)
  - Active account: false
  - Git operations protocol: https
  - Token: gho_************************************
  - Token scopes: 'repo'
`;

const LEGACY_GH_STATUS = `
github.com
  ✓ Logged in to github.com as legacy-user (oauth_token)
  ✗ Failed to log in to github.com account stale-user (keyring)
ghe.internal.example
  ✓ Logged in to ghe.internal.example account corp-bot (keyring)
  - Active account: true
`;

function apiIssueFixture(overrides: Partial<GitHubApiIssue> = {}): GitHubApiIssue {
  return {
    number: 42,
    title: "Fix workgraph poller",
    body: "Issue details",
    state: "open",
    labels: [{ name: "bug" }, { name: "taskos" }],
    assignee: { login: "alice" },
    assignees: [{ login: "alice" }],
    html_url: "https://github.com/acme/widget/issues/42",
    repository_url: "https://api.github.com/repos/acme/widget",
    repository: {
      name: "widget",
      full_name: "acme/widget",
      owner: { login: "acme" },
    },
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T12:00:00Z",
    closed_at: null,
    ...overrides,
  };
}

describe("adapters/github: GhCliTransport, mapper & multi-account IssuePoller", () => {
  describe("multi-account discovery via gh auth status", () => {
    it("parses multiple authenticated accounts with active flag", () => {
      const accounts = parseGhAuthStatus(MULTI_ACCOUNT_GH_STATUS);
      expect(accounts).toEqual([
        { login: "alice", hostname: "github.com", active: true },
        { login: "bob", hostname: "github.com", active: false },
      ]);
    });

    it("handles legacy 'as <login>', ignores failed logins, and separates hostnames", () => {
      const accounts = parseGhAuthStatus(LEGACY_GH_STATUS);
      expect(accounts).toEqual([
        { login: "legacy-user", hostname: "github.com", active: true },
        { login: "corp-bot", hostname: "ghe.internal.example", active: true },
      ]);
    });

    it("returns empty array when gh auth status reports not logged in", async () => {
      const execGh: GhExecFn = vi.fn().mockResolvedValue({
        stdout: "",
        stderr: "You are not logged into any GitHub hosts. To log in, run: gh auth login",
        exitCode: 1,
      });
      const transport = new GhCliTransport({ execGh });
      await expect(transport.discoverAccounts()).resolves.toEqual([]);
    });

    it("filters accounts by hostname when requested", async () => {
      const execGh: GhExecFn = vi.fn().mockResolvedValue({
        stdout: LEGACY_GH_STATUS,
        stderr: "",
        exitCode: 0,
      });
      const transport = new GhCliTransport({ execGh });
      const ghOnly = await transport.discoverAccounts("github.com");
      expect(ghOnly).toEqual([{ login: "legacy-user", hostname: "github.com", active: true }]);
    });
  });

  describe("memory-only per-account tokens & secret isolation", () => {
    const SECRET_ALICE = "gho_SECRET_TOKEN_ALICE_9999999999999999";
    const SECRET_BOB = "ghp_SECRET_TOKEN_BOB_888888888888888888";

    it("retrieves per-account tokens via `gh auth token --hostname github.com --user <login>` in memory only", async () => {
      const ghCalls: string[][] = [];
      const execGh: GhExecFn = vi.fn(async (args) => {
        ghCalls.push([...args]);
        if (args[0] === "auth" && args[1] === "status") {
          return { stdout: MULTI_ACCOUNT_GH_STATUS, stderr: "", exitCode: 0 };
        }
        if (args[0] === "auth" && args[1] === "token") {
          const user = args[args.indexOf("--user") + 1];
          return {
            stdout: user === "alice" ? `${SECRET_ALICE}\n` : `${SECRET_BOB}\n`,
            stderr: "",
            exitCode: 0,
          };
        }
        throw new Error(`Unexpected gh args: ${args.join(" ")}`);
      });

      const seenAuthHeaders: string[] = [];
      const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const auth = new Headers(init?.headers).get("authorization") ?? "";
        seenAuthHeaders.push(auth);
        return makeJsonResponse([apiIssueFixture()], 200, {
          "x-ratelimit-remaining": "4999",
          "x-ratelimit-reset": "1800000000",
        });
      }) as unknown as typeof fetch;

      const transport = new GhCliTransport({ execGh, fetchFn });
      const poller = new IssuePoller({ transport });
      const result = await poller.poll();

      expect(ghCalls).toContainEqual(["auth", "status"]);
      expect(ghCalls).toContainEqual(["auth", "token", "--hostname", "github.com", "--user", "alice"]);
      expect(ghCalls).toContainEqual(["auth", "token", "--hostname", "github.com", "--user", "bob"]);
      expect(seenAuthHeaders).toEqual([`Bearer ${SECRET_ALICE}`, `Bearer ${SECRET_BOB}`]);

      // Verify tokens are cached in memory for subsequent calls
      await transport.getToken("alice");
      expect(
        ghCalls.filter((c) => c[1] === "token" && c[c.length - 1] === "alice")
      ).toHaveLength(1);

      // Verify zero token leakage in serialized transport, util.inspect, and poll outputs
      const serialized = JSON.stringify({
        transport,
        inspected: inspect(transport),
        ownKeys: Object.keys(transport),
        ownValues: Object.values(transport),
        result,
      });
      expect(serialized).not.toContain(SECRET_ALICE);
      expect(serialized).not.toContain(SECRET_BOB);

      transport.clearTokens();
      await transport.getToken("alice");
      expect(
        ghCalls.filter((c) => c[1] === "token" && c[c.length - 1] === "alice")
      ).toHaveLength(2);
    });

    it("redacts tokens from thrown API error messages", async () => {
      const execGh: GhExecFn = vi.fn(async (args) => {
        if (args[1] === "token") {
          return { stdout: SECRET_ALICE, stderr: "", exitCode: 0 };
        }
        return { stdout: MULTI_ACCOUNT_GH_STATUS, stderr: "", exitCode: 0 };
      });
      const fetchFn = vi.fn(async () =>
        makeJsonResponse(
          { message: `Bad credentials using ${SECRET_ALICE}` },
          401
        )
      ) as unknown as typeof fetch;

      const transport = new GhCliTransport({ execGh, fetchFn });
      await expect(transport.listAssignedIssues({ account: "alice" })).rejects.toThrow(/401/);
      try {
        await transport.listAssignedIssues({ account: "alice" });
      } catch (err) {
        expect((err as Error).message).not.toContain(SECRET_ALICE);
      }
    });
  });

  describe("GitHubTransport interface compliance & pagination", () => {
    it("satisfies GitHubTransport methods (listIssues, getIssue, createIssue, updateIssue, addComment)", async () => {
      const execGh: GhExecFn = vi.fn(async (args) => {
        if (args[1] === "status") return { stdout: MULTI_ACCOUNT_GH_STATUS, stderr: "", exitCode: 0 };
        return { stdout: "gho_test_token_12345678901234567890", stderr: "", exitCode: 0 };
      });

      const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";

        if (method === "GET" && url.includes("/repos/acme/widget/issues?")) {
          return makeJsonResponse([
            apiIssueFixture({ number: 1, title: "Issue One" }),
            apiIssueFixture({ number: 2, title: "PR One", pull_request: { url: "..." } }),
          ]);
        }
        if (method === "GET" && url.endsWith("/repos/acme/widget/issues/999")) {
          return makeJsonResponse({ message: "Not Found" }, 404);
        }
        if (method === "GET" && url.endsWith("/repos/acme/widget/issues/1")) {
          return makeJsonResponse(apiIssueFixture({ number: 1, title: "Issue One" }));
        }
        if (method === "POST" && url.endsWith("/repos/acme/widget/issues")) {
          const payload = JSON.parse(String(init?.body));
          return makeJsonResponse(apiIssueFixture({ number: 10, title: payload.title, body: payload.body }), 201);
        }
        if (method === "PATCH" && url.endsWith("/repos/acme/widget/issues/10")) {
          const payload = JSON.parse(String(init?.body));
          return makeJsonResponse(apiIssueFixture({ number: 10, title: payload.title ?? "Updated", state: payload.state ?? "open" }));
        }
        if (method === "POST" && url.endsWith("/repos/acme/widget/issues/10/comments")) {
          return makeJsonResponse({ id: 777 }, 201);
        }
        return makeJsonResponse({}, 500);
      }) as unknown as typeof fetch;

      const transport: GitHubTransport = new GhCliTransport({
        repo: "acme/widget",
        execGh,
        fetchFn,
      });

      const listed = await transport.listIssues({ labels: ["bug"] });
      expect(listed).toHaveLength(1);
      expect(listed[0].issueNumber).toBe(1);

      const missing = await transport.getIssue(999);
      expect(missing).toEqual({ issueNumber: null });

      const found = await transport.getIssue(1);
      expect(found.issueNumber).toBe(1);

      const created = await transport.createIssue({ title: "New Task", body: "Do it", labels: ["plan-taskos"] });
      expect(created.issueNumber).toBe(10);

      const updated = await transport.updateIssue(10, { title: "Edited Task", state: "closed" });
      expect(updated.state).toBe("closed");

      await expect(transport.addComment(10, "Verified")).resolves.toBeUndefined();
    });

    it("follows Link rel=next pagination across pages", async () => {
      const execGh: GhExecFn = vi.fn(async () => ({
        stdout: "gho_page_token_12345678901234567890",
        stderr: "",
        exitCode: 0,
      }));
      const fetchFn = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (!url.includes("page=2")) {
          return makeJsonResponse([apiIssueFixture({ number: 1 })], 200, {
            link: '<https://api.github.com/issues?page=2>; rel="next"',
          });
        }
        return makeJsonResponse([apiIssueFixture({ number: 2 })], 200);
      }) as unknown as typeof fetch;

      const transport = new GhCliTransport({ execGh, fetchFn });
      const res = await transport.listAssignedIssues({ account: "alice" });
      expect(res.pagesFetched).toBe(2);
      expect(res.issues.map((i) => i.issueNumber)).toEqual([1, 2]);
    });
  });

  describe("rate-limit header handling and backoff", () => {
    it("backs off using Retry-After on HTTP 429 and retries cleanly", async () => {
      const sleeps: number[] = [];
      let callCount = 0;
      const execGh: GhExecFn = vi.fn(async () => ({
        stdout: "gho_rl_token_12345678901234567890",
        stderr: "",
        exitCode: 0,
      }));
      const fetchFn = vi.fn(async () => {
        callCount++;
        if (callCount === 1) {
          return makeJsonResponse({ message: "Too Many Requests" }, 429, {
            "retry-after": "3",
          });
        }
        return makeJsonResponse([apiIssueFixture({ number: 7 })], 200, {
          "x-ratelimit-limit": "5000",
          "x-ratelimit-remaining": "4998",
          "x-ratelimit-reset": "1800000500",
        });
      }) as unknown as typeof fetch;

      const transport = new GhCliTransport({
        execGh,
        fetchFn,
        sleepFn: async (ms) => {
          sleeps.push(ms);
        },
        nowFn: () => 1_700_000_000_000,
      });

      const res = await transport.listAssignedIssues({ account: "alice" });
      expect(sleeps).toEqual([3000]);
      expect(res.issues.map((i) => i.issueNumber)).toEqual([7]);
      expect(res.rateLimit?.remaining).toBe(4998);
    });

    it("backs off until x-ratelimit-reset on 403 primary rate-limit and handles preemptive wait", async () => {
      const sleeps: number[] = [];
      let nowMs = 1_700_000_000_000;
      let attempt = 0;
      const resetEpochSec = 1_700_000_005; // 5s in the future

      const execGh: GhExecFn = vi.fn(async () => ({
        stdout: "gho_rl2_token_12345678901234567890",
        stderr: "",
        exitCode: 0,
      }));
      const fetchFn = vi.fn(async () => {
        attempt++;
        if (attempt === 1) {
          return makeJsonResponse({ message: "API rate limit exceeded" }, 403, {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(resetEpochSec),
          });
        }
        // Second call returns 200 with remaining: 0 so a third call triggers preemptive wait
        return makeJsonResponse([apiIssueFixture({ number: 8 })], 200, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(resetEpochSec + 4),
        });
      }) as unknown as typeof fetch;

      const transport = new GhCliTransport({
        execGh,
        fetchFn,
        sleepFn: async (ms) => {
          sleeps.push(ms);
          nowMs += ms;
        },
        nowFn: () => nowMs,
      });

      const first = await transport.listAssignedIssues({ account: "alice" });
      expect(first.issues).toHaveLength(1);
      expect(sleeps[0]).toBe(5000);

      // Next request while remaining === 0 waits preemptively until resetEpochSec + 4 (4000ms)
      await transport.listAssignedIssues({ account: "alice" });
      expect(sleeps[1]).toBe(4000);
    });
  });

  describe("issue-mapper: URN, dedupe key, and cross-account merge", () => {
    it("formats stable URN and dedupe key", () => {
      expect(buildGitHubIssueUrn("acme", "widget", 42)).toBe("urn:mw:work:acme/widget:github:42");
      expect(parseGitHubIssueUrn("urn:mw:work:acme/widget:github:42")).toEqual({
        owner: "acme",
        repo: "widget",
        issueNumber: 42,
      });
      expect(buildIssueDedupeKey("alice", "acme", "widget", 42)).toBe("alice:acme/widget#42");
    });

    it("deduplicates same-account snapshots and merges cross-account duplicates", () => {
      const aOld = mapRawIssue(
        apiIssueFixture({
          number: 42,
          title: "Old Title",
          updated_at: "2026-12-01T10:00:00Z",
          labels: [{ name: "bug" }],
          assignees: [{ login: "alice" }],
        }),
        "alice"
      );
      const aNew = mapRawIssue(
        apiIssueFixture({
          number: 42,
          title: "Same Account Fresher",
          updated_at: "2026-12-01T11:00:00Z",
          labels: [{ name: "bug" }],
          assignees: [{ login: "alice" }],
        }),
        "alice"
      );
      const bFresh = mapRawIssue(
        apiIssueFixture({
          number: 42,
          title: "Cross Account Freshest",
          updated_at: "2026-12-01T12:30:00Z",
          labels: [{ name: "priority:high" }],
          assignee: { login: "bob" },
          assignees: [{ login: "bob" }],
        }),
        "bob"
      );

      const merged = mergeIssuesAcrossAccounts([aOld, aNew, bFresh]);
      expect(merged).toHaveLength(1);
      expect(merged[0].urn).toBe("urn:mw:work:acme/widget:github:42");
      expect(merged[0].title).toBe("Cross Account Freshest");
      expect(merged[0].accounts).toEqual(["alice", "bob"]);
      expect(merged[0].dedupeKeys).toEqual(["alice:acme/widget#42", "bob:acme/widget#42"]);
      expect(merged[0].assignees).toEqual(["alice", "bob"]);
      expect(merged[0].labels).toEqual(["bug", "priority:high"]);

      const task = mapMergedIssueToPlanTaskIR(merged[0]);
      expect(task.urn).toBe("urn:mw:work:acme/widget:github:42");
      expect(task.projections.github_issue_number).toBe(42);
      expect(task.lifecycle.status).toBe("backlog");
    });
  });

  describe("IssuePoller: incremental since cursor, multi-account isolation, and report-only policy", () => {
    it("tracks incremental per-account `since` cursor across poll cycles", async () => {
      const requestedSinces: Array<{ account: string; since?: string }> = [];
      let cycle = 0;

      const execGh: GhExecFn = vi.fn(async (args) => {
        if (args[1] === "status") return { stdout: MULTI_ACCOUNT_GH_STATUS, stderr: "", exitCode: 0 };
        const user = args[args.indexOf("--user") + 1];
        return { stdout: `gho_${user}_12345678901234567890`, stderr: "", exitCode: 0 };
      });

      const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        const auth = new Headers(init?.headers).get("authorization") ?? "";
        const account = auth.includes("alice") ? "alice" : "bob";
        const since = url.searchParams.get("since") ?? undefined;
        requestedSinces.push({ account, since });

        if (cycle === 1) {
          if (account === "alice") {
            return makeJsonResponse([
              apiIssueFixture({ number: 11, updated_at: "2026-12-01T15:00:00Z" }),
            ]);
          }
          return makeJsonResponse([
            apiIssueFixture({ number: 12, updated_at: "2026-12-01T16:30:00Z", assignee: { login: "bob" }, assignees: [{ login: "bob" }] }),
          ]);
        }
        return makeJsonResponse([]);
      }) as unknown as typeof fetch;

      const transport = new GhCliTransport({ execGh, fetchFn });
      const cursorStore = new InMemoryPollCursorStore();
      const poller = new IssuePoller({
        transport,
        cursorStore,
        nowFn: () => new Date("2026-12-01T17:00:00Z"),
      });

      cycle = 1;
      const first = await poller.poll();
      expect(requestedSinces).toEqual([
        { account: "alice", since: undefined },
        { account: "bob", since: undefined },
      ]);
      expect(first.cursors).toEqual({
        alice: "2026-12-01T15:00:00Z",
        bob: "2026-12-01T16:30:00Z",
      });
      expect(first.issues).toHaveLength(2);

      cycle = 2;
      const second = await poller.poll();
      expect(requestedSinces.slice(2)).toEqual([
        { account: "alice", since: "2026-12-01T15:00:00Z" },
        { account: "bob", since: "2026-12-01T16:30:00Z" },
      ]);
      expect(second.issues).toHaveLength(0);
      expect(second.cursors).toEqual(first.cursors);
    });

    it("isolates per-account poll failures without aborting healthy accounts", async () => {
      const execGh: GhExecFn = vi.fn(async (args) => {
        if (args[1] === "status") return { stdout: MULTI_ACCOUNT_GH_STATUS, stderr: "", exitCode: 0 };
        const user = args[args.indexOf("--user") + 1];
        if (user === "bob") return { stdout: "", stderr: "no token for bob", exitCode: 1 };
        return { stdout: "gho_alice_ok_12345678901234567890", stderr: "", exitCode: 0 };
      });
      const fetchFn = vi.fn(async () =>
        makeJsonResponse([apiIssueFixture({ number: 5 })])
      ) as unknown as typeof fetch;

      const transport = new GhCliTransport({ execGh, fetchFn });
      const poller = new IssuePoller({ transport });
      const res = await poller.poll();

      expect(res.accountsPolled).toEqual(["alice"]);
      expect(res.issues.map((i) => i.issueNumber)).toEqual([5]);
      expect(res.errors).toHaveLength(1);
      expect(res.errors[0].account).toBe("bob");
    });

    it("enforces `report-only` auto-close policy: flags drift without calling updateIssue/PATCH", async () => {
      const patchCalls: string[] = [];
      const execGh: GhExecFn = vi.fn(async (args) => {
        if (args[1] === "status") {
          return {
            stdout: "github.com\n  ✓ Logged in to github.com account alice (keyring)\n",
            stderr: "",
            exitCode: 0,
          };
        }
        return { stdout: "gho_alice_ro_12345678901234567890", stderr: "", exitCode: 0 };
      });

      const fetchFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.method && init.method !== "GET") {
          patchCalls.push(`${init.method} ${String(_input)}`);
        }
        return makeJsonResponse([
          apiIssueFixture({ number: 100, title: "Still Open Remotely", state: "open" }),
          apiIssueFixture({ number: 101, title: "New Title Remote", state: "open" }),
        ]);
      }) as unknown as typeof fetch;

      const transport = new GhCliTransport({ execGh, fetchFn });
      const poller = new IssuePoller({ transport, autoClosePolicy: "report-only" });

      const result = await poller.poll({
        knownTasks: [
          // Local done, remote still open -> local-done-remote-open
          { urn: "urn:mw:work:acme/widget:github:100", status: "done", title: "Still Open Remotely" },
          // Title mismatch
          { urn: "urn:mw:work:acme/widget:github:101", status: "in_progress", title: "Old Local Title" },
          // Open locally, missing from full open poll -> missing-from-assigned-open
          { urn: "urn:mw:work:acme/widget:github:102", status: "todo", title: "Closed/Unassigned Remotely" },
        ],
      });

      expect(result.autoClosePolicy).toBe("report-only");
      expect(patchCalls).toEqual([]);
      expect(result.drifts).toHaveLength(3);
      expect(result.drifts.every((d) => d.autoClosed === false && d.policy === "report-only")).toBe(true);
      expect(result.drifts.map((d) => d.kind)).toEqual([
        "local-done-remote-open",
        "title-mismatch",
        "missing-from-assigned-open",
      ]);

      // Incremental poll should NOT flag missing-from-assigned-open
      const incrementalDrifts = evaluateAutoCloseDrift({
        polledIssues: result.issues,
        knownTasks: [
          { urn: "urn:mw:work:acme/widget:github:102", status: "todo" },
        ],
        isIncremental: true,
        policy: "report-only",
      });
      expect(incrementalDrifts).toEqual([]);

      // Closed issue returned in poll vs open local task -> remote-closed-local-open
      const closedIssue = mapRawIssue(apiIssueFixture({ number: 200, state: "closed" }), "alice");
      const closedDrifts = evaluateAutoCloseDrift({
        polledIssues: [{ ...closedIssue, dedupeKeys: [closedIssue.dedupeKey], accounts: ["alice"] }],
        knownTasks: [{ urn: "urn:mw:work:acme/widget:github:200", status: "in_progress" }],
        isIncremental: false,
      });
      expect(closedDrifts).toHaveLength(1);
      expect(closedDrifts[0].kind).toBe("remote-closed-local-open");
      expect(closedDrifts[0].autoClosed).toBe(false);
    });
  });
});
