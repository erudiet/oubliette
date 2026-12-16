/**
 * Register gain: per-note level by pitch, for presets whose samples or
 * synthesis are louder in one part of the range than another.
 */

import { dbToLin } from "../dsp.js";
import type { RegisterGain } from "../types/index.js";
import { noteToMidi } from "../util/theory.js";
import type { ScheduledNote } from "./synth.js";

/** dB at `midi`: linear in semitones between breakpoints, flat beyond the ends. */
export function registerGainDb(points: RegisterGain | undefined, midi: number): number {
  if (!points?.length) return 0;
  const pts = points.map(([n, db]) => [noteToMidi(n), db] as const).sort((a, b) => a[0] - b[0]);
  if (midi <= pts[0][0]) return pts[0][1];
  const last = pts[pts.length - 1];
  if (midi >= last[0]) return last[1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [m0, d0] = pts[i];
    const [m1, d1] = pts[i + 1];
    if (midi >= m0 && midi <= m1) return m1 === m0 ? d1 : d0 + ((d1 - d0) * (midi - m0)) / (m1 - m0);
  }
  return 0;
}

/**
 * Stamps each note with its register gain, as a linear factor the voice
 * multiplies its amplitude by at note-on. Returns new note objects.
 */
export function withRegisterGain(notes: readonly ScheduledNote[], points: RegisterGain | undefined): ScheduledNote[] {
  if (!points?.length) return notes as ScheduledNote[];
  return notes.map((n) => ({ ...n, gain: (n.gain ?? 1) * dbToLin(registerGainDb(points, n.midi)) }));
}
