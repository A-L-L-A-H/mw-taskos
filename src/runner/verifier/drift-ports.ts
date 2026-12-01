/**
 * Drift Port Checks — manifest port duplication and port references in source.
 */

import { join, extname } from "node:path";
import { readFile, stat, readdir } from "node:fs/promises";
import type { VerifierCheck } from "./types.js";

export async function checkPorts(manifest: any): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const portMap: Record<number, string[]> = {};

  for (const entry of manifest.repositories) {
    const port = entry.port;
    if (port !== null && port !== undefined) {
      (portMap[port] ??= []).push(entry.name);
    }
  }

  for (const [port, names] of Object.entries(portMap)) {
    if (names.length > 1) {
      checks.push({
        name: "workspace:duplicate-port",
        ok: false,
        detail: `port ${port} used by ${names.join(", ")}`,
        severity: "error",
      });
    }
  }

  return checks;
}

export async function checkPortReference(
  repoRoot: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const repoPath = join(repoRoot, name);
  const port = entry.port;

  if (
    port !== null &&
    port !== undefined &&
    name in (await import("./types.js")).PORT_SOURCES
  ) {
    const portSources = (await import("./types.js")).PORT_SOURCES[name];
    let found = false;

    for (const target of portSources) {
      const targetPath = join(repoPath, target);
      try {
        const statResult = await stat(targetPath);
        const haystacks: string[] = [];

        if (statResult.isFile()) {
          haystacks.push(await readFile(targetPath, "utf8"));
        } else if (statResult.isDirectory()) {
          const files = await readdir(targetPath, { recursive: true });
          for (const f of files) {
            const fp = join(targetPath, f);
            const st = await stat(fp);
            if (
              st.isFile() &&
              [".go", ".rs", ".ts", ".py", ".md", ".toml", ".json"].includes(
                extname(fp)
              ) &&
              !f.includes("node_modules") &&
              !f.includes("target") &&
              !f.includes("dist")
            ) {
              try {
                haystacks.push(await readFile(fp, "utf8"));
              } catch {
                // ignore
              }
            }
          }
        }

        if (haystacks.some((h) => new RegExp(`\\b${port}\\b`).test(h))) {
          found = true;
          break;
        }
      } catch {
        // ignore
      }
    }

    checks.push({
      name: `${name}:port`,
      ok: found,
      detail: found ? `port ${port} found` : `manifest port ${port} not found in ${portSources.join(", ")}`,
      severity: found ? "info" : "error",
      repo: name,
    });
  }

  return checks;
}