/** Turns the parts of a state or cue into sample-accurate note lists. */

import { Rng } from "../util/rng.js";
import type { ScheduledNote } from "../instruments/synth.js";
import { noteToMidi, parseChord, tuningOffsets } from "../util/theory.js";
import type {
  ArpSpec, EuclidSpec, NoteEvent, Part, Patch, SeqSpec, StrumSpec, SynthPatch, Track, Tuning,
} from "../types/index.js";

/**
 * The clock of one state or cue. A theme has one tempo, so a beat is always
 * the same number of samples and every position is `round(beat * samplesPerBeat)`
 * from the segment's own start: a loop is exactly `round(beats * samplesPerBeat)`.
 */
export interface SegmentTiming {
  /** the state or cue, for messages */
  name: string;
  /** length of the musical body in beats (tails ring past it) */
  beats: number;
  bpm: number;
  beatsPerBar: number;
  sampleRate: number;
}

export function samplesPerBeat(t: { bpm: number; sampleRate: number }): number {
  return (60 / t.bpm) * t.sampleRate;
}

/** Sample index of a beat position, measured from the segment start. */
export function beatToSample(t: { bpm: number; sampleRate: number }, beat: number): number {
  return Math.round(beat * samplesPerBeat(t));
}

/** What scheduling needs from the theme besides the track and its parts. */
export interface ScheduleContext {
  seed: number;
  key?: string;
  tuning?: Tuning;
}

/* ------------------------------------------------------------------ *
 * Token resolution
 *
 * A step token is a note name for a melodic patch, a lane name for a kit and a
 * slice index for a sampler. The instrument decides, so the scheduler asks it
 * rather than guessing from the spelling — "e" is a perfectly good lane name.
 * ------------------------------------------------------------------ */

export interface ResolvedToken {
  midi: number;
  /** kit lane or sampler slice this token addresses */
  voice?: string;
}

export type TokenResolver = (name: string) => ResolvedToken | undefined;

export function makeTokenResolver(patch: Patch | undefined): TokenResolver {
  if (patch?.kind === "kit") {
    const lanes = patch.voices ?? {};
    return (name) => {
      const lane = lanes[name];
      if (!lane) return undefined;
      return { midi: noteToMidi(lane.note ?? "C3"), voice: name };
    };
  }
  return () => undefined;
}

/* ------------------------------------------------------------------ *
 * Step strings
 * ------------------------------------------------------------------ */

export interface ParsedAtom {
  name: string;
  v?: number;
  ratchet: number;
  probability: number;
  accent: boolean;
  slide: boolean;
}

/**
 * Strips modifiers off the end of a token, innermost last. Order does not
 * matter, so `"k*4?0.5"` and `"k?0.5*4"` are the same step. A trailing `-` is
 * always a slide and never part of a note name, because a negative octave
 * (`C-1`) ends in a digit.
 */
export function parseAtom(raw: string): ParsedAtom {
  let s = raw;
  const out: ParsedAtom = { name: "", ratchet: 1, probability: 1, accent: false, slide: false };
  for (;;) {
    let m: RegExpExecArray | null;
    if ((m = /!$/.exec(s))) { out.accent = true; s = s.slice(0, -1); continue; }
    if ((m = /-$/.exec(s))) { out.slide = true; s = s.slice(0, -1); continue; }
    if ((m = /:(\d*\.?\d+)$/.exec(s))) { out.v = parseFloat(m[1]); s = s.slice(0, m.index); continue; }
    if ((m = /\*(\d+)$/.exec(s))) { out.ratchet = Math.max(1, parseInt(m[1], 10)); s = s.slice(0, m.index); continue; }
    if ((m = /\?(\d*\.?\d+)$/.exec(s))) { out.probability = parseFloat(m[1]); s = s.slice(0, m.index); continue; }
    break;
  }
  out.name = s;
  return out;
}

/**
 * One step of a step string: a single atom, or a `[...]` stack. Modifiers
 * written after the closing bracket apply to every atom in it — `[E2 B2 E3]:0.6`
 * is a quieter chord and `[k s]!` an accented pair — unless an atom sets its
 * own. A `?` after the bracket rolls once for the whole stack, so a chord is
 * either played or not, never half of it.
 */
