/**
 * i18n source contracts.
 *
 * The UI bundle is compiled by its own tsconfig (bundler resolution + DOM lib),
 * so the root typecheck project cannot import React/DOM modules. Like other
 * `obs-*` suites in this repo, we assert on UI source instead of importing it.
 *
 * What these guard:
 *  - Every message key in the English catalogue exists in the Indonesian one.
 *  - No empty message bodies.
 *  - `{placeholder}` tokens match across locales.
 *  - The provider is mounted at the app root and the switcher is reachable.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const UI_SRC = join(import.meta.dirname, "..", "ui", "src");
const I18N_DIR = join(UI_SRC, "i18n");

function read(relative: string): string {
  return readFileSync(join(UI_SRC, relative), "utf8");
}

/** Extract `"key": "value"` pairs from a catalogue module. */
function parseCatalogue(source: string): Map<string, string> {
  const entries = new Map<string, string>();
  const pattern = /"([\w.]+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  for (const match of source.matchAll(pattern)) {
    entries.set(match[1]!, match[2]!);
  }
  return entries;
}

const PLACEHOLDER = /\{(\w+)\}/g;

function placeholders(template: string): string[] {
  return [...template.matchAll(PLACEHOLDER)].map((m) => m[1]!).sort();
}

const en = parseCatalogue(readFileSync(join(I18N_DIR, "en.ts"), "utf8"));
const id = parseCatalogue(readFileSync(join(I18N_DIR, "id.ts"), "utf8"));

describe("i18n catalogues", () => {
  it("parses a substantial number of keys from both locales", () => {
    expect(en.size).toBeGreaterThan(50);
    expect(id.size).toBeGreaterThan(50);
  });

  it("exposes the same key set in every locale", () => {
    expect([...id.keys()].sort()).toEqual([...en.keys()].sort());
  });

  it("has no empty message bodies", () => {
    for (const [key, value] of en) {
      expect(value.trim().length, `en:${key}`).toBeGreaterThan(0);
    }
    for (const [key, value] of id) {
      expect(value.trim().length, `id:${key}`).toBeGreaterThan(0);
    }
  });

  it("keeps interpolation placeholders aligned between locales", () => {
    for (const [key, value] of en) {
      expect(placeholders(id.get(key) ?? ""), `id:${key}`).toEqual(placeholders(value));
    }
  });
});

function collectUiSources(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "i18n") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectUiSources(path));
    } else if (/\.tsx?$/.test(entry.name)) {
      files.push(path);
    }
  }
  return files;
}

describe("i18n coverage", () => {
  it("has no hardcoded multi-word copy in JSX text or user-facing props", () => {
    // All 165 legacy literals (171 occurrences) were migrated into the catalogues.
    // A token-only Indonesian check was tried first and proved too narrow (phrases
    // like "Semua Akun" and "Expose Port" slipped through), so this now covers both
    // languages and every user-facing string prop.
    const LEGACY_BASELINE = 0;
    const word = "[A-Za-z][A-Za-z0-9&'.()-]*";
    const prosePatterns = [
      new RegExp(">\\s*([A-Z][A-Za-z]*(?:\\s+" + word + "){1,})\\s*<", "g"),
      new RegExp("\\b(?:title|description|placeholder|aria-label|label|alt|hint|subtitle)=\"([A-Z][A-Za-z]*(?:\\s+" + word + "){1,}[^\"]*)\"", "g"),
    ];
    let count = 0;
    for (const file of collectUiSources(UI_SRC)) {
      if (!file.endsWith(".tsx")) continue;
      const source = readFileSync(file, "utf8");
      const hits = new Set<string>();
      for (const pattern of prosePatterns) {
        for (const match of source.matchAll(pattern)) hits.add(match[1]!.trim());
      }
      count += hits.size;
    }
    expect(count, "move hardcoded UI copy into the catalogues")
      .toBeLessThanOrEqual(LEGACY_BASELINE);
  });
});

describe("i18n wiring", () => {
  it("mounts the provider at the application root", () => {
    const main = read("main.tsx");
    expect(main).toContain("<I18nProvider>");
    expect(main).toContain("</I18nProvider>");
  });

  it("exposes a language switcher in the shell header and settings", () => {
    expect(read("components/observatory-shell/HeaderControls.tsx")).toContain("LanguageSwitcher");
    expect(read("components/views/SettingsView.tsx")).toContain("LanguageSwitcher");
  });

  it("persists the locale and reflects it on <html lang>", () => {
    const runtime = readFileSync(join(I18N_DIR, "runtime.ts"), "utf8");
    expect(runtime).toContain("mw-obs-locale");
    expect(runtime).toContain("documentElement.lang");
  });

  it("falls back to English before surfacing a raw key", () => {
    const runtime = readFileSync(join(I18N_DIR, "runtime.ts"), "utf8");
    expect(runtime).toContain("catalogue[key] ?? en[key] ?? key");
  });
});
