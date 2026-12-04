import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const projectRoot = resolve(process.cwd());
const packageJsonPath = join(projectRoot, "package.json");
let pkg;
try {
  pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
} catch (error) {
  process.stderr.write(
    `build-guard: unable to parse ${packageJsonPath}: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
}
if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg)) {
  process.stderr.write(`build-guard: ${packageJsonPath} must contain a plain JSON object\n`);
  process.exit(1);
}
const cliPath = join(projectRoot, "dist", "cli.js");
const sourcePath = join(projectRoot, "src");
const configPaths = [
  join(projectRoot, "tsconfig.json"),
  join(projectRoot, "tsconfig.check.json"),
];

function tsFiles(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) return tsFiles(entryPath);
    if (entry.isFile() && entry.name.endsWith(".ts")) return [entryPath];
    return [];
  });
}

const cliModifiedAt = existsSync(cliPath) ? statSync(cliPath).mtimeMs : 0;
const needsBuild =
  !existsSync(cliPath) ||
  [...tsFiles(sourcePath), ...configPaths].some(
    (inputPath) => statSync(inputPath).mtimeMs > cliModifiedAt
  );

if (!needsBuild) process.exit(0);

const tscPath = join(projectRoot, "node_modules", "typescript", "bin", "tsc");
const build = existsSync(tscPath)
  ? spawnSync(process.execPath, [tscPath, "-p", "tsconfig.json"], {
      cwd: projectRoot,
      stdio: "inherit",
    })
  : spawnSync("tsc", ["-p", "tsconfig.json"], {
      cwd: projectRoot,
      stdio: "inherit",
      shell: process.platform === "win32",
    });

process.exit(build.status ?? 1);
