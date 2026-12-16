/**
 * Preset controls: named 0..1 knobs that write values into a preset before it
 * is rendered. A control's targets are paths into the preset object; the value
 * already at a path in the file is a placeholder, because every control is
 * always applied, at its default when the track does not set it.
 */

import type { ControlTarget, PresetControl } from "../types/index.js";

/** `osc[1].string.damp` -> ["osc", 1, "string", "damp"] */
export function parsePath(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  for (const part of path.split(".")) {
    const m = /^([^[\]]*)((?:\[\d+\])*)$/.exec(part);
    if (!m) throw new Error(`bad control path "${path}"`);
    if (m[1]) out.push(m[1]);
    for (const idx of m[2].matchAll(/\[(\d+)\]/g)) out.push(Number(idx[1]));
  }
  if (!out.length) throw new Error(`empty control path`);
  return out;
}

/**
 * Writes `value` at `path`. Every step of the path must exist, and so must the
 * last key, except under a kit lane's `controls` where a control may be set
 * for the first time (`voices.K.controls.ring`).
 */
export function setPath(obj: unknown, path: string, value: number): void {
  const keys = parsePath(path);
  let o = obj as Record<string | number, unknown>;
  for (let i = 0; i < keys.length - 1; i++) {
    const next = o[keys[i]];
    if (next === undefined || next === null || typeof next !== "object") {
      throw new Error(`control path ${path}: nothing at "${keys.slice(0, i + 1).join(".")}"`);
    }
    o = next as Record<string | number, unknown>;
  }
  const last = keys[keys.length - 1];
  const settingLaneControl = keys.length >= 2 && keys[keys.length - 2] === "controls";
  if (o[last] === undefined && !settingLaneControl) {
    throw new Error(`control path ${path}: nothing at "${keys.join(".")}"`);
  }
  if (o[last] !== undefined && typeof o[last] !== "number") {
    throw new Error(`control path ${path}: the value there is not a number`);
  }
  o[last] = value;
}

/** The value a target takes at control position `x` (clamped to 0..1). */
export function targetValue(t: ControlTarget, x: number): number {
  const k = Math.min(1, Math.max(0, x));
  if (t.curve === "exp") {
    if (!(t.from > 0 && t.to > 0)) throw new Error(`exp control target ${t.path} needs positive from and to`);
    return t.from * Math.pow(t.to / t.from, k);
  }
  return t.from + (t.to - t.from) * k;
}

/**
 * Applies every control of a preset in place: the given value, else the
 * control's default. Unknown names throw; values outside 0..1 are clamped and
 * reported through `warn`.
 */
export function applyControls(
  preset: Record<string, unknown>,
  controls: Record<string, PresetControl> | undefined,
  values: Record<string, number> | undefined,
  label: string,
  warn: (msg: string) => void,
): void {
  const defs = controls ?? {};
  for (const name of Object.keys(values ?? {})) {
    if (!defs[name]) {
      const known = Object.keys(defs);
      throw new Error(`${label} has no control "${name}"` + (known.length ? ` (it has ${known.join(", ")})` : " (it has none)"));
    }
  }
  for (const [name, def] of Object.entries(defs)) {
    const given = values?.[name];
    if (given !== undefined && (typeof given !== "number" || !Number.isFinite(given))) {
      throw new Error(`${label}: control "${name}" must be a number from 0 to 1`);
    }
    if (given !== undefined && (given < 0 || given > 1)) {
      warn(`${label}: control "${name}" is ${given}, outside 0..1; clamped`);
    }
    const x = given ?? def.default;
    for (const t of def.targets) setPath(preset, t.path, targetValue(t, x));
  }
}
