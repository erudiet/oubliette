/**
 * Insert effects. Each is applied in place over a whole stereo buffer, in
 * chain order. The implementations live by what they do to the signal:
 * time (delays and modulation), tone, saturation, dynamics, space and voice.
 */

import type { StereoBuffer } from "../dsp.js";
import type { FxSpec } from "../types/index.js";
import type { FxCurves } from "./common.js";
import { applyClipper, applyAmp, applyBitcrush, applyDistort, applyDrive, applyTape } from "./saturation.js";
import { applyCompressor, applyOtt, applyTransient } from "./dynamics.js";
import { applyGatedReverb, applyResonator, applyReverbInsert, applyReverseReverb } from "./space.js";
import {
  applyChorus, applyDelay, applyEnsemble, applyFlanger, applyFreqShift, applyGate, applyPhaser, applyRotary, applyTremolo,
} from "./time.js";
import { applyEq, applyFilterFx, applyWiden } from "./tone.js";
import { applyFormant, applyPitchShift, applySubharmonic } from "./voice.js";

export { type FxCurves, loopRate, syncToSeconds } from "./common.js";
export { limit, limitSmooth } from "./dynamics.js";

export function applyFx(
  buf: StereoBuffer,
  chain: FxSpec[] | undefined,
  bpm: number,
  seed: number,
  curves?: FxCurves,
): void {
  if (!chain) return;
  const period = curves?.period;
  chain.forEach((spec, idx) => {
    switch (spec.type) {
      case "delay": applyDelay(buf, spec, bpm, curves); break;
      case "chorus": applyChorus(buf, spec, period); break;
      case "ensemble": applyEnsemble(buf, spec, period); break;
      case "drive": applyDrive(buf, spec); break;
      case "bitcrush": applyBitcrush(buf, spec); break;
      case "eq": applyEq(buf, spec); break;
      case "tape": applyTape(buf, spec, (seed ^ (idx * 2654435761)) >>> 0 || 1, period); break;
      case "tremolo": applyTremolo(buf, spec, period); break;
      case "widen": applyWiden(buf, spec); break;
      case "compressor": applyCompressor(buf, spec); break;
      case "distort": applyDistort(buf, spec, curves?.drive); break;
      case "amp": applyAmp(buf, spec); break;
      case "phaser": applyPhaser(buf, spec, bpm, curves?.offset, period); break;
      case "gate": applyGate(buf, spec, bpm, curves?.offset); break;
      case "flanger": applyFlanger(buf, spec, bpm, curves?.offset, period); break;
      case "freqShift": applyFreqShift(buf, spec, curves); break;
      case "rotary": applyRotary(buf, spec, curves); break;
      case "filter": applyFilterFx(buf, spec, curves); break;
      case "reverseReverb": applyReverseReverb(buf, spec); break;
      case "gatedReverb": applyGatedReverb(buf, spec); break;
      case "reverb": applyReverbInsert(buf, spec, period); break;
      case "transient": applyTransient(buf, spec); break;
      case "clipper": applyClipper(buf, spec); break;
      case "ott": applyOtt(buf, spec); break;
      case "formant": applyFormant(buf, spec, bpm, curves); break;
      case "pitchShift": applyPitchShift(buf, spec); break;
      case "resonator": applyResonator(buf, spec, (seed ^ Math.imul(idx + 1, 0x85ebca6b)) >>> 0, curves?.drive); break;
      case "subharmonic": applySubharmonic(buf, spec, (seed ^ Math.imul(idx + 1, 0xc2b2ae35)) >>> 0); break;
      default: throw new Error(`unknown fx type: ${(spec as { type: string }).type}`);
    }
  });
}
