import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Detect in-place edits and atomic replacements, including copies that preserve mtime. */
export function fileRevision(path: string): string {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat) return "missing";
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

/** Does this directory look like an Oubliette checkout? */
export function isProjectRoot(dir: string): boolean {
  return existsSync(resolve(dir, "presets"))
    && existsSync(resolve(dir, "skills"))
    && existsSync(resolve(dir, "package.json"));
}

/** Walks up from `from` looking for the repo root. */
export function findProjectRoot(from: string): string {
  let dir = resolve(from);
  for (let i = 0; i < 12; i++) {
    if (isProjectRoot(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(from);
}

/**
 * Resolve the project root for a process that may be started from anywhere.
 *
 * Order: an explicit OUBLIETTE_ROOT that actually looks like a checkout, then the
 * directory the running code lives in (reliable for the MCP server, which is
 * spawned with an arbitrary cwd), then the cwd. Unexpanded placeholders like
 * "${workspaceFolder}" fail the isProjectRoot check and fall through rather
 * than silently pointing the server at nothing.
 */
export function resolveProjectRoot(opts: { env?: string; moduleUrl?: string; cwd?: string } = {}): string {
  const candidates: string[] = [];
  if (opts.env && !opts.env.includes("${")) candidates.push(resolve(opts.env));
  if (opts.moduleUrl) candidates.push(findProjectRoot(dirname(fileURLToPath(opts.moduleUrl))));
  candidates.push(findProjectRoot(opts.cwd ?? process.cwd()));
  for (const c of candidates) if (isProjectRoot(c)) return c;
  return candidates[candidates.length - 1];
}

/** Reads a JSON file, with the path in the error when it does not parse. */
export function loadJson<T>(path: string): T {
  const raw = readFileSync(path, "utf8");
  try {
    return JSON.parse(raw) as T;
  } catch (e) {
    throw new Error(`${path} is not valid JSON: ${(e as Error).message}`);
  }
}
