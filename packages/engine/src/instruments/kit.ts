/**
 * Drum kits.
 *
 * A kit is a set of named lanes addressed from a step string, so a pattern
 * reads `"k . h k s . h ."` rather than a column of note numbers. Each lane is
 * an ordinary synth or sfz patch, usually another preset with its own
 * controls; the kit only routes, trims, pans and chokes them, then sums the
 * lot into one buffer that is mixed as a drum bus: one set of track inserts,
 * one send.
 */

import { addInto, dbToLin, makeBuffer, panGains, type StereoBuffer } from "../dsp.js";
import { applyFx } from "../fx/index.js";
import { withRegisterGain } from "./register-gain.js";
import { renderSfz } from "./sfz.js";
import { renderSynth, type ScheduledNote } from "./synth.js";
import type { KitPatch, Patch, SfzPatch, SynthPatch } from "../types/index.js";

export interface KitContext {
  /** resolves a lane's `instrument` when it is still a "preset:name" reference */
  resolve(instrument: string | Patch, controls?: Record<string, number>): Patch;
  projectRoot: string;
  warnings: string[];
  seed: number;
  bpm: number;
  /** loop length in seconds when rendering a loop, for modulation that must close it */
  period?: number;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * Truncates notes that a later hit in the same choke group cuts off. A real
 * hi-hat cannot be open and shut at the same time, so an open hat has to stop
 * when the next closed one lands; the lane's own release shapes the cut.
 */
export function applyChokes(
  notes: ScheduledNote[],
  groupOf: (voice: string | undefined) => string | undefined,
): void {
  const groups = new Map<string, ScheduledNote[]>();
  for (const n of notes) {
    const g = groupOf(n.voice);
    if (!g) continue;
    const list = groups.get(g) ?? [];
    list.push(n);
    groups.set(g, list);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 0; i < list.length - 1; i++) {
      const next = list[i + 1].start;
      if (list[i].end > next) list[i].end = next;
    }
  }
}

export function renderKit(
  patch: KitPatch,
  notes: readonly ScheduledNote[],
  totalSamples: number,
  sampleRate: number,
  ctx: KitContext,
): StereoBuffer {
  const out = makeBuffer(totalSamples, sampleRate);
  const lanes = patch.voices ?? {};
  if (!notes.length) return out;

  // Drum machine semantics: a hit rings for as long as its own envelope says,
  // and the step's gate has nothing to do with it. Without this an open hat
  // written on a sixteenth is released after a sixteenth, so a lane with a
  // 340 ms decay can never actually decay. Chokes, applied next, are the one
  // thing that may cut a hit short.
  const hits: ScheduledNote[] = notes.map((n) => {
    const lane = n.voice ? lanes[n.voice] : undefined;
    return !lane || lane.oneShot === false ? { ...n } : { ...n, end: Number.MAX_SAFE_INTEGER };
  });
  applyChokes(hits, (v) => (v ? lanes[v]?.choke : undefined));

  const byLane = new Map<string, ScheduledNote[]>();
  for (const n of hits) {
    const name = n.voice;
    if (!name || !lanes[name]) {
      if (name) ctx.warnings.push(`kit "${patch.name ?? "inline"}" has no lane "${name}"`);
      continue;
    }
    const list = byLane.get(name) ?? [];
    list.push(n);
    byLane.set(name, list);
  }

  // Sorted so a kit renders identically regardless of the order lanes were
  // first struck — the seeds below are derived from the lane name for the
  // same reason.
  for (const name of [...byLane.keys()].sort()) {
    const lane = lanes[name];
    const laneNotes = byLane.get(name)!;
    let sub: Patch;
    try {
      sub = ctx.resolve(lane.instrument, lane.controls);
    } catch (e) {
      ctx.warnings.push(`kit lane "${name}": ${(e as Error).message}`);
      continue;
    }

    const seed = ctx.seed ^ hash(name);
    let buf: StereoBuffer;
    if (sub.kind === "sfz") {
      const sfz = sub as SfzPatch;
      buf = renderSfz(sfz, withRegisterGain(laneNotes, sfz.registerGain), totalSamples, sampleRate, ctx.projectRoot,
        ctx.warnings, { holdOneShots: lane.oneShot === false });
    } else if (sub.kind === "soundfont" || sub.kind === "kit") {
      ctx.warnings.push(`kit lane "${name}" uses a ${sub.kind} patch, which cannot be a kit lane; rendered as silence`);
      continue;
    } else {
      const synth = sub as SynthPatch;
      buf = renderSynth(synth, withRegisterGain(laneNotes, synth.registerGain), totalSamples, sampleRate, seed, ctx.bpm,
        { period: ctx.period });
    }

    applyFx(buf, sub.fx, ctx.bpm, seed ^ 0x51ed270b, { period: ctx.period });

    const g = dbToLin(lane.gain ?? 0);
    if (lane.pan) {
      const [pl, pr] = panGains(lane.pan);
      for (let i = 0; i < totalSamples; i++) {
        buf.left[i] *= g * pl * 1.41;
        buf.right[i] *= g * pr * 1.41;
      }
    } else if (g !== 1) {
      for (let i = 0; i < totalSamples; i++) { buf.left[i] *= g; buf.right[i] *= g; }
    }
    addInto(out, buf);
  }

  const trim = dbToLin(patch.gain ?? 0);
  if (trim !== 1) {
    for (let i = 0; i < totalSamples; i++) { out.left[i] *= trim; out.right[i] *= trim; }
  }
  return out;
}