export function parseStepToken(tok: string): { atoms: ParsedAtom[]; probability: number } {
  const chord = /^\[(.+)\]([^\]]*)$/.exec(tok);
  if (!chord) return { atoms: [parseAtom(tok)], probability: 1 };
  const shared = parseAtom(`x${chord[2]}`);
  const atoms = chord[1].trim().split(/\s+/).map((raw) => {
    const a = parseAtom(raw);
    if (a.v === undefined) a.v = shared.v;
    if (a.ratchet === 1) a.ratchet = shared.ratchet;
    a.accent ||= shared.accent;
    a.slide ||= shared.slide;
    return a;
  });
  return { atoms, probability: shared.probability };
}

export function splitSteps(steps: string): string[] {
  return steps.trim().split(/\s+(?![^\[]*\])/).filter(Boolean);
}

/**
 * Bjorklund's algorithm. `euclid(3, 8)` is the tresillo, `euclid(5, 16)` is
 * most of a techno hat pattern — evenly spread hits that are not on the grid.
 */
export function euclid(pulses: number, steps: number, rotate = 0): boolean[] {
  const n = Math.max(0, Math.floor(steps));
  const k = Math.max(0, Math.min(n, Math.floor(pulses)));
  const out: boolean[] = new Array(n).fill(false);
  if (!n || !k) return out;
  // The "bucket" formulation: hit whenever the accumulator rolls over. Same
  // result as Bjorklund's recursion, in four lines instead of forty.
  // Primed with n - k so step 0 is always a hit, which is what every
  // definition of E(k, n) gives and what a pattern is written against.
  let acc = n - k;
  for (let i = 0; i < n; i++) {
    acc += k;
    if (acc >= n) { acc -= n; out[i] = true; }
  }
  const r = ((rotate % n) + n) % n;
  return out.slice(r).concat(out.slice(0, r));
}

function euclidSteps(spec: EuclidSpec): string {
  const hits = euclid(spec.pulses, spec.steps, spec.rotate ?? 0);
  const note = spec.note ?? "x";
  return hits.map((h) => (h ? note : ".")).join(" ");
}

function seqTokens(seq: SeqSpec): string[] {
  if (seq.steps) return splitSteps(seq.steps);
  if (seq.euclid) return splitSteps(euclidSteps(seq.euclid));
  return [];
}

function expandSeq(seq: SeqSpec, rng: Rng, resolve: TokenResolver): NoteEvent[] {
  const step = seq.step ?? 0.25;
  const gate = seq.gate ?? 0.9;
  const defV = seq.v ?? 0.8;
  const tokens = seqTokens(seq);
  const out: NoteEvent[] = [];
  let lastIndices: number[] = [];

  tokens.forEach((tok, i) => {
    let t = i * step;
    // `shuffle` is a fraction of a step and pushes the off-beats late, which is
    // the swing every drum machine has. `swing` is the older absolute-beats
    // knob and still works.
    if (seq.shuffle && i % 2 === 1) t += seq.shuffle * step;
    if (seq.swing && i % 2 === 1) t += seq.swing;
    if (seq.jitter) t += rng.bi() * seq.jitter;

    if (tok === ".") { lastIndices = []; return; }
    if (tok === "~") {
      for (const idx of lastIndices) out[idx].d += step;
      return;
    }
    const { atoms, probability } = parseStepToken(tok);
    lastIndices = [];
    // Its own salt, so a stack's shared roll never lines up with an atom's.
    if (probability < 1 && rng.fork(i * 31 + 7919).next() > probability) return;
    for (const a of atoms) {
      // Rolled every step so that adding a `?` to one step does not reshuffle
      // the rest of the pattern.
      if (a.probability < 1 && rng.fork(i * 31 + a.name.length).next() > a.probability) continue;
      const hit = resolve(a.name);
      const base = a.v ?? defV;
      for (let r = 0; r < a.ratchet; r++) {
        const rt = t + (r * step) / a.ratchet;
        const rd = (step / a.ratchet) * gate;
        // A roll that stays flat sounds like a stutter, not a drummer.
        const rv = a.ratchet > 1 ? base * (0.75 + 0.25 * ((r + 1) / a.ratchet)) : base;
        const v = seq.humanize ? rv * (1 - seq.humanize * 0.5 * (rng.next())) : rv;
        if (r === 0) lastIndices.push(out.length);
        out.push({
          t: Math.max(0, rt),
          d: Math.max(rd, 1 / 256),
          p: hit ? hit.midi : a.name,
          v: Math.max(0, Math.min(1, v)),
          voice: hit?.voice,
          accent: a.accent || undefined,
          slide: a.slide || undefined,
        });
      }
    }
  });
  return out;
}

