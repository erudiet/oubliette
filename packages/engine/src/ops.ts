/**
 * The operations the CLI and the MCP server expose, in one place. Each takes
 * plain arguments and returns a JSON-serialisable result; the front ends only
 * parse arguments and format output.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { analyzeBuffer, spectrogramPng, type AudioMetrics } from "./analysis/analyze.js";
import { themeDensity, type StateDensity } from "./analysis/density.js";
import { auditTheme, type AuditReport } from "./adaptive/audit.js";
import { exportPack, type ExportResult } from "./adaptive/export.js";
import { peakOf, renderTheme, scale } from "./adaptive/render-theme.js";
import { DEFAULT_CEILING, DEFAULT_LOUDNESS_TARGET, DEFAULT_SAMPLE_RATE } from "./adaptive/theme.js";
import { validatePack, validateTheme, type ValidationIssue } from "./adaptive/validate.js";
import { linToDb, makeBuffer, type StereoBuffer } from "./dsp.js";
import { PresetLibrary, type PresetInfo } from "./presets/library.js";
import type { Pack, Theme } from "./types/index.js";
import { scoreFiles, type MusicProject } from "./util/music-project.js";
import { loadJson } from "./util/project.js";
import { prewarmer } from "./render/prewarm.js";
import { decodeWav, encodeWav } from "./util/wav.js";

export class Project {
  readonly presets: PresetLibrary;
  constructor(readonly root: string, readonly music?: MusicProject, readonly workspace = music?.dir ?? root) {
    this.presets = new PresetLibrary(join(root, "presets"), root);
  }
  get workDir(): string { return this.music ? join(this.music.dir, ".oubliette") : this.workspace; }
  get cacheDir(): string { return join(this.workDir, ".cache", "stems"); }
  out(...parts: string[]): string { return join(this.workDir, "out", ...parts); }
}

const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

function isPack(x: unknown): x is Pack {
  return !!x && typeof x === "object" && Array.isArray((x as Pack).themes);
}

function errorsOf(issues: ValidationIssue[]): ValidationIssue[] {
  return issues.filter((i) => i.level === "error");
}

/* ---------------------------------- validate --------------------------------- */

