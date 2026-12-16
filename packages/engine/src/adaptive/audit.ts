/**
 * Transition audit: plays every allowed move of a theme the way the conductor
 * would, writes each as an audible WAV and measures the seam. Also checks the
 * loop seam of every looping stem, and that no stem starts mid-waveform.
 *
 * The playback here follows `conductor.ts` exactly: the same boundaries, the
 * same equal-power fades, applied per 512-frame mix block with a linear ramp
 * inside the block, as Godot does with a player's volume.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyzeBuffer, integratedLoudness } from "../analysis/analyze.js";
import { linToDb, makeBuffer, type StereoBuffer } from "../dsp.js";
import { encodeWav } from "../util/wav.js";
import { fadeInGain, fadeOutGain, planTransition, type Clock, type TransitionPlan } from "./conductor.js";
import { cueVoice, layerVoices, mix, ringOf, type Voice } from "./playback.js";
import { runScenario, themeScenarios, type ScenarioReport } from "./scenarios.js";
import type { RenderedCue, RenderedState, RenderedTheme } from "./render-theme.js";
import { allMoves, beatsPerBar, phraseBars, resolveTransition, type ResolvedTransition } from "./theme.js";

export interface SeamReport {
  from: string;
  to: string;
  /** a one-shot handing over to its `next` at the end of its body, rather than a game request */
  handover?: boolean;
  rule: ResolvedTransition;
  file: string;
  /** frames since the source started */
  boundary: number;
  destStart: number;
  /** LU: loudness just after the destination is in, minus just before the boundary */
  levelStepLU: number | null;
  /** octaves: spectral centroid after minus before */
  spectralJumpOct: number | null;
  /**
   * The largest jump in the mixed waveform at any seam (a voice starting,
   * stopping, or a fade's end), relative to the waveform's typical sample-to-
   * sample change around it. Above 12 dB is an audible click.
   */
  clickDb: number;
  /** cues in this move whose files end while still ringing */
  cutTails: string[];
  /** integrated loudness of the source and destination states at full intensity, LUFS */
  sourceLufs: number | null;
  destLufs: number | null;
  problems: string[];
}

export interface LoopSeamReport {
  state: string;
  layer: string;
  /**
   * How far the loop's last 100 ms differ from what a looping player really
   * plays before the loop's first sample (the render's previous pass), in dB
   * relative to the level there. Below -40 dB the seam is inaudible.
   */
  closureDb: number;
  /** level of the stem over those 100 ms, dBFS */
  levelDb: number;
  ok: boolean;
}

export interface ExitSeamReport {
  state: string;
  layer: string;
  /** exit boundaries checked */
  exits: number;
  /**
   * The worst boundary: how far the 100 ms the ring-out's render played
   * before the boundary differ from the loop's own samples there, in dB
   * relative to the level there. The player goes from the loop to the
   * ring-out on the boundary, so below -40 dB the join is inaudible.
   */
  worstDb: number;
  /** the beat of that boundary */
  worstBeat: number;
  /** the longest ring-out, seconds */
  longest: number;
  ok: boolean;
}

export interface EntryReport {
  /** "state/layer" or "cue name" */
  stem: string;
  /**
   * The jump from silence at the stem's first audible frame (where a player
   * that starts it at the top first hears it), against the waveform's median
   * sample-to-sample change in the 50 ms after it, dB. Above 12 dB, and louder
   * than -60 dBFS, it clicks.
   */
  stepDb: number;
  /** size of that jump, dBFS */
  levelDb: number;
  ok: boolean;
}

export interface AuditReport {
  theme: string;
  sampleRate: number;
  intensity: number;
  moves: SeamReport[];
  loops: LoopSeamReport[];
  /** the ring-outs of every layer a move leaves with no fade */
  exits: ExitSeamReport[];
  /** the first audible frame of every stem and cue */
  entries: EntryReport[];
  /** the built-in scenarios and the theme's own, played through the director */
  scenarios: ScenarioReport[];
  problems: string[];
}

const SEAM_CLICK_DB = 12;

