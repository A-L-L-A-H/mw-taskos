import { readFile } from "node:fs/promises";
import { sep as pathSep } from "node:path";

export function toPosix(path: string): string {
  return path.replaceAll(pathSep, "/");
}

export function _stripPrefix(path: string, prefix: string): string {
  const posixPath = toPosix(path);
  const posixPrefix = toPosix(prefix);
  if (posixPath.startsWith(posixPrefix)) {
    return posixPath.slice(posixPrefix.length).replace(/^\/+/, "");
  }
  return posixPath;
}

export async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

export async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}