export interface ValidateResult {
  file: string;
  kind: "theme" | "pack";
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export function validateFile(p: Project, file: string): ValidateResult {
  const path = resolve(file);
  const data = loadJson<unknown>(path);
  const issues = isPack(data)
    ? validatePack(data, (rel) => loadJson(resolve(dirname(path), rel)), p.presets)
    : validateTheme(data, p.presets);
  return {
    file: path,
    kind: isPack(data) ? "pack" : "theme",
    ok: !errorsOf(issues).length,
    errors: errorsOf(issues),
    warnings: issues.filter((i) => i.level === "warning"),
  };
}

function loadValidTheme(p: Project, file: string, sampleRate: number): Theme {
  const theme = loadJson<Theme>(resolve(file));
  const errors = errorsOf(validateTheme(theme, p.presets, { sampleRate }));
  if (errors.length) {
    throw new Error(`${file} has ${errors.length} error(s):\n` + errors.map((e) => `  ${e.path}: ${e.message}`).join("\n"));
  }
  return theme;
}

/* ----------------------------------- render ---------------------------------- */

export interface RenderOptions {
  out?: string;
  /** state and cue names; default all */
  only?: string[];
  spectrogram?: boolean;
  cache?: boolean;
  target?: number;
  sampleRate?: number;
}

export interface RenderResult {
  outDir: string;
  states: {
    name: string; loop: boolean; preview: string; seconds: number; lufs: number | null; peakDb: number | null;
    gainDb: number | null; layers: { name: string; file: string; lufs: number | null }[]; spectrogram?: string;
  }[];
  cues: { name: string; file: string; lufs: number | null; peakDb: number | null }[];
  warnings: string[];
  notes: string[];
  renderedTracks: number;
  cachedTracks: number;
}

/** A loop played twice and then out through its tail, so the seam is heard. */
function preview(buf: StereoBuffer, length: number, loop: boolean): StereoBuffer {
  if (!loop) return buf;
  const tail = buf.length - length;
  const out = makeBuffer(2 * length + tail, buf.sampleRate);
  out.left.set(buf.left.subarray(0, length), 0);
  out.right.set(buf.right.subarray(0, length), 0);
  out.left.set(buf.left, length);
  out.right.set(buf.right, length);
  return out;
}

export function renderThemeFile(p: Project, file: string, opts: RenderOptions = {}): RenderResult {
  const sampleRate = opts.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const theme = loadValidTheme(p, file, sampleRate);
  const outDir = resolve(opts.out ?? p.out("render", theme.name));
  mkdirSync(outDir, { recursive: true });
  const warnings: string[] = [];
  const rt = renderTheme(
    { theme, presets: p.presets, projectRoot: p.root, sampleRate, warnings, cacheDir: opts.cache === false ? undefined : p.cacheDir },
    {
      target: opts.target ?? DEFAULT_LOUDNESS_TARGET, ceiling: DEFAULT_CEILING, only: opts.only,
      prewarm: opts.cache === false ? undefined : (jobs) => prewarmer(p.root, p.cacheDir, sampleRate)(theme, jobs),
    },
  );
  const states = rt.states.map((s) => {
    const dir = join(outDir, "stems", s.name);
    mkdirSync(dir, { recursive: true });
    const layers = s.layers.map((l) => {
      const f = join(dir, `${l.name}.wav`);
      const buf = scale(l.buffer, s.gainDb);
      writeFileSync(f, encodeWav(buf, 16, { loop: s.loop ? [0, s.length] : undefined }));
      const m = analyzeBuffer(s.loop ? { ...buf, length: s.length, left: buf.left.subarray(0, s.length), right: buf.right.subarray(0, s.length) } : buf);
      return { name: l.name, file: relative(outDir, f), lufs: r2(m.lufs) };
    });
    const pv = preview(scale(s.full, s.gainDb), s.length, s.loop);
    const pf = join(outDir, `${s.name}.wav`);
    writeFileSync(pf, encodeWav(pv, 16));
    let spectrogram: string | undefined;
    if (opts.spectrogram) {
      spectrogram = `${s.name}.png`;
      writeFileSync(join(outDir, spectrogram), spectrogramPng(pv));
    }
    return {
      name: s.name, loop: s.loop, preview: `${s.name}.wav`, seconds: r2(pv.length / sampleRate)!,
      lufs: r2(s.lufs), peakDb: r2(s.peakDb), gainDb: r2(s.gainDb), layers, spectrogram,
    };
  });
  const cues = rt.cues.map((c) => {
    mkdirSync(join(outDir, "cues"), { recursive: true });
    const f = join(outDir, "cues", `${c.name}.wav`);
    writeFileSync(f, encodeWav(scale(c.buffer, c.gainDb), 16));
    return { name: c.name, file: relative(outDir, f), lufs: r2(c.lufs), peakDb: r2(c.peakDb) };
  });
  return {
    outDir, states, cues, warnings: [...new Set(warnings)], notes: rt.notes,
    renderedTracks: rt.rendered, cachedTracks: rt.cached,
  };
}

/* ---------------------------------- balance ---------------------------------- */

export interface BalanceResult {
  theme: string;
  target: number;
  states: {
    name: string;
    /** loudness at full intensity before export's gain, LUFS */
    rawLufs: number | null;
    /** the gain export applies to reach the target */
    gainDb: number | null;
    /**
     * per layer: its own gated loudness (LUFS, before export's gain) and its
     * share of the full mix's energy over the loop (dB, 0 = all of it)
     */
    layers: { name: string; lufs: number | null; shareDb: number | null; intensity: [number, number] }[];
  }[];
  /** loudest minus quietest state, raw: what the mix itself does before export levels it */
  spreadLU: number | null;
  advice: string[];
}

export function balanceThemeFile(p: Project, file: string, opts: { target?: number } = {}): BalanceResult {
  const theme = loadValidTheme(p, file, DEFAULT_SAMPLE_RATE);
  const target = opts.target ?? DEFAULT_LOUDNESS_TARGET;
  const rt = renderTheme(
    { theme, presets: p.presets, projectRoot: p.root, sampleRate: DEFAULT_SAMPLE_RATE, warnings: [], cacheDir: p.cacheDir },
    { target, ceiling: DEFAULT_CEILING, prewarm: (jobs) => prewarmer(p.root, p.cacheDir, DEFAULT_SAMPLE_RATE)(theme, jobs) },
  );
  const advice: string[] = [];
  const states = rt.states.map((s) => {
    const raw = s.lufs - s.gainDb;
    const loopPart = (b: StereoBuffer) => (s.loop ? { ...b, length: s.length, left: b.left.subarray(0, s.length), right: b.right.subarray(0, s.length) } : b);
    // A layer's share is its energy over the whole loop against the full
    // mix's, ungated: gated loudness would rate a melody that plays a quarter
    // of the loop as loud as one that plays all of it.
    const energy = (b: StereoBuffer) => {
      let e = 0;
      for (let i = 0; i < b.length; i++) e += b.left[i] ** 2 + b.right[i] ** 2;
      return e;
    };
    const fullE = energy(loopPart(s.full));
    const layers = s.layers.map((l) => {
      const m = analyzeBuffer(loopPart(l.buffer)).lufs;
      const e = energy(loopPart(l.buffer));
      return { name: l.name, lufs: r2(m), shareDb: fullE > 0 && e > 0 ? r2(10 * Math.log10(e / fullE)) : null, intensity: l.intensity };
    });
    if (s.gainDb > 12) advice.push(`state "${s.name}" needs ${s.gainDb.toFixed(1)} dB to reach ${target} LUFS: its tracks are mixed very low`);
    if (s.gainDb < -12) advice.push(`state "${s.name}" is turned down ${(-s.gainDb).toFixed(1)} dB: its tracks are mixed hot`);
    for (const l of layers) {
      if (l.shareDb !== null && l.shareDb < -20) advice.push(`state "${s.name}": layer "${l.name}" is ${(-l.shareDb).toFixed(0)} LU under the full mix, barely audible when it enters`);
    }
    return { name: s.name, rawLufs: r2(raw), gainDb: r2(s.gainDb), layers };
  });
  const raws = states.map((s) => s.rawLufs).filter((x): x is number => x !== null);
  const spread = raws.length ? Math.max(...raws) - Math.min(...raws) : NaN;
  if (spread > 6) {
    advice.push(`the raw mixes of the states are ${spread.toFixed(1)} LU apart; export levels them, but every per-state gain change also moves its layers against each other's tails`);
  }
  advice.push(...rt.notes);
  return { theme: theme.name, target, states, spreadLU: r2(spread), advice };
}

/* --------------------------------- density ----------------------------------- */

export function densityThemeFile(p: Project, file: string): StateDensity[] {
  return themeDensity(loadJson<Theme>(resolve(file)), p.presets);
}

/* --------------------------------- analyze ----------------------------------- */

export function analyzeWav(file: string, opts: { spectrogram?: string } = {}): AudioMetrics & { spectrogram?: string } {
  const buf = decodeWav(readFileSync(resolve(file)));
  const m = analyzeBuffer(buf);
  if (opts.spectrogram) writeFileSync(resolve(opts.spectrogram), spectrogramPng(buf));
  return { ...m, spectrogram: opts.spectrogram };
}

/* ---------------------------------- presets ---------------------------------- */

export function listPresets(p: Project, filter?: string): PresetInfo[] {
  const all = p.presets.list();
  if (!filter) return all;
  const f = filter.toLowerCase();
  return all.filter((x) => x.name.includes(f) || x.family === f || (x.tags ?? []).includes(f));
}

export function presetDetail(p: Project, name: string): PresetInfo & { file: string; patch: unknown } {
  const info = p.presets.info(name);
  return { ...info, file: join("presets", info.file), patch: p.presets.file(name) };
}

/* ----------------------------------- audit ----------------------------------- */

export function auditThemeFile(
  p: Project, file: string, opts: { out?: string; intensity?: number; target?: number } = {},
): AuditReport & { outDir: string } {
  const theme = loadValidTheme(p, file, DEFAULT_SAMPLE_RATE);
  const outDir = resolve(opts.out ?? p.out("audit", theme.name));
  const rt = renderTheme(
    { theme, presets: p.presets, projectRoot: p.root, sampleRate: DEFAULT_SAMPLE_RATE, warnings: [], cacheDir: p.cacheDir },
    { target: opts.target ?? DEFAULT_LOUDNESS_TARGET, ceiling: DEFAULT_CEILING, exits: true, prewarm: (jobs) => prewarmer(p.root, p.cacheDir, DEFAULT_SAMPLE_RATE)(theme, jobs) },
  );
  return { ...auditTheme(rt, { outDir, intensity: opts.intensity }), outDir };
}

/* ---------------------------------- export ----------------------------------- */

export function exportPackFile(p: Project, file: string, opts: { out?: string; cache?: boolean; progress?: (m: string) => void } = {}): ExportResult {
  const path = resolve(file);
  const pack = loadJson<Pack>(path);
  if (!isPack(pack)) throw new Error(`${file} is not a pack (it has no "themes" list)`);
  const errors = errorsOf(validatePack(pack, (rel) => loadJson(resolve(dirname(path), rel)), p.presets));
  if (errors.length) {
    throw new Error(`${file} has ${errors.length} error(s):\n` + errors.map((e) => `  ${e.path}: ${e.message}`).join("\n"));
  }
  const outDir = opts.out ?? (p.music ? join(p.music.output, pack.name) : p.out("packs", pack.name));
  // An inferred destination must never clear an existing game asset directory.
  if (!opts.out && p.music && existsSync(outDir) && readdirSync(outDir).length) {
    const manifest = join(outDir, "manifest.json");
    const previous = existsSync(manifest) ? loadJson<{ format?: string; pack?: { name: string } }>(manifest) : null;
    if (previous?.format !== "oubliette-pack" || previous.pack?.name !== pack.name) {
      throw Error("Refusing to replace unrelated files in " + outDir);
    }
  }
  return exportPack(pack, {
    presets: p.presets, projectRoot: p.root, outDir, packDir: dirname(path),
    loadTheme: (f) => loadJson<Theme>(f), cacheDir: opts.cache === false ? undefined : p.cacheDir, progress: opts.progress,
    prewarm: opts.cache === false ? undefined : prewarmer(p.root, p.cacheDir, pack.sampleRate ?? DEFAULT_SAMPLE_RATE, opts.progress),
  });
}

/* ------------------------------------ new ------------------------------------ */

export function newTheme(p: Project, name: string, opts: { dir?: string; key?: string; bpm?: number } = {}): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) throw new Error(`"${name}" must be lowercase letters, digits, - and _`);
  const dir = resolve(opts.dir ?? p.music?.themes ?? join(p.workspace, "themes"));
  const file = join(dir, `${name}.theme.json`);
  if (existsSync(file)) throw new Error(`${file} already exists`);
  mkdirSync(dir, { recursive: true });
  const theme: Theme = {
    name, title: name, seed: 1, bpm: opts.bpm ?? 90, timeSignature: [4, 4], key: opts.key ?? "D", mode: "dorian",
    phraseBars: 4, tail: 4,
    reverb: { algo: "fdn", decay: 2.6, size: 0.75, lowcut: 180 },
    tracks: [
      { id: "bed", instrument: "preset:pad-crypt", controls: { brightness: 0.35 }, gain: -6, reverbSend: -8 },
      { id: "melody", instrument: "preset:harp-hearth", gain: -10, pan: 0.15, reverbSend: -12 },
    ],
    layers: { bed: { tracks: ["bed"] }, melody: { tracks: ["melody"] } },
    states: {
      explore: {
        bars: 8,
        parts: {
          bed: [{ notes: [{ t: 0, d: 15.75, p: "D3", v: 0.4 }, { t: 16, d: 15.75, p: "C3", v: 0.4 }] }],
          melody: [{ notes: [{ t: 0, d: 2, p: "A4" }, { t: 2, d: 2, p: "B4" }, { t: 4, d: 4, p: "D5" }] }],
        },
        layers: { melody: { intensity: [0.3, 1] } },
      },
    },
    transitions: [{ from: "*", to: "*", leave: "bar", fadeOut: 2 }],
    director: { start: "explore" },
  };
  writeFileSync(file, JSON.stringify(theme, null, 2) + "\n");
  return file;
}