function expandArp(arp: ArpSpec, rng: Rng): NoteEvent[] {
  const chord = typeof arp.chord === "string" ? parseChord(arp.chord) : arp.chord.map(noteToMidi);
  const octaves = Math.max(1, arp.octaves ?? 1);
  const pool: number[] = [];
  for (let o = 0; o < octaves; o++) for (const n of chord) pool.push(n + o * 12);

  let order = pool.slice();
  if (arp.mode === "down") order.reverse();
  else if (arp.mode === "updown") order = pool.concat(pool.slice(1, -1).reverse());

  const step = arp.step ?? 0.25;
  const gate = arp.gate ?? 0.85;
  const count = Math.max(1, Math.round(arp.length / step));
  const out: NoteEvent[] = [];
  for (let i = 0; i < count; i++) {
    const p = arp.mode === "random" ? order[rng.int(0, order.length - 1)] : order[i % order.length];
    out.push({ t: i * step, d: step * gate, p, v: arp.v ?? 0.8 });
  }
  return out;
}

function partEvents(part: Part, rng: Rng, resolve: TokenResolver): { events: NoteEvent[]; lengthBeats: number } {
  let events: NoteEvent[] = [];
  // Explicit notes address kit lanes and sampler slices the way step tokens
  // do, so a one-off hit (a bell, a gull, a cymbal swell) can sit off the grid.
  if (part.notes) {
    events = events.concat(part.notes.map((n) => {
      const hit = typeof n.p === "string" ? resolve(n.p) : undefined;
      return hit ? { ...n, p: hit.midi, voice: hit.voice } : n;
    }));
  }
  if (part.seq) events = events.concat(expandSeq(part.seq, rng, resolve));
  if (part.arp) events = events.concat(expandArp(part.arp, rng));
  // A rerolled part whose first roll came up empty still has a loop length:
  // its later repeats roll again.
  if (!events.length && !part.seq?.reroll) return { events, lengthBeats: 0 };

  let lengthBeats = 0;
  if (part.seq) {
    const step = part.seq.step ?? 0.25;
    lengthBeats = seqTokens(part.seq).length * step;
  }
  if (part.arp) lengthBeats = Math.max(lengthBeats, part.arp.length);
  if (part.notes) lengthBeats = Math.max(lengthBeats, ...part.notes.map((n) => n.t + n.d));
  // An explicit loop length wins: a phrase that ends on a rest is still eight
  // bars long, and deriving the loop from the last note would drift it early.
  if (part.length !== undefined && part.length > 0) lengthBeats = part.length;
  return { events, lengthBeats };
}

/* ------------------------------------------------------------------ *
 * Strum
 *
 * A chord struck by a hand is not a chord struck by a sequencer: the strings
 * sound one after another, 10-30 ms apart, low to high on the way down and
 * high to low (and lighter) on the way up. Applied after the part's events
 * are placed, in seconds, so the spread is a physical gap and does not
 * stretch with the tempo.
 * ------------------------------------------------------------------ */

interface StrumSlot {
  /** the chord this note belongs to */
  chord: number;
  /** notes in that chord */
  size: number;
  /** position within its chord, 0 = struck first */
  rank: number;
  up: boolean;
}

function strumSpec(part: Part): Required<StrumSpec> | undefined {
  if (part.strum === undefined) return undefined;
  const raw: StrumSpec = typeof part.strum === "number" ? { ms: part.strum } : part.strum;
  const ms = raw.ms ?? 16;
  if (!(ms > 0)) return undefined;
  return {
    ms,
    dir: raw.dir ?? "down",
    grid: raw.grid ?? part.seq?.step ?? 0.5,
    upVelocity: raw.upVelocity ?? 0.85,
    humanize: Math.max(0, Math.min(1, raw.humanize ?? 0.25)),
  };
}

/**
 * Finds the chords in a part — events sharing an onset — and works out the
 * order their notes are struck in. Single notes are left alone.
 */
