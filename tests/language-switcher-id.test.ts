/**
 * LanguageSwitcher DOM id uniqueness test.
 *
 * The switcher component is mounted twice in the shell (header + Settings).
 * A constant `id="locale-select"` would produce duplicate DOM ids and break
 * `<label htmlFor="locale-select">` associations. This test asserts the
 * component uses React's `useId()` for stable per-instance ids.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const UI_SRC = join(import.meta.dirname, "..", "ui", "src");

describe("LanguageSwitcher: DOM id uniqueness", () => {
  const src = readFileSync(join(UI_SRC, "components", "observatory-shell", "LanguageSwitcher.tsx"), "utf8");

  it("imports useId from React", () => {
    expect(src).toContain("useId");
    expect(src).toContain("from \"react\"");
  });

  it("calls useId() for the select id", () => {
    expect(src).toMatch(/const selectId = useId\(\)/);
  });

  it("binds the select id to the generated useId value", () => {
    expect(src).toContain("id={selectId}");
  });

  it("uses the same id for the label htmlFor", () => {
    expect(src).toContain("htmlFor={selectId}");
  });

  it("does NOT use a constant id", () => {
    expect(src).not.toContain('id="locale-select"');
  });
});