export function newPack(p: Project, name: string, themes: string[], opts: { dir?: string; title?: string } = {}): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) throw new Error(`"${name}" must be lowercase letters, digits, - and _`);
  const dir = resolve(opts.dir ?? p.music?.packs ?? join(p.workspace, "packs"));
  const file = join(dir, `${name}.pack.json`);
  if (existsSync(file)) throw new Error(`${file} already exists`);
  mkdirSync(dir, { recursive: true });
  if (!themes.length && p.music) themes = scoreFiles(p.music.themes);
  if (!themes.length) throw Error("No themes found. Create one with oubliette new theme <name> or list theme files.");
  const pack: Pack = {
    name, title: opts.title ?? name, version: "1.0.0",
    themes: themes.map((t) => relative(dir, resolve(t)).replaceAll("\\", "/")),
    loudness: { target: DEFAULT_LOUDNESS_TARGET, ceiling: DEFAULT_CEILING },
  };
  writeFileSync(file, JSON.stringify(pack, null, 2) + "\n");
  return file;
}

/* ------------------------------------ docs ----------------------------------- */

export interface DocEntry { name: string; title: string }

/** Specs outside skills/ that theme authors need. */
const SHARED_SPECS = ["director"];

function docFiles(p: Project): Map<string, string> {
  const out = new Map<string, string>();
  const guides = join(p.root, "skills");
  const folders = [[guides, ""], [join(guides, "genres"), "genres/"]];
  if (p.music) folders.push([p.music.genres, "genres/"]);
  for (const [dir, prefix] of folders) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (p.music && dir === join(guides, "genres") && dir !== p.music.genres && f.name !== "fantasy.md") continue;
      if (f.isFile() && f.name.endsWith(".md")) out.set(prefix + basename(f.name, ".md"), join(dir, f.name));
    }
  }
  for (const n of SHARED_SPECS) {
    const f = join(p.root, "docs", `${n}.md`);
    if (existsSync(f) && !out.has(n)) out.set(n, f);
  }
  return out;
}

export function listDocs(p: Project): DocEntry[] {
  return [...docFiles(p)].sort((a, b) => a[0].localeCompare(b[0])).map(([name, file]) => {
    const first = readFileSync(file, "utf8").split("\n").find((l) => l.startsWith("# "));
    return { name, title: first ? first.slice(2).trim() : name };
  });
}

export function readDoc(p: Project, name: string): string {
  const key = name.replace(/\.md$/, "");
  const files = docFiles(p);
  // Keep short names such as "fantasy" working. Shared docs win a name collision.
  const file = files.get(key) ?? files.get(`genres/${key}`);
  if (!file) {
    throw new Error(`no document "${name}". Available: ${listDocs(p).map((d) => d.name).join(", ")}`);
  }
  return readFileSync(file, "utf8");
}

export { peakOf, linToDb };