function strumSlots(events: NoteEvent[], spec: Required<StrumSpec>): Map<number, StrumSlot> {
  const groups = new Map<number, number[]>();
  events.forEach((e, i) => {
    const key = Math.round(e.t * 1e6);
    const g = groups.get(key);
    if (g) g.push(i); else groups.set(key, [i]);
  });
  const slots = new Map<number, StrumSlot>();
  for (const [chord, idx] of groups) {
    if (idx.length < 2) continue;
    const t = events[idx[0]].t;
    const up = spec.dir === "up" ||
      (spec.dir === "alternate" && Math.round(t / spec.grid) % 2 === 1);
    // Pitched notes are strummed by pitch. A kit lane or a slice has no pitch
    // worth sorting on, so the written order is the order — which is how
    // `[g s]` becomes a flam.
    const addressed = idx.some((i) => events[i].voice !== undefined);
    const order = addressed ? idx.slice() : idx.slice().sort((a, b) => pitchOf(events[a]) - pitchOf(events[b]));
    if (up) order.reverse();
    order.forEach((i, rank) => slots.set(i, { chord, size: idx.length, rank, up }));
  }
  return slots;
}

function pitchOf(e: NoteEvent): number {
  return typeof e.p === "number" ? e.p : noteToMidi(e.p);
}

export interface ScheduleWarning {
  trackId: string;
  message: string;
}

/** Cents per pitch class for a track, or undefined when it plays in equal temperament. */
export function resolveTuning(ctx: ScheduleContext, track: Track): number[] | undefined {
  const t: Tuning | undefined = track.tuning ?? ctx.tuning;
  if (t === undefined || t === "equal") return undefined;
  const table = typeof t === "object" && !Array.isArray(t) ? t.table : t;
  const root = (typeof t === "object" && !Array.isArray(t) ? t.root : undefined) ?? ctx.key ?? "C";
  return tuningOffsets(table, root);
}

/**
 * Every note one track plays in one state or cue, in samples from its start.
 * The random stream is seeded from the theme seed, the segment and the track,
 * so editing one state never changes a roll in another.
 */
