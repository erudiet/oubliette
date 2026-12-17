import { execFile } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileRevision } from "../packages/engine/dist/util/project.js";
import { scoreFiles } from "../packages/engine/dist/util/music-project.js";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

export const root = resolve(import.meta.dirname, "..");
export const example = join(root, "test/fixtures/pack.json");
const read = file => JSON.parse(readFileSync(file, "utf8"));

export function discover(project, music) {
  if (music) return [...scoreFiles(music.packs), ...scoreFiles(music.themes), ...scoreFiles(music.output, true)];
  return [...scoreFiles(join(project, "themes")), ...scoreFiles(join(project, "packs")), ...scoreFiles(join(project, "out/packs"), true)];
}

// Keep the first revision seen before a read. Edits during a long render must
// trigger another load, even if they happen before the player starts polling.
export function watchInput(watch, path) {
  if (!watch.has(path)) watch.set(path, revision(path));
}

function revision(path) {
  try { return fileRevision(path); } catch (error) { return error.code; }
}

export function inputsChanged(watch) {
  for (const [path, before] of watch) if (revision(path) !== before) return true;
  return false;
}

export function describe(file) {
  if (file === example) return { file, title: "The Crypt", kind: "Example" };
  let data;
  try { data = read(file); } catch { /* Leave invalid scores selectable so the user can see the error. */ }
  const kind = data?.format === "oubliette-pack" ? "Export" : data?.themes ? "Pack" : "Theme";
  return { file, kind, title: data?.pack?.title || data?.title || basename(file) };
}

// Only files named by the score can be requested by the renderer. Resolve symlinks before checking containment.
export function stems(manifest, directory, watch) {
  if (manifest.format !== "oubliette-pack" || ![1, 2, 3].includes(manifest.version) ||
      !manifest.themes?.length || !Number.isInteger(manifest.sampleRate)) throw Error("Unsupported pack manifest");
  const base = realpathSync(directory);
  const files = new Map();
  function add(file) {
    const source = resolve(base, file.path);
    if (watch && source.startsWith(base + sep)) watchInput(watch, source);
    const path = realpathSync(source);
    if (!path.startsWith(base + sep) || !path.endsWith(".wav")) throw Error("Invalid stem path");
    files.set(file.path, path);
  }
  for (const theme of manifest.themes) {
    if (!theme.states.some(s => s.name === theme.director.start)) throw Error("Missing start state");
    for (const state of theme.states) for (const layer of state.layers) {
      add(layer.file);
      if (layer.exits) add(layer.exits);
    }
    for (const cue of theme.cues) add(cue.file);
  }
  return files;
}

export async function prepare(file, { signal, progress, cwd, themeName = "", watch = new Map() } = {}) {
  watchInput(watch, file);
  const data = read(file);
  if (data.format === "oubliette-pack") {
    return { manifest: data, files: stems(data, dirname(file), watch), warnings: [] };
  }
  const task = promisify(execFile)(process.env.OUBLIETTE_NODE || process.execPath,
    [join(import.meta.dirname, "prepare.mjs"), resolve(file), themeName], { signal, cwd, maxBuffer: 32 * 1024 ** 2 });
  if (progress) createInterface({ input: task.child.stderr }).on("line", progress);
  const { dependencies, error, entries, choices, ...header } = JSON.parse((await task).stdout);
  for (const [path, before] of dependencies) if (!watch.has(path)) watch.set(path, before);
  if (error) throw Error(error);
  const [entry] = entries;
  const manifest = { ...header, themes: [entry.theme] };
  return { manifest, choices, warnings: entry.warnings, files: stems(manifest, entry.directory) };
}
