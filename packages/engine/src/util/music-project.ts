import { existsSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { loadJson } from "./project.js";

export const configName = "oubliette.json";
export const defaults = {
  themes: "music/themes",
  packs: "music/packs",
  output: "assets/music",
  genres: "skills/genres",
};
export type MusicProject = typeof defaults & { dir: string };

/** The game's paths are independent of where the engine and its presets are installed. */
export function musicProject(start = process.cwd()): MusicProject | undefined {
  let dir = resolve(start);
  while (!existsSync(join(dir, configName))) {
    const parent = dirname(dir);
    if (dir === parent) return;
    dir = parent;
  }
  const file = join(dir, configName);
  const config = loadJson<Record<string, unknown>>(file);
  if (!config || typeof config !== "object" || Array.isArray(config)) throw Error(file + " must contain a JSON object");
  const paths = { ...defaults };
  for (const key of Object.keys(paths) as (keyof typeof defaults)[]) {
    const value = config[key] === undefined ? defaults[key] : config[key];
    if (typeof value !== "string" || !value.trim() || isAbsolute(value)) throw Error(file + " needs a relative directory for " + key);
    paths[key] = resolve(dir, value);
    const rel = relative(dir, paths[key]);
    if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
      throw Error(key + " must be a directory inside " + dir);
    }
  }
  return { dir, ...paths };
}

export function scoreFiles(dir: string, manifests = false): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile() && (manifests ? f.name === "manifest.json" : f.name.endsWith(".json")))
    .map(f => join(f.parentPath, f.name)).sort();
}