/**
 * Jump at `at` against the local norm: the second difference at the seam
 * against the 95th percentile of second differences in the 50 ms either side.
 */
function clickAt(buf: StereoBuffer, at: number): number {
  const w = Math.round(0.05 * buf.sampleRate);
  const d2 = (ch: Float32Array, i: number) => (i < 1 || i >= buf.length - 1 ? 0 : Math.abs(ch[i + 1] - 2 * ch[i] + ch[i - 1]));
  let seam = 0;
  for (let i = at - 2; i <= at + 2; i++) seam = Math.max(seam, d2(buf.left, i), d2(buf.right, i));
  const around: number[] = [];
  for (let i = Math.max(1, at - w); i < Math.min(buf.length - 1, at + w); i++) {
    if (Math.abs(i - at) <= 3) continue;
    around.push(Math.max(d2(buf.left, i), d2(buf.right, i)));
  }
  if (!around.length || seam < 1e-6) return -Infinity;
  around.sort((a, b) => a - b);
  const norm = Math.max(around[Math.floor(around.length * 0.95)], 1e-5);
  return linToDb(seam / norm);
}

/**
 * The jump at a buffer's first audible frame (from the silence before it),
 * against the median sample-to-sample change in the 50 ms after it: a start
 * from silence rises from below the waveform's own steps, a start mid-
 * waveform jumps by many of them. `gainDb` is what export applies, for the
 * absolute level.
 */
export function entryStep(buf: StereoBuffer, gainDb = 0): { stepDb: number; levelDb: number } {
  const g = 10 ** (gainDb / 20);
  const floor = 2 ** -16 / g;
  let i = 0;
  while (i < buf.length && Math.abs(buf.left[i]) <= floor && Math.abs(buf.right[i]) <= floor) i++;
  if (i >= buf.length) return { stepDb: -99, levelDb: -99 };
  const prev = (ch: Float32Array) => (i > 0 ? ch[i - 1] : 0);
  const step = Math.max(Math.abs(buf.left[i] - prev(buf.left)), Math.abs(buf.right[i] - prev(buf.right)));
  const after: number[] = [];
  const w = Math.round(0.05 * buf.sampleRate);
  for (let j = i + 1; j < Math.min(buf.length, i + 1 + w); j++) {
    after.push(Math.max(Math.abs(buf.left[j] - buf.left[j - 1]), Math.abs(buf.right[j] - buf.right[j - 1])));
  }
  after.sort((a, b) => a - b);
  const norm = Math.max(after.length ? after[Math.floor(after.length / 2)] : 0, 1e-6);
  return { stepDb: round(linToDb(step / norm)), levelDb: round(linToDb(step * g)) };
}

const ENTRY_STEP_DB = 12;

function lufsOf(buf: StereoBuffer, from: number, to: number): number | null {
  const a = Math.max(0, from), b = Math.min(buf.length, to);
  if (b - a < 0.5 * buf.sampleRate) return null;
  const l = integratedLoudness({ left: buf.left.subarray(a, b), right: buf.right.subarray(a, b), length: b - a, sampleRate: buf.sampleRate });
  return Number.isFinite(l) ? l : null;
}

function centroidOf(buf: StereoBuffer, from: number, to: number): number | null {
  const a = Math.max(0, from), b = Math.min(buf.length, to);
  if (b - a < 0.5 * buf.sampleRate) return null;
  const c = analyzeBuffer({ left: buf.left.slice(a, b), right: buf.right.slice(a, b), length: b - a, sampleRate: buf.sampleRate }).spectralCentroidHz;
  return c > 0 ? c : null;
}

/** Does this buffer still ring at its end? (its last 20 ms above -60 dBFS) */
function ringsAtEnd(buf: StereoBuffer): boolean {
  const n = Math.round(0.02 * buf.sampleRate);
  let sq = 0;
  for (let i = Math.max(0, buf.length - n); i < buf.length; i++) sq += buf.left[i] ** 2 + buf.right[i] ** 2;
  return Math.sqrt(sq / (2 * n)) > 1e-3;
}

