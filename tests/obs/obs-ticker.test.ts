import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const source = readFileSync(join(root, "ui/src/components/views/LiveTicker.tsx"), "utf8");
const styles = readFileSync(join(root, "ui/src/styles/live-ticker.css"), "utf8");

describe("LiveTicker", () => {
  it("is exported as a named component", () => {
    expect(source).toContain("export function LiveTicker");
    expect(source).toContain("LiveTickerProps");
  });

  it("caps the visible events at five by default", () => {
    expect(source).toContain("DEFAULT_MAX = 5");
    expect(source).toContain("max ?? DEFAULT_MAX");
  });

  it("tags each item with its event kind", () => {
    expect(source).toContain("data-kind={event.kind}");
    expect(source).toContain('aria-label={t("legacy.liveActivity")}');
    const enCatalogue = readFileSync(join(root, "ui/src/i18n/en.ts"), "utf8");
    expect(enCatalogue).toContain('"legacy.liveActivity": "Live activity"');
  });

  it("declares the enter animation and honours reduced motion", () => {
    expect(styles).toContain("@keyframes obs-ticker-in");
    expect(styles).toContain("prefers-reduced-motion");
  });
});
