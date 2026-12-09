/**
 * Focused coverage for WhatsApp HTTP config routes, loader fs-utils, and LiveFlow accessibility palette.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";
import { _stripPrefix, readJson, readText, toPosix } from "../src/core/loader/fs-utils.js";
import {
  getLivenessVisualSpec,
  getLiveFlowPalette,
  getTaskStatusColor,
  getTaskStatusShape,
} from "../ui/src/components/live-flow/palette.js";

describe("server/observatory-routes-whatsapp", () => {
  let root: string;
  let homeDir: string;
  let store: BrainStorageDriver;
  let prevHome: string | undefined;
  let prevUserProfile: string | undefined;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-wa-repo-"));
    homeDir = await mkdtemp(join(tmpdir(), "taskos-wa-home-"));
    prevHome = process.env.HOME;
    prevUserProfile = process.env.USERPROFILE;
    process.env.HOME = homeDir;
    process.env.USERPROFILE = homeDir;

    execSync("git init --initial-branch=main", { cwd: root, stdio: "ignore" });
    store = await openBrainStore({ dbPath: join(root, ".plan", ".brain", "taskos.sqlite"), mode: "sqlite" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    process.env.HOME = prevHome;
    process.env.USERPROFILE = prevUserProfile;
    store.close();
    await rm(root, { recursive: true, force: true }).catch(() => {});
    await rm(homeDir, { recursive: true, force: true }).catch(() => {});
  });

  it("validates phone/JID patches, persists config, and blocks unconfigured test-send", async () => {
    const srv = await startObservatoryServer({ repoRoot: root, store, port: 0 });
    const headers = {
      "content-type": "application/json",
      "x-taskos-token": srv.observatoryToken,
    };

    try {
      const initial = (await (await fetch(`${srv.url}/api/whatsapp/config`)).json()) as {
        ok: boolean;
        config: { configured: boolean };
      };
      expect(initial.ok).toBe(true);
      expect(initial.config.configured).toBe(false);

      const notConfigured = await fetch(`${srv.url}/api/whatsapp/test-send`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "hello" }),
      });
      expect(notConfigured.status).toBe(400);
      expect(((await notConfigured.json()) as { error: string }).error).toBe("WHATSAPP_NOT_CONFIGURED");

      const badPhone = await fetch(`${srv.url}/api/whatsapp/config`, {
        method: "POST",
        headers,
        body: JSON.stringify({ phoneNumber: "+62 812-bad" }),
      });
      expect(badPhone.status).toBe(400);
      expect(((await badPhone.json()) as { error: string }).error).toBe("INVALID_PHONE_NUMBER");

      const badJid = await fetch(`${srv.url}/api/whatsapp/config`, {
        method: "POST",
        headers,
        body: JSON.stringify({ targetJid: "not-a-jid" }),
      });
      expect(badJid.status).toBe(400);
      expect(((await badJid.json()) as { error: string }).error).toBe("INVALID_TARGET_JID");

      const saveOk = await fetch(`${srv.url}/api/whatsapp/config`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          enabled: true,
          phoneNumber: "6281234567890",
          targetJid: "6281234567890@s.whatsapp.net",
          authDir: join(homeDir, "wa-auth"),
        }),
      });
      expect(saveOk.status).toBe(200);
      const saved = (await saveOk.json()) as {
        ok: boolean;
        config: { enabled: boolean; phoneNumber: string; targetJid: string; configured: boolean };
      };
      expect(saved.ok).toBe(true);
      expect(saved.config.enabled).toBe(true);
      expect(saved.config.phoneNumber).toBe("6281234567890");
      expect(saved.config.configured).toBe(true);
    } finally {
      await srv.close();
    }
  });
});

describe("core/loader/fs-utils", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    while (dirs.length > 0) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  it("normalizes paths, strips prefixes, and safely reads text and JSON", async () => {
    const dir = await mkdtemp(join(tmpdir(), "taskos-fs-utils-"));
    dirs.push(dir);

    expect(toPosix(`a${sep}b${sep}c.ts`)).toBe("a/b/c.ts");
    expect(_stripPrefix(`repo${sep}src${sep}a.ts`, "repo")).toBe("src/a.ts");
    expect(_stripPrefix("other/src/a.ts", "repo")).toBe("other/src/a.ts");

    await writeFile(join(dir, "hello.txt"), "hello world", "utf8");
    await writeFile(join(dir, "good.json"), '{"ok":true}', "utf8");
    await writeFile(join(dir, "bad.json"), "{nope", "utf8");

    expect(await readText(join(dir, "hello.txt"))).toBe("hello world");
    expect(await readText(join(dir, "missing.txt"))).toBe("");
    expect(await readJson<{ ok: boolean }>(join(dir, "good.json"))).toEqual({ ok: true });
    expect(await readJson(join(dir, "bad.json"))).toBeNull();
    expect(await readJson(join(dir, "missing.json"))).toBeNull();
  });
});

describe("ui/live-flow/palette (color + shape accessibility channels)", () => {
  it("exposes distinct palettes and accessible non-color-only task & liveness specs", () => {
    const studio = getLiveFlowPalette("studio");
    const riot = getLiveFlowPalette("riot-comic");
    expect(studio.skin).toBe("studio");
    expect(riot.skin).toBe("riot-comic");
    expect(studio.background).not.toBe(riot.background);

    expect(getLivenessVisualSpec("working", "studio").hasPulses).toBe(true);
    expect(getLivenessVisualSpec("stalled", "studio").shape).toBe("warning-triangle");
    expect(getLivenessVisualSpec("zombie", "riot-comic").assertiveAlert).toBe(true);
    expect(getLivenessVisualSpec("dead", "studio").hasEcgFlatline).toBe(true);
    expect(getLivenessVisualSpec("idle", "studio").group).toBe("healthy");

    expect(getTaskStatusShape("done", false)).toBe("check");
    expect(getTaskStatusShape("in_progress", false)).toBe("gear");
    expect(getTaskStatusShape("blocked", false)).toBe("octagon");
    expect(getTaskStatusShape("skipped", false)).toBe("dash");
    expect(getTaskStatusShape("todo", true)).toBe("bolt");
    expect(getTaskStatusShape("todo", false)).toBe("dot");

    expect(getTaskStatusColor("completed", false, studio)).toBe(studio.statusDone);
    expect(getTaskStatusColor("active", false, studio)).toBe(studio.statusActive);
    expect(getTaskStatusColor("failed", false, studio)).toBe(studio.statusBlocked);
    expect(getTaskStatusColor("cancelled", false, studio)).toBe(studio.statusSkipped);
    expect(getTaskStatusColor("todo", true, studio)).toBe(studio.statusReady);
    expect(getTaskStatusColor("todo", false, studio)).toBe(studio.statusBacklog);
  });
});
