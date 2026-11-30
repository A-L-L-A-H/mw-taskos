import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const UI_SRC = join(import.meta.dirname, "..", "ui", "src");
const EXTENSIONS = [".ts", ".tsx", ".css"];

function walk(directory: string, files: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(full, files);
    } else if (EXTENSIONS.some((extension) => entry.name.endsWith(extension))) {
      files.push(full);
    }
  }
  return files;
}

let cached: string | null = null;

/**
 * Every `.ts`, `.tsx` and `.css` file under `ui/src`, concatenated.
 *
 * Source-contract assertions should look for a symbol anywhere in the UI rather
 * than in one named file: views in this codebase get split into subdirectories
 * regularly, and a test pinned to a single path fails on every split even though
 * the behaviour is untouched.
 */
export function uiSource(): string {
  if (cached === null) {
    cached = walk(UI_SRC)
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
  }
  return cached;
}