export function scheduleTrack(
  ctx: ScheduleContext,
  track: Track,
  parts: Part[],
  seg: SegmentTiming,
  warnings: ScheduleWarning[],
  patch?: Patch,
): ScheduledNote[] {
  const sampleRate = seg.sampleRate;
  const rng = new Rng((ctx.seed ^ hash(`${seg.name}/${track.id}`)) >>> 0);
  const resolve = makeTokenResolver(patch);
  const out: ScheduledNote[] = [];
  const trackTranspose = track.transpose ?? 0;
  let tuning: number[] | undefined;
  try {
    tuning = resolveTuning(ctx, track);
  } catch (e) {
    warnings.push({ trackId: track.id, message: `${(e as Error).message}; playing in equal temperament` });
  }
  /** looping coverage per section, summed across this track's parts */
  const coverage = new Map<string, { covered: number; beats: number; lengthBeats: number; reps: number; top: boolean }>();

  const section = { name: seg.name, beats: seg.beats };
  const beatSec = (beat: number) => (beat * 60) / seg.bpm;
  parts.forEach((part, partIndex) => {
    const { events, lengthBeats } = partEvents(part, rng, resolve);
    if (!events.length && !(part.seq?.reroll && lengthBeats > 0)) return;

    const offsetBeats = (part.at ?? 0) * seg.beatsPerBar;
    const strum = strumSpec(part);
    const slots = strum ? strumSlots(events, strum) : undefined;
    // `fill` is what almost every drum part means by `repeat`: run to the end
    // of the section and stop. Counting bars by hand is how loops end up three
    // repeats short of the drop.
    const reps = part.fill && lengthBeats > 0
      ? Math.max(1, Math.floor((section.beats - offsetBeats) / lengthBeats))
      : Math.max(1, part.repeat ?? 1);

    // Only parts that start at the top of a section are candidates for the
    // "did you mean to loop this?" check. A part with an `at` offset is a
    // deliberate placement — a one-bar fill before the drop — and warning
    // about those would mean warning about every fill in every drum track.
    // Offset parts still count towards what the section has covered, though:
    // a break planned bar by bar is one short part at the top and thirty more
    // behind it, and that is an arrangement, not a miscounted repeat.
    if ((part.seq || part.arp) && lengthBeats > 0) {
      const c = coverage.get(section.name) ?? { covered: 0, beats: section.beats, lengthBeats, reps, top: false };
      c.covered += Math.min(reps * lengthBeats, Math.max(0, section.beats - offsetBeats));
      if (!part.fill && !part.at) {
        c.top = true;
        c.lengthBeats = lengthBeats;
        c.reps = reps;
      }
      coverage.set(section.name, c);
    }
    const transpose = trackTranspose + (part.transpose ?? 0);
    const velScale = part.velocity ?? 1;
    // The sung text: one vowel per onset, running on across repeats.
    const text = parseSyllables(part.syllables, track.id, warnings);
    let sung = 0;
    let heldVowel: number | undefined;

    for (let r = 0; r < reps; r++) {
      const repOffset = offsetBeats + r * lengthBeats;
      // Its own stream, so adding a strum to one part does not move a single
      // probability roll or humanised velocity anywhere else in the track.
      // `reroll` rolls the seq's `?` steps afresh on every repeat after the
      // first; otherwise one roll per step is repeated for the whole part.
      // The first repeat keeps the part's own expansion, so switching it on
      // never changes how a part opens.
      const repEvents = r > 0 && part.seq?.reroll
        ? partEvents(part, rng.fork(hash(`reroll/${partIndex}/${r}`)), resolve).events
        : events;
      const repSlots = repEvents === events ? slots : strum ? strumSlots(repEvents, strum) : undefined;
      const strumRng = repSlots?.size ? new Rng(hash(`${track.id}/${partIndex}/${r}`)) : undefined;
      const offsets = new Map<number, number[]>();
      if (repOffset >= section.beats) {
        warnings.push({
          trackId: track.id,
          message: `part in "${section.name}" repeats past its end (repeat ${r + 1}/${reps})`,
        });
        break;
      }
      // A reversed part is mirrored inside the window of this one repeat, so
      // the notes carry the window with them to the renderer.
      const reverse = part.reverse
        ? {
          start: Math.round(beatSec(repOffset) * sampleRate),
          end: Math.round(beatSec(Math.min(section.beats, repOffset + lengthBeats)) * sampleRate),
          tail: Math.round(Math.max(0, (typeof part.reverse === "object" ? part.reverse.tail : undefined) ?? 3) * sampleRate),
          id: `${partIndex}/${r}`,
        }
        : undefined;
      // Notes sharing an onset share a syllable, and syllables are handed out
      // in time order whatever order the notes were written in.
      const vowels = new Map<number, number | undefined>();
      if (text) {
        const onsets = [...new Set(repEvents.map((e) => Math.round(e.t * 1e6)))].sort((a, b) => a - b);
        for (const onset of onsets) {
          const v = text[sung++ % text.length];
          if (v >= 0) heldVowel = v;
          vowels.set(onset, heldVowel);
        }
      }
      repEvents.forEach((e, ei) => {
        const startBeat = repOffset + e.t;
        // A kit lane or a sampler slice is an address, not a pitch, so track
        // and part transposition must not move it.
        const isAddressed = e.voice !== undefined;
        const raw = typeof e.p === "number" ? e.p : noteToMidi(e.p);
        let midi = isAddressed ? raw : raw + transpose;
        // Temperament retunes by the pitch class the note is nearest, on top
        // of any cents the note was written with.
        if (tuning && !isAddressed) midi += tuning[((Math.round(midi) % 12) + 12) % 12] / 100;
        if (midi < 0 || midi > 127) {
          warnings.push({ trackId: track.id, message: `note ${e.p} transposed out of MIDI range` });
          return;
        }
        let startSec = beatSec(startBeat);
        const endSec = beatSec(startBeat + Math.max(e.d, 1 / 64));
        let velocity = (e.v ?? 0.8) * velScale;
        const slot = repSlots?.get(ei);
        if (slot && strum && strumRng) {
          // Each string lands a jittered gap after the one before it, so the
          // offsets accumulate the way a hand's do. The note still ends where
          // it was written: the strings are damped together.
          let chord = offsets.get(slot.chord);
          if (!chord) {
            chord = [0];
            for (let k = 1; k < slot.size; k++) {
              chord.push(chord[k - 1] + (strum.ms / 1000) * (1 + strum.humanize * strumRng.bi()));
            }
            offsets.set(slot.chord, chord);
          }
          startSec = Math.min(startSec + chord[slot.rank], endSec - 0.005);
          if (slot.up) velocity *= strum.upVelocity;
        }
        out.push({
          start: Math.round(startSec * sampleRate),
          end: Math.round(endSec * sampleRate),
          midi,
          velocity: Math.max(0, Math.min(1, velocity)),
          voice: e.voice,
          accent: e.accent,
          slide: e.slide,
          bend: scheduleBend(e.bend, Math.round(endSec * sampleRate) - Math.round(startSec * sampleRate)),
          reverse,
          vowel: text ? vowels.get(Math.round(e.t * 1e6)) : undefined,
        });
      });
    }
  });
  // A looping part that stops a quarter of the way into its section is almost
  // always a miscounted `repeat` rather than an arrangement decision. Checked
  // across all of the track's parts in that section, since figuration is often
  // split into one part per chord.
  for (const [name, c] of coverage) {
    if (c.top && c.covered < c.beats * 0.5) {
      warnings.push({
        trackId: track.id,
        message:
          `looping parts in "${name}" cover ${c.covered} of ${c.beats} beats ` +
          `(${c.lengthBeats}-beat pattern x ${c.reps}). Did you mean repeat: ` +
          `${Math.floor(c.beats / c.lengthBeats)}, or "fill": true?`,
      });
    }
  }

  out.sort((a, b) => a.start - b.start);
  // On a monophonic patch a slid note stays open until the track's next note
  // starts, however far away that is. A loop that ends on a `-` under `fill`
  // (which stops whole loops short of the section end) or just before a
  // section the track sits out therefore drones until the track plays again.
  const synth = patch && (patch.kind ?? "synth") === "synth" ? (patch as SynthPatch) : undefined;
  if (synth && (synth.mono || (synth.glide ?? 0) > 0)) {
    const hung: number[] = [];
    for (let i = 0; i < out.length - 1; i++) {
      const gap = out[i + 1].start - out[i].end;
      if (out[i].slide && gap > STUCK_SLIDE_SEC * sampleRate) hung.push(i);
    }
    if (hung.length) {
      const first = out[hung[0]];
      const held = ((out[hung[0] + 1].start - first.end) / sampleRate).toFixed(1);
      warnings.push({
        trackId: track.id,
        message:
          `a slid note (-) at ${(first.start / sampleRate).toFixed(1)}s has nothing to slide into and holds ` +
          `${held}s, until the track's next note` +
          (hung.length > 1 ? ` (and ${hung.length - 1} more like it)` : "") +
          `. Do not end a part or a loop on a slide`,
      });
    }
  }

  return out;
}

