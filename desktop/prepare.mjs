// Run in Node so synthesis, cache checks and file writes never block Electron.
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  DEFAULT_CEILING, DEFAULT_LOUDNESS_TARGET, DEFAULT_SAMPLE_RATE, MANIFEST_FORMAT, MANIFEST_VERSION,
  Project, loadJson, musicProject, prewarmer, renderTheme, resolveProjectRoot, validatePack,
} from "../packages/engine/dist/index.js";
import { writePreviewTheme } from "../packages/engine/dist/adaptive/export.js";
import { contentDigest, rendererFingerprint } from "../packages/engine/dist/render/cache.js";
import { patchDependencies } from "../packages/engine/dist/render/segment.js";
import { stems, watchInput } from "./library.mjs";

const progress = message => console.error(message);
const dependencies = new Map();
const observe = path => watchInput(dependencies, path);

function stamp(manifest, directory) {
  return [...stems(manifest, directory)].map(([name, path]) => {
    const { size, mtimeMs } = statSync(path);
    return [name, size, mtimeMs];
  });
}

function prepareTheme(project, path, theme, settings) {
  const { sampleRate, target, ceiling } = settings;
  const header = { format: MANIFEST_FORMAT, version: MANIFEST_VERSION, sampleRate };
  const instruments = theme.tracks.map(track => patchDependencies(
    project.presets.resolve(track.instrument, { controls: track.controls }), project.root, observe,
  ));
  // Keep the score's ordering. State and layer order are visible in the player.
  const key = contentDigest([1, rendererFingerprint(), JSON.stringify(theme), settings, instruments]);
  const slot = join(project.workDir, ".cache", "previews", contentDigest(path));
  const index = join(slot, "preview.json");
  let previous;
  try {
    const saved = loadJson(index);
    if (/^audio-[a-zA-Z0-9]{6}$/.test(saved.generation)) {
      previous = join(slot, saved.generation);
      if (saved.key === key) {
        const files = stamp({ ...header, themes: [saved.theme] }, previous);
        if (JSON.stringify(files) === JSON.stringify(saved.files)) {
          progress(`Using cached audio · ${theme.name}`);
          return { directory: previous, theme: saved.theme, warnings: saved.warnings };
        }
      }
    }
  } catch { /* Missing or incomplete playback data is rebuilt from the score. */ }

  const warnings = [];
  const warm = prewarmer(project.root, project.cacheDir, sampleRate, progress, true);
  const rendered = renderTheme({
    theme, sampleRate, projectRoot: project.root, presets: project.presets, cacheDir: project.cacheDir, warnings, progress,
  }, { target, ceiling, exits: true, prewarm: jobs => warm(theme, jobs) });
  warnings.push(...rendered.notes.map(note => `${theme.name}: ${note}`));

  // Publish only after every WAV is complete. A failed rebuild leaves the previous entry usable.
  mkdirSync(slot, { recursive: true });
  const directory = mkdtempSync(join(slot, "audio-"));
  try {
    const entry = writePreviewTheme(directory, rendered, progress);
    const files = stamp({ ...header, themes: [entry] }, directory);
    const temporary = join(directory, "preview.json");
    writeFileSync(temporary, JSON.stringify({ key, generation: basename(directory), theme: entry, files, warnings }));
    renameSync(temporary, index);
    if (previous) {
      try { rmSync(previous, { recursive: true, force: true }); } catch { /* May still be open. */ }
    }
    return { directory, theme: entry, warnings };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

function prepare(file, requested) {
  const root = resolveProjectRoot({ env: process.env.OUBLIETTE_ROOT, moduleUrl: import.meta.url });
  const music = musicProject();
  const project = new Project(root, music, music?.dir ?? process.cwd());
  project.presets.onRead = observe;
  observe(file);
  const data = loadJson(file);
  const pack = Array.isArray(data.themes) ? data : { name: "preview", title: "Preview", themes: [file] };
  const sources = [];
  const errors = validatePack(pack, rel => {
    const path = resolve(dirname(file), rel);
    observe(path);
    const theme = path === file ? data : loadJson(path);
    sources.push({ path, theme });
    return theme;
  }, project.presets).filter(issue => issue.level === "error");
  if (errors.length) throw Error(errors.map(e => `${e.path}: ${e.message}`).join("\n"));
  const settings = {
    sampleRate: pack.sampleRate ?? DEFAULT_SAMPLE_RATE,
    target: pack.loudness?.target ?? DEFAULT_LOUDNESS_TARGET,
    ceiling: pack.loudness?.ceiling ?? DEFAULT_CEILING,
  };
  // The selector needs the other titles, but their stems can wait until the listener switches.
  const choices = sources.map(({ theme }) => ({ name: theme.name, title: theme.title }));
  const { path, theme } = sources.find(item => item.theme.name === requested) ?? sources[0];
  progress(`Checking audio · ${theme.name}`);
  const entry = prepareTheme(project, path, theme, settings);
  return { format: MANIFEST_FORMAT, version: MANIFEST_VERSION, sampleRate: settings.sampleRate, choices, entries: [entry] };
}

try {
  const result = prepare(process.argv[2], process.argv[3]);
  console.log(JSON.stringify({ ...result, dependencies: [...dependencies] }));
} catch (error) {
  console.log(JSON.stringify({ error: error.message, dependencies: [...dependencies] }));
}
