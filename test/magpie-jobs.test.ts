import { afterEach, describe, expect, it } from "vitest";
import {
  callMagpieRouter,
  cancelMagpieJob,
  getMagpieJobStatus,
  listMagpieModels,
  resetMagpieJobsForTest,
  startMagpieJob,
} from "../src/swarm/magpie-jobs.js";

afterEach(() => {
  resetMagpieJobsForTest();
});

describe("Magpie Background Job Manager & Router Client", () => {
  it("tracks running -> done lifecycle and caps buffered progress entries to 50 lines", async () => {
    const started = startMagpieJob({
      label: "unit-ring-test",
      fn: async ({ log }) => {
        for (let i = 1; i <= 65; i++) {
          log(`step-${i}`);
        }
        return { ok: true, count: 65 };
      },
    });

    expect(started.job_id).toMatch(/^job-/);
    await new Promise((r) => setTimeout(r, 30));

    const status = getMagpieJobStatus(started.job_id, 50);
    expect(status.status).toBe("done");
    expect(status.result).toEqual({ ok: true, count: 65 });
    expect(status.recent_progress?.length).toBeLessThanOrEqual(50);
    expect(status.recent_progress?.at(-1)).toContain("FINISHED OK");

    const listed = getMagpieJobStatus();
    expect(listed.total).toBe(1);
    expect(listed.jobs?.[0]?.status).toBe("done");
  });

  it("records error status on thrown failure and cancels via AbortController", async () => {
    const failing = startMagpieJob({
      label: "failing-job",
      fn: async () => {
        throw new Error("boom");
      },
    });
    await new Promise((r) => setTimeout(r, 25));
    expect(getMagpieJobStatus(failing.job_id).status).toBe("error");
    expect(getMagpieJobStatus(failing.job_id).error).toBe("boom");

    let aborted = false;
    const cancellable = startMagpieJob({
      label: "cancel-job",
      fn: async ({ signal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            resolve("stopped");
          });
        }),
    });

    await Promise.resolve();
    const res = cancelMagpieJob(cancellable.job_id);
    expect(res).toEqual({ ok: true, job_id: cancellable.job_id, status: "cancelled" });
    await new Promise((r) => setTimeout(r, 20));
    expect(aborted).toBe(true);
    expect(getMagpieJobStatus(cancellable.job_id).status).toBe("cancelled");
  });

  it("targets 127.0.0.1:3425/v1 by default and honors custom baseUrl", async () => {
    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ data: [{ id: "group/never-stuck" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const models = await listMagpieModels({ fetchImpl: mockFetch });
    expect(models).toEqual({ data: [{ id: "group/never-stuck" }] });
    expect(calls[0]).toBe("http://127.0.0.1:3425/v1/models");

    await callMagpieRouter("/chat/completions", {
      method: "POST",
      baseUrl: "http://127.0.0.1:9999/v1/",
      body: JSON.stringify({ model: "group/never-stuck", messages: [] }),
      fetchImpl: mockFetch,
    });
    expect(calls[1]).toBe("http://127.0.0.1:9999/v1/chat/completions");
  });

  it("does not attach Authorization header for non-loopback baseUrl", async () => {
    let seenAuthorization: string | null = null;
    const mockFetch: typeof fetch = async (_input, init) => {
      seenAuthorization = new Headers(init?.headers).get("authorization");
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    await callMagpieRouter("/models", {
      baseUrl: "https://api.example.test/v1",
      apiKey: "should-not-leak",
      fetchImpl: mockFetch,
    });

    expect(seenAuthorization).toBeNull();
  });
});