/** a slide left open longer than this is a hung note, not a legato */
const STUCK_SLIDE_SEC = 2;

/**
 * `"a o u e - i"` -> vowel positions, -1 for a held syllable. Whitespace is
 * only there to be read.
 */
function parseSyllables(text: string | undefined, trackId: string, warnings: ScheduleWarning[]): number[] | undefined {
  if (!text) return undefined;
  const out: number[] = [];
  for (const c of text.replace(/\s+/g, "")) {
    if (c === "-") { out.push(-1); continue; }
    // The formant's own axis: round the vowel triangle, back to front.
    const v = "uoaei".indexOf(c.toLowerCase());
    if (v < 0) {
      warnings.push({ trackId, message: `syllables: "${c}" is not a vowel (u o a e i, or - to hold); ignoring the text` });
      return undefined;
    }
    out.push(v);
  }
  return out.length ? out : undefined;
}

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A note's `bend` in samples after its note-on. */
function scheduleBend(
  bend: NoteEvent["bend"], lengthSamples: number,
): { semis: number; from: number; to: number; scoop?: boolean } | undefined {
  if (bend === undefined || bend === null) return undefined;
  const b = typeof bend === "number" ? { semis: bend } : bend;
  if (typeof b.semis !== "number" || !Number.isFinite(b.semis) || b.semis === 0) return undefined;
  const a = Math.max(0, Math.min(1, b.start ?? 0));
  const z = Math.max(a, Math.min(1, b.end ?? 1));
  return {
    semis: Math.max(-48, Math.min(48, b.semis)),
    from: Math.round(a * lengthSamples),
    to: Math.round(z * lengthSamples),
    scoop: b.scoop || undefined,
  };
}
