/** Note names, scales and chord parsing. */

const NOTE_OFFSETS: Record<string, number> = {
  c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11,
};

/**
 * "D3" -> 50, "F#4" -> 66, "Bb2" -> 46. Middle C (C4) = 60.
 *
 * A cents suffix makes the pitch microtonal: "E2+50" is a quarter-tone above
 * E2 (40.5), "Bb2-25" a quarter of a semitone flat. The result is a
 * fractional midi number, which every pitched backend honours.
 */
export function noteToMidi(n: string | number): number {
  if (typeof n === "number") return n;
  const m = /^([a-gA-G])([#b♯♭]*)(-?\d+)(?:([+-]\d*\.?\d+)c?)?$/.exec(n.trim());
  if (!m) throw new Error(`bad note name: "${n}"`);
  let v = NOTE_OFFSETS[m[1].toLowerCase()];
  for (const c of m[2]) v += c === "#" || c === "♯" ? 1 : -1;
  const midi = v + (parseInt(m[3], 10) + 1) * 12;
  return m[4] ? midi + parseFloat(m[4]) / 100 : midi;
}

/**
 * Named temperaments, as cents away from equal temperament for each degree
 * above the tuning root. Pythagorean stacks pure fifths, so its major thirds
 * are 8 cents wide and its wolf fifth (from the tritone up to the minor second,
 * 21 cents narrow) howls;
 * quarter-comma meantone makes the thirds pure and the fifths narrow; 5-limit
 * just intonation is pure against the root and sour between the other degrees.
 */
export const TUNINGS: Record<string, number[]> = {
  equal: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  pythagorean: [0, -9.78, 3.91, -5.87, 7.82, -1.96, 11.73, 1.96, -7.82, 5.87, -3.91, 9.78],
  meantone: [0, -23.95, -6.84, 10.26, -13.69, 3.42, -20.53, -3.42, -27.37, -10.26, 6.84, -17.11],
  just: [0, 11.73, 3.91, 15.64, -13.69, -1.96, -9.78, 1.96, 13.69, -15.64, 17.6, -11.73],
};

/**
 * Cents offsets per pitch class, indexed from C, for a temperament rooted on
 * `root`. A custom table is twelve offsets from the root up.
 */
export function tuningOffsets(tuning: string | number[], root = "C"): number[] {
  const table = typeof tuning === "string" ? TUNINGS[tuning] : tuning;
  if (!table || table.length !== 12) throw new Error(`unknown tuning "${String(tuning)}"`);
  const r = ((Math.round(noteToMidi(root + "0")) % 12) + 12) % 12;
  const out = new Array<number>(12);
  for (let pc = 0; pc < 12; pc++) out[pc] = table[(pc - r + 12) % 12] ?? 0;
  return out;
}

/**
 * Quarter-note beats in one bar. Every beat in a theme is a quarter note —
 * `bpm`, `step`, `t`, `d` and every sync value count quarters — so the unit of
 * the time signature only changes how long a bar is: 6/8 is three quarters,
 * 7/8 three and a half, 3/2 six.
 */
export function barBeats(timeSignature?: [number, number]): number {
  if (!timeSignature) return 4;
  const [num, unit] = timeSignature;
  return (num * 4) / (unit || 4);
}

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export function midiToNote(m: number): string {
  const p = Math.round(m);
  return SHARP_NAMES[((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1);
}

export function midiToHz(m: number, a4 = 440): number {
  return a4 * Math.pow(2, (m - 69) / 12);
}

/**
 * Scale tables. Includes the "synthetic" modes that give dungeon synth its
 * characteristic dissonance (see skills/dungeon-synth.md).
 */
export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  minor: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
  hungarianMinor: [0, 2, 3, 6, 7, 8, 11],
  doubleHarmonic: [0, 1, 4, 5, 7, 8, 11],
  /** Dorian b2 — Grunewald's "Carpathian" mode */
  dorianB2: [0, 1, 3, 5, 7, 9, 10],
  /** half-diminished / locrian #2 — his "Andean" mode */
  halfDiminished: [0, 2, 3, 5, 6, 8, 10],
  pentatonicMinor: [0, 3, 5, 7, 10],
  pentatonicMajor: [0, 2, 4, 7, 9],
  wholeTone: [0, 2, 4, 6, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

const CHORD_QUALITIES: Record<string, number[]> = {
  "": [0, 4, 7], M: [0, 4, 7], maj: [0, 4, 7],
  m: [0, 3, 7], min: [0, 3, 7],
  dim: [0, 3, 6], aug: [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7],
  "5": [0, 7], "m7": [0, 3, 7, 10], "7": [0, 4, 7, 10], maj7: [0, 4, 7, 11],
  m9: [0, 3, 7, 10, 14], add9: [0, 4, 7, 14], m6: [0, 3, 7, 9], "6": [0, 4, 7, 9],
  dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10],
};

/** "Dm" -> [50,53,57] (defaults to octave 3), "F#maj7/4" -> octave 4 */
export function parseChord(spec: string): number[] {
  const [body, octStr] = spec.split("/");
  const m = /^([a-gA-G][#b♯♭]*)(.*)$/.exec(body.trim());
  if (!m) throw new Error(`bad chord: "${spec}"`);
  const oct = octStr ? parseInt(octStr, 10) : 3;
  const root = noteToMidi(m[1] + oct);
  const quality = CHORD_QUALITIES[m[2].trim()];
  if (!quality) throw new Error(`unknown chord quality "${m[2]}" in "${spec}"`);
  return quality.map((i) => root + i);
}

/** Snap a midi note to the nearest degree of a scale rooted at `key`. */
export function snapToScale(midi: number, key: string, scale: string): number {
  const table = SCALES[scale];
  if (!table) return midi;
  const root = noteToMidi(key + "0") % 12;
  const rel = ((Math.round(midi) - root) % 12 + 12) % 12;
  let best = table[0];
  let bestDist = 99;
  for (const deg of table) {
    const d = Math.min(Math.abs(deg - rel), 12 - Math.abs(deg - rel));
    if (d < bestDist) { bestDist = d; best = deg; }
  }
  return Math.round(midi) - rel + best;
}
