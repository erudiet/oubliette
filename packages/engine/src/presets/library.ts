/**
 * Preset library. Presets are JSON files anywhere under `presets/`, grouped in
 * family folders (`presets/fantasy/strings/violins-sustain.json`). A preset is
 * addressed by its file name alone (`preset:violins-sustain`), so names must be
 * unique across folders.
 *
 * A preset file is a patch plus metadata (description, tags, articulation,
 * range, source) and controls. `resolve` turns one into a plain patch: every
 * control applied, kit lanes resolved to their own presets with their own
 * controls, metadata stripped.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileRevision } from "../util/project.js";
import { fluidsynthAvailable } from "../instruments/soundfont.js";
import type {
  Articulation, KitPatch, Patch, PresetControl, PresetFile, SfzPatch, SoundfontPatch,
} from "../types/index.js";
import { applyControls } from "./controls.js";

/** Keys a preset file may carry that are not part of the rendered patch. */
const META_KEYS = ["description", "tags", "articulation", "range", "source", "controls", "family", "lane"] as const;

export interface PresetEntry {
  name: string;
  /** the folder the file sits in: strings, brass, percussion ... */
  family: string;
  /** path relative to the presets directory */
  file: string;
}

export interface ControlInfo {
  name: string;
  description: string;
  default: number;
}

export interface PresetInfo extends PresetEntry {
  kind: string;
  description?: string;
  tags?: string[];
  articulation?: Articulation;
  range?: [string | number, string | number];
  source?: string;
  controls: ControlInfo[];
  /** kits: lane names and the presets they play */
  lanes?: { name: string; instrument: string; note?: string | number }[];
  /** false when this preset cannot currently be rendered */
  available: boolean;
  /** why not, when `available` is false */
  reason?: string;
}

export interface ResolveOptions {
  /** control values by name, 0..1 */
  controls?: Record<string, number>;
  /** collects non-fatal problems (out-of-range values) */
  warnings?: string[];
}

export class PresetLibrary {
  readonly projectRoot: string;
  /** Observe the files actually read, including presets used by kit lanes. */
  onRead?: (path: string) => void;
  private entries = new Map<string, PresetEntry>();
  private raw = new Map<string, { revision: string; data: PresetFile }>();
  /** duplicate names and unreadable files, found while indexing */
  readonly problems: string[] = [];

  constructor(public dir: string, projectRoot?: string) {
    this.projectRoot = projectRoot ?? dirname(dir);
    if (existsSync(dir)) this.walk(dir);
  }

