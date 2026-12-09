/**
 * Unit tests for the pure i18n runtime (`ui/src/i18n/runtime.ts`).
 *
 * Covers translation lookup, placeholder interpolation, fallback order,
 * locale validation, localStorage persistence, browser-language detection,
 * document `<html lang>` updates, and the action translator bridge.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_META,
  STORAGE_KEY,
  applyDocumentLocale,
  detectLocale,
  isLocale,
  persistLocale,
  readStoredLocale,
  setActionTranslator,
  tr,
  translate,
  type Locale,
  type MessageKey,
} from "../ui/src/i18n/runtime.js";

const g = globalThis as Record<string, unknown>;

function stubGlobal(key: string, value: unknown): () => void {
  const desc = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });
  return () => {
    if (desc) {
      Object.defineProperty(globalThis, key, desc);
    } else {
      delete g[key];
    }
  };
}

describe("i18n runtime: pure translate", () => {
  it("looks up English and Indonesian messages by key", () => {
    expect(translate("en", "app.name")).toBe("TaskOS Observatory");
    expect(translate("id", "app.name")).toBe("TaskOS Observatory");
    expect(translate("en", "header.connection.live")).toBe("Connected");
    expect(translate("id", "header.connection.live")).toBe("Tersambung");
  });

  it("interpolates {placeholder} values and preserves missing tokens", () => {
    expect(translate("en", "action.workspaceSwitchFailed", { error: "network down" }))
      .toBe("Failed to switch workspace: network down");
    expect(translate("id", "action.workspaceSwitchFailed", { error: "jaringan putus" }))
      .toBe("Gagal mengganti ruang kerja: jaringan putus");
    expect(translate("en", "action.escalated", { target: "worker-1", from: "fast", to: "standard" }))
      .toBe("Escalated worker-1 (fast->standard)");
    expect(translate("en", "action.ormDrift", { count: 42 }))
      .toBe("ORM drift detected (42 changes)");
    expect(translate("en", "action.ormDrift", {}))
      .toBe("ORM drift detected ({count} changes)");
  });

  it("falls back to English for unknown locale and to raw key when key is missing", () => {
    expect(translate("fr" as Locale, "header.connection.live")).toBe("Connected");
    expect(translate("en", "nonexistent.key" as MessageKey)).toBe("nonexistent.key");
  });
});

describe("i18n runtime: locale validation, persistence & detection", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("exposes supported locales and metadata", () => {
    expect(LOCALES).toEqual(["en", "id"]);
    expect(DEFAULT_LOCALE).toBe("en");
    for (const loc of LOCALES) {
      expect(LOCALE_META[loc].intl.length).toBeGreaterThan(0);
      expect(LOCALE_META[loc].native.length).toBeGreaterThan(0);
    }
  });

  it("validates locale codes strictly", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("id")).toBe(true);
    expect(isLocale("EN")).toBe(false);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale(null)).toBe(false);
    expect(isLocale(123)).toBe(false);
  });

  it("reads and persists locale via localStorage and prefers stored over navigator", () => {
    const store = new Map<string, string>();
    cleanups.push(stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    }));
    cleanups.push(stubGlobal("navigator", { languages: ["en-US"], language: "en-US" }));

    expect(readStoredLocale()).toBeNull();
    persistLocale("id");
    expect(store.get(STORAGE_KEY)).toBe("id");
    expect(readStoredLocale()).toBe("id");
    expect(detectLocale()).toBe("id");
  });

  it("falls back to navigator.languages when storage has no valid locale", () => {
    cleanups.push(stubGlobal("localStorage", {
      getItem: () => "invalid",
      setItem: () => {},
    }));
    cleanups.push(stubGlobal("navigator", { languages: ["ja-JP", "id-ID"], language: "ja-JP" }));

    expect(readStoredLocale()).toBeNull();
    expect(detectLocale()).toBe("id");
  });

  it("handles storage errors gracefully without throwing", () => {
    cleanups.push(stubGlobal("localStorage", {
      getItem: () => { throw new Error("SecurityError"); },
      setItem: () => { throw new Error("QuotaExceededError"); },
    }));
    cleanups.push(stubGlobal("navigator", { languages: [], language: "en-GB" }));

    expect(() => persistLocale("id")).not.toThrow();
    expect(readStoredLocale()).toBeNull();
    expect(detectLocale()).toBe("en");
  });

  it("updates document.documentElement.lang via applyDocumentLocale", () => {
    const doc = { documentElement: { lang: "" } };
    cleanups.push(stubGlobal("document", doc));

    applyDocumentLocale("id");
    expect(doc.documentElement.lang).toBe("id-ID");

    applyDocumentLocale("en");
    expect(doc.documentElement.lang).toBe("en-US");
  });
});

describe("i18n runtime: action translator bridge", () => {
  afterEach(() => {
    setActionTranslator((key, values) => translate(DEFAULT_LOCALE, key, values));
  });

  it("defaults to English and tracks the active translator set by the provider", () => {
    expect(tr("action.workspaceSwitched")).toBe("Workspace switched successfully");

    setActionTranslator((key, values) => translate("id", key, values));
    expect(tr("action.workspaceSwitched")).toBe("Ruang kerja berhasil diganti");
    expect(tr("action.cloudSyncDone", { tasks: 3, issues: 2 }))
      .toBe("Cloud Sync selesai: 3 tugas · 2 issue GitHub");
  });
});