export interface AuditOptions {
  /** where the WAVs and audit.json go */
  outDir: string;
  /** game intensity the moves are played at (default 1) */
  intensity?: number;
  /** bars of source shown before the boundary and of destination after it (default 4) */
  bars?: number;
  /** run the director scenarios (default true) */
  scenarios?: boolean;
}

export function auditTheme(rt: RenderedTheme, opts: AuditOptions): AuditReport {
  const { theme, sampleRate } = rt;
  const intensity = opts.intensity ?? 1;
  const showBars = opts.bars ?? 4;
  const clock: Clock = { samplesPerBeat: (60 / theme.bpm) * sampleRate, beatsPerBar: beatsPerBar(theme), phraseBars: phraseBars(theme) };
  const bar = clock.samplesPerBeat * clock.beatsPerBar;
  const byState = new Map(rt.states.map((s) => [s.name, s] as const));
  const byCue = new Map(rt.cues.map((c) => [c.name, c] as const));
  mkdirSync(opts.outDir, { recursive: true });
  const moves: SeamReport[] = [];
  const problems: string[] = [];

  const plays: [string, string, boolean][] = allMoves(theme).map(([a, b]) => [a, b, false]);
  // a one-shot's handover at its end; "*" can hand over to any state the game wants
  for (const s of rt.states) {
    if (s.loop || !s.next) continue;
    const dests = s.next === "*" ? rt.states.filter((d) => d.name !== s.name).map((d) => d.name) : [s.next];
    for (const d of dests) plays.push([s.name, d, true]);
  }
  for (const [a, b, handover] of plays) {
    const src = byState.get(a), dst = byState.get(b);
    if (!src || !dst) continue;
    // a handover happens at the end of the one-shot's body, under the rule for that move
    const rule = handover ? { ...resolveTransition(theme, a, b), leave: "loop" as const } : resolveTransition(theme, a, b);
    const bridge = rule.bridge ? byCue.get(rule.bridge) : undefined;
    const stinger = rule.stinger ? byCue.get(rule.stinger) : undefined;
    // ask half a beat after the source's fourth bar (or halfway through a short one-shot)
    const request = handover ? 1 : Math.round(Math.min(showBars * bar, src.loop ? Infinity : src.length / 2) + clock.samplesPerBeat / 2);
    const plan: TransitionPlan = planTransition({
      clock, rule,
      source: { length: src.length, loop: src.loop },
      dest: { length: dst.length, loop: dst.loop },
      bridgeLanding: bridge?.landing, stingerLanding: stinger?.landing,
      request,
    });
    const B = plan.boundary, D = plan.destStart;
    const fadeEnd = B + plan.sourceFadeFrames;
    const srcEnv = (t: number) => (plan.sourceFadeFrames === 0 ? 1 : t < B ? 1 : fadeOutGain((t - B) / plan.sourceFadeFrames));
    const srcLayers = src.layers.filter((l) => intensity >= l.intensity[0] && intensity <= l.intensity[1]);
    const rings = srcLayers.map((l) => (plan.sourceExits ? ringOf(src, l, 0, 0, B) : undefined));
    const voices: Voice[] = layerVoices(src, intensity, 0, 0, srcEnv).map((v, i) => ({
      ...v,
      exitAt: plan.sourceExits && src.loop ? B : undefined,
      ring: rings[i],
      stopAt: plan.sourceFadeFrames > 0 ? fadeEnd : undefined,
    }));
    const ringOut = plan.sourceExits && plan.sourceFadeFrames === 0;
    // how long the source rings on after the boundary
    const ringFrames = !ringOut ? 0 : Math.max(0, ...rings.map((r) => (r === undefined ? src.tail : r === "cut" ? 0 : r.length)));
    const dstEnv = (t: number) => (plan.destFadeFrames === 0 ? (t >= D ? 1 : 0) : fadeInGain((t - D) / plan.destFadeFrames));
    voices.push(...layerVoices(dst, intensity, D, plan.destOffset, dstEnv));
    if (bridge && plan.bridge) voices.push(cueVoice(bridge, plan.bridge.start));
    if (stinger && plan.stinger) voices.push(cueVoice(stinger, plan.stinger.start));

    const from = Math.max(0, Math.min(B, plan.bridge?.start ?? B, plan.stinger?.start ?? B) - Math.round(showBars * bar));
    let to = D + Math.round(showBars * bar) + plan.destFadeFrames;
    for (const c of [bridge && plan.bridge ? [bridge, plan.bridge.start] : undefined, stinger && plan.stinger ? [stinger, plan.stinger.start] : undefined]) {
      if (c) to = Math.max(to, (c[1] as number) + (c[0] as RenderedCue).buffer.length);
    }
    if (ringOut) to = Math.max(to, B + ringFrames);
    const out = mix(voices, from, to, sampleRate);

    const sec = (x: number) => Math.round(x * sampleRate);
    const before = lufsOf(out, B - from - sec(3), B - from);
    const afterStart = D + plan.destFadeFrames - from;
    const after = lufsOf(out, afterStart, afterStart + sec(3));
    const cb = centroidOf(out, B - from - sec(3), B - from);
    const ca = centroidOf(out, afterStart, afterStart + sec(3));
    const seams = [B, D, fadeEnd, plan.bridge?.start, plan.stinger?.start]
      .filter((x): x is number => x !== undefined && x >= from && x < to);
    const clickDb = Math.max(-Infinity, ...seams.map((s) => clickAt(out, s - from)));
    const cutTails = [bridge, stinger].filter((c): c is RenderedCue => !!c && ringsAtEnd(c.buffer)).map((c) => c.name);
    if (ringOut) {
      if (rings.some((r) => r === undefined) && ringsAtEnd(src.full)) cutTails.push(`${a} (exit tail)`);
      if (rings.some((r) => r !== undefined && r !== "cut" && ringsAtEnd(r))) cutTails.push(`${a} (ring-out)`);
    }
    const file = handover ? `${a}__${b}__handover.wav` : `${a}__${b}.wav`;
    writeFileSync(join(opts.outDir, file), encodeWav(out, 16, { dither: 1 }));
    const report: SeamReport = {
      from: a, to: b, handover: handover || undefined, rule, file, boundary: B, destStart: D,
      levelStepLU: before !== null && after !== null ? round(after - before) : null,
      spectralJumpOct: cb !== null && ca !== null ? round(Math.log2(ca / cb)) : null,
      clickDb: Number.isFinite(clickDb) ? round(clickDb) : -99,
      cutTails,
      sourceLufs: Number.isFinite(src.lufs) ? round(src.lufs) : null,
      destLufs: Number.isFinite(dst.lufs) ? round(dst.lufs) : null,
      problems: [],
    };
    if (report.levelStepLU !== null && Math.abs(report.levelStepLU) > 6) {
      report.problems.push(`level jumps ${report.levelStepLU} LU across the seam`);
    }
    if (report.spectralJumpOct !== null && Math.abs(report.spectralJumpOct) > 1) {
      report.problems.push(`brightness jumps ${report.spectralJumpOct} octaves across the seam`);
    }
    if (report.clickDb > SEAM_CLICK_DB) report.problems.push(`possible click at the seam (${report.clickDb} dB over the local norm)`);
    for (const c of cutTails) report.problems.push(`${c} still rings where its file ends: raise the theme's tail`);
    if (rings.some((r) => r === "cut")) report.problems.push(`"${a}" has no ring-out on this boundary, so it is cut`);
    for (const p of report.problems) problems.push(`${a} -> ${b}${handover ? " (handover)" : ""}: ${p}`);
    moves.push(report);
  }

  const loops: LoopSeamReport[] = [];
  for (const s of rt.states) {
    if (!s.loop) continue;
    for (const l of s.layers) {
      if (!l.lead) continue;
      const n = l.lead.length;
      let err = 0, sig = 0;
      for (let i = 0; i < n; i++) {
        const k = s.length - n + i;
        err += (l.buffer.left[k] - l.lead.left[i]) ** 2 + (l.buffer.right[k] - l.lead.right[i]) ** 2;
        sig += l.lead.left[i] ** 2 + l.lead.right[i] ** 2;
      }
      const levelDb = sig > 0 ? round(10 * Math.log10(sig / (2 * n)) + s.gainDb) : -99;
      const closureDb = sig > 0 && err > 0 ? round(10 * Math.log10(err / sig)) : -99;
      // a seam under -40 dB of the stem, or one that is itself below -80 dBFS, is inaudible
      const ok = closureDb <= -40 || levelDb + closureDb <= -80;
      if (!ok) problems.push(`state "${s.name}" layer "${l.name}": the loop does not close (seam error ${closureDb} dB)`);
      loops.push({ state: s.name, layer: l.name, closureDb, levelDb, ok });
    }
  }

  // A loop left on a boundary goes from its own samples to that boundary's
  // ring-out: the two renders must agree up to the boundary.
  const exits: ExitSeamReport[] = [];
  for (const s of rt.states) {
    for (const l of s.layers) {
      if (!l.exits?.length) continue;
      let worstDb = -99, worstBeat = l.exits[0].beat, longest = 0;
      let ok = true;
      for (const x of l.exits) {
        const n = x.lead.length;
        let err = 0, sig = 0;
        for (let i = 0; i < n; i++) {
          const k = x.frame - n + i;
          if (k < 0) continue;
          err += (l.buffer.left[k] - x.lead.left[i]) ** 2 + (l.buffer.right[k] - x.lead.right[i]) ** 2;
          sig += l.buffer.left[k] ** 2 + l.buffer.right[k] ** 2;
        }
        const levelDb = sig > 0 ? 10 * Math.log10(sig / (2 * n)) + s.gainDb : -99;
        const db = sig > 0 && err > 0 ? round(10 * Math.log10(err / sig)) : -99;
        if (db > worstDb) { worstDb = db; worstBeat = x.beat; }
        if (!(db <= -40 || levelDb + db <= -80)) ok = false;
        longest = Math.max(longest, x.buffer.length / sampleRate);
      }
      if (!ok) problems.push(`state "${s.name}" layer "${l.name}": the ring-out at beat ${worstBeat} does not continue the loop (${worstDb} dB)`);
      exits.push({ state: s.name, layer: l.name, exits: l.exits.length, worstDb, worstBeat, longest: round(longest), ok });
    }
  }

  // A player that starts a stem at the top hears its first pass (or its body)
  // from the silence of the pre-roll: it must not start mid-waveform.
  const entries: EntryReport[] = [];
  const entry = (stem: string, buf: StereoBuffer, gainDb: number, what: string) => {
    const { stepDb, levelDb } = entryStep(buf, gainDb);
    const ok = stepDb <= ENTRY_STEP_DB || levelDb <= -60;
    if (!ok) problems.push(`${what} starts with a step (${stepDb} dB over the waveform after it, ${levelDb} dBFS): it clicks when it starts`);
    entries.push({ stem, stepDb, levelDb, ok });
  };
  for (const s of rt.states) {
    for (const l of s.layers) entry(`${s.name}/${l.name}`, l.intro ?? l.buffer, s.gainDb, `state "${s.name}" layer "${l.name}"`);
  }
  for (const c of rt.cues) entry(`cue ${c.name}`, c.buffer, c.gainDb, `cue "${c.name}"`);

  const scenarios: ScenarioReport[] = [];
  if (opts.scenarios !== false) {
    for (const { builtIn, ...sc } of themeScenarios(rt)) {
      const r = runScenario(rt, sc, { outDir: opts.outDir, builtIn });
      for (const p of r.problems) problems.push(`scenario ${sc.name}: ${p}`);
      scenarios.push(r);
    }
  }
  const report: AuditReport = { theme: theme.name, sampleRate, intensity, moves, loops, exits, entries, scenarios, problems };
  writeFileSync(join(opts.outDir, "audit.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

const round = (x: number) => Math.round(x * 100) / 100;