  private walk(dir: string): void {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) { this.walk(p); continue; }
      if (!f.endsWith(".json")) continue;
      const name = basename(f, ".json");
      const prev = this.entries.get(name);
      if (prev) {
        this.problems.push(`preset name "${name}" is used twice: ${prev.file} and ${relative(this.dir, p)}`);
        continue;
      }
      this.entries.set(name, { name, family: basename(dirname(p)), file: relative(this.dir, p) });
    }
  }

  names(): string[] {
    return [...this.entries.keys()].sort();
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The preset file as written, metadata and controls included. */
  file(name: string): PresetFile {
    const e = this.entries.get(name);
    if (!e) {
      throw new Error(`preset "${name}" not found` + suggest(name, this.names()));
    }
    const path = join(this.dir, e.file);
    this.onRead?.(path);
    const revision = fileRevision(path);
    const cached = this.raw.get(name);
    if (cached?.revision === revision) return structuredClone(cached.data);
    let data: PresetFile;
    try {
      data = JSON.parse(readFileSync(path, "utf8")) as PresetFile;
    } catch (err) {
      throw new Error(`preset "${name}" (${e.file}) is not valid JSON: ${(err as Error).message}`);
    }
    this.raw.set(name, { revision, data });
    return structuredClone(data);
  }

  /** Why a patch cannot be rendered right now, or undefined if it can. */
  blocker(patch: Patch): string | undefined {
    if (patch.kind === "sfz") {
      const sfz = (patch as SfzPatch).sfz;
      return existsSync(resolve(this.projectRoot, sfz))
        ? undefined
        : `sfz file not found: ${sfz} (renders as silence)`;
    }
    if (patch.kind === "soundfont") {
      const sf = patch as SoundfontPatch;
      if (!fluidsynthAvailable()) return "fluidsynth is not installed (renders as silence)";
      if (!existsSync(resolve(this.projectRoot, sf.sf2))) return `soundfont file not found: ${sf.sf2} (renders as silence)`;
    }
    if (patch.kind === "kit") {
      for (const [lane, v] of Object.entries((patch as KitPatch).voices ?? {})) {
        const why = typeof v.instrument === "string" ? undefined : this.blocker(v.instrument);
        if (why) return `lane ${lane}: ${why}`;
      }
    }
    return undefined;
  }

  info(name: string): PresetInfo {
    const e = this.entries.get(name)!;
    const raw = this.file(name);
    let reason: string | undefined;
    try {
      reason = this.blocker(this.resolve(`preset:${name}`));
    } catch (err) {
      reason = (err as Error).message;
    }
    const controls = Object.entries((raw.controls ?? {}) as Record<string, PresetControl>).map(([n, c]) => ({
      name: n, description: c.description, default: c.default,
    }));
    const lanes = raw.kind === "kit"
      ? Object.entries((raw as KitPatch).voices ?? {}).map(([n, v]) => ({
        name: n,
        instrument: typeof v.instrument === "string" ? v.instrument : `inline ${v.instrument.kind ?? "synth"}`,
        note: v.note,
      }))
      : undefined;
    return {
      ...e,
      kind: raw.kind ?? "synth",
      description: raw.description,
      tags: raw.tags,
      articulation: raw.articulation,
      range: raw.range,
      source: raw.source,
      controls,
      lanes,
      available: !reason,
      reason,
    };
  }

  list(): PresetInfo[] {
    return this.names().map((n) => this.info(n));
  }

  /**
   * Resolve an `instrument` field to a plain patch with every control applied.
   * A kit's own controls are applied first (they may set its lanes' controls),
   * then each lane that names a preset is resolved with the lane's controls.
   */
  resolve(instrument: string | Patch, opts: ResolveOptions = {}): Patch {
    const warnings = opts.warnings ?? [];
    let preset: Record<string, unknown>;
    let label: string;
    if (typeof instrument === "string") {
      const m = /^preset:(.+)$/.exec(instrument.trim());
      if (!m) throw new Error(`instrument must be an inline patch or "preset:<name>", got "${instrument}"`);
      const name = m[1].trim();
      preset = this.file(name) as unknown as Record<string, unknown>;
      preset.name = name;
      label = `preset "${name}"`;
    } else {
      preset = structuredClone(instrument) as unknown as Record<string, unknown>;
      label = `inline ${(instrument.kind ?? "synth")} instrument`;
    }
    applyControls(
      preset, preset.controls as Record<string, PresetControl> | undefined, opts.controls, label,
      (w) => warnings.push(w),
    );
    for (const k of META_KEYS) delete preset[k];
    const patch = preset as unknown as Patch;
    if (patch.kind === "kit") {
      for (const [laneName, lane] of Object.entries(patch.voices ?? {})) {
        const sub = this.resolve(lane.instrument, { controls: lane.controls, warnings });
        if (sub.kind === "kit") throw new Error(`${label}: lane "${laneName}" is itself a kit`);
        if (sub.kind === "soundfont") throw new Error(`${label}: lane "${laneName}" is a soundfont patch, which cannot be a kit lane`);
        lane.instrument = sub;
        delete lane.controls;
      }
    }
    return patch;
  }
}

function suggest(name: string, names: string[]): string {
  const close = names.filter((n) => n.includes(name) || name.includes(n) || n.split("-")[0] === name.split("-")[0]);
  return close.length ? `; did you mean ${close.slice(0, 5).join(", ")}?` : "";
}

export function defaultPresetDir(projectRoot: string): string {
  return resolve(projectRoot, "presets");
}
