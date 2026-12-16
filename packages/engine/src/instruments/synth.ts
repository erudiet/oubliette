/** Polyphonic subtractive synth voice, rendered offline one track at a time. */

import { Adsr, Ladder, Noise, Osc, PluckedString, SVF, SyncOsc, addInto, clamp, dbToLin, makeBuffer, panGains, type StereoBuffer } from "../dsp.js";
import { applyFx } from "../fx/index.js";
import { midiToHz } from "../util/theory.js";
import type { EnvSpec, FmSpec, LfoSpec, OscSpec, ShepardSpec, SyncSpec, SynthPatch } from "../types/index.js";
import { Rng } from "../util/rng.js";

export interface ScheduledNote {
  /** sample index of note-on */
  start: number;
  /** sample index of note-off (release begins) */
  end: number;
  /** original absolute note-on, retained when an offset preview shifts `start` */
  seedStart?: number;
  midi: number;
  velocity: number;
  /** kit lane or sampler slice this note addresses, if any */
  voice?: string;
  /** accented step — see SynthPatch.accent */
  accent?: boolean;
  /** the *next* note slides in from this one */
  slide?: boolean;
  /**
   * per-note bend: `semis` reached between `from` and `to`, in samples after
   * note-on; `scoop` runs it backwards (starts away, arrives on pitch)
   */
  bend?: { semis: number; from: number; to: number; scoop?: boolean };
  /**
   * Set on notes of a reversed part: the absolute sample window of the
   * part repeat they belong to, and how much ring-out past its end to keep.
   * The renderer plays these notes on their own and mirrors them.
   */
  reverse?: { start: number; end: number; tail: number; id: string };
  /**
   * The syllable this note is sung on: a vowel position 0..4 (u o a e i), set
   * by the part's `syllables`. The renderer turns the track's notes into the
   * `vowel` curve its formant inserts follow.
   */
  vowel?: number;
  /** linear gain applied at note-on (register gain); default 1 */
  gain?: number;
  /**
   * Set on the notes of a looping state, which is rendered as identical
   * passes: the pass this copy belongs to, and the note's index within its
   * pass. Anything dealt round-robin (voice cards, round-robin samples) is
   * dealt by `deal` and restarts every pass, so every pass sounds the same
   * and the loop closes.
   */
  pass?: number;
  deal?: number;
}

interface UnisonSlot {
  osc: Osc;
  detuneRatio: number;
  panL: number;
  panR: number;
  level: number;
  /** FM modulator phase and last output (for feedback), when the osc has `fm` */
  modPhase: number;
  modLast: number;
  /** ring-modulator carrier phase, when the osc has `ring` */
  ringPhase: number;
  /** replaces `osc` when the oscillator is a plucked string */
  string?: PluckedString;
  /** replaces `osc` when the oscillator is hard-synced */
  sync?: SyncOsc;
  /** this copy's analog drift: its current offset in cents, and as a ratio */
  drift: number;
  driftRatio: number;
}

/**
 * One voice card of a polysynth. Notes are dealt to cards round-robin, and a
 * card keeps its quirks from note to note, the way a hardware voice board does.
 */
export interface VoiceCard {
  /** -1..1 */
  pan: number;
  /** fixed tuning offset */
  cents: number;
  /** cutoff multiplier */
  cutoff: number;
  /** envelope time multiplier */
  time: number;
}

/** Deals `count` cards with their own offsets, alternating sides when panned. */
function makeCards(count: number, slop: number, voicePan: number, seed: number): VoiceCard[] {
  const rng = new Rng((seed ^ 0x5eedca7d) >>> 0);
  const half = Math.ceil(count / 2);
  return Array.from({ length: count }, (_, c) => ({
    // -1, +1, then inwards in pairs, so consecutive notes of a chord land on
    // opposite sides and no card sits dead centre
    pan: count === 1 ? 0 : (c % 2 === 0 ? -1 : 1) * (1 - Math.floor(c / 2) / half) * voicePan,
    cents: slop * 6 * rng.bi(),
    cutoff: Math.pow(2, slop * 0.33 * rng.bi()),
    time: 1 + slop * 0.15 * rng.bi(),
  }));
}

/** Samples per analog drift update: slow enough to cost nothing, fast enough to be smooth. */
const DRIFT_BLOCK = 32;

/**
 * One Shepard–Risset oscillator: `octaves` partials an octave apart, all
 * gliding at `rate`, each weighted by a raised cosine over its position in
 * the span. A partial leaving the top wraps to the bottom at zero weight, so
 * the glide never audibly restarts.
 */
interface ShepardState {
  oscs: Osc[];
  octaves: number;
  /** octaves per second */
  rate: number;
  level: number;
  /** glide position in octaves, 0..1 */
  phase: number;
}

function makeShepard(o: OscSpec, spec: ShepardSpec, rng: Rng): ShepardState {
  const octaves = Math.round(clamp(spec.octaves ?? 8, 2, 12));
  // sum of squared raised-cosine weights over the span is 3N/8; normalising
  // by its root keeps the stack at about one oscillator's level
  return {
    oscs: Array.from({ length: octaves }, () => new Osc(o.wave, rng.next())),
    octaves,
    rate: (spec.rate ?? -1) / 12,
    level: (o.level ?? 1) / Math.sqrt((3 * octaves) / 8),
    phase: 0,
  };
}

/**
 * Where an oscillator's cycle starts at note-on. Free-running by default: a
 * seeded phase per voice, so no two notes attack alike. `osc.phase` pins it,
 * the "oscillator retrigger" of a psytrance bass, where every sixteenth must
 * hit with the same waveform or the low end changes level from note to note.
 * The seeded value is drawn either way, so pinning one oscillator leaves the
 * rest of the voice's stream (the other oscillators, noise, drift) where it
 * was. A pinned oscillator also drops its own +-1.5 cent tuning jitter.
 */
function startPhase(o: OscSpec, rng: Rng): number {
  const free = rng.next();
  if (o.phase === undefined || !isFinite(o.phase)) return free;
  return o.phase - Math.floor(o.phase);
}

/** Szabo's measured JP-8000 detune offsets, per voice, as a fraction of pitch. */
const SUPERSAW_OFFSETS = [-0.11002313, -0.06288439, -0.01952356, 0, 0.01991221, 0.06216538, 0.10745242];

/** Szabo's fitted detune-knob curve: shallow until about 0.5, steep after. */
function supersawDetune(x: number): number {
  const c = [0.0030115596, 0.6717417634, -24.1878824391, 404.2703938388, -3425.0836591318, 17019.9518580080,
    -53046.9642751875, 106649.6679158292, -138150.6761080548, 111363.4808729368, -50818.8652045924, 10028.7312891634];
  let y = 0, p = 1;
  for (const k of c) { y += k * p; p *= x; }
  return Math.max(0, y);
}

function makeEnv(
  e: EnvSpec, sr: number, defaults: [number, number, number, number, number], decayScale = 1, timeScale = 1,
): Adsr {
  return new Adsr(
    (e.a ?? defaults[0]) * timeScale, (e.d ?? defaults[1]) * decayScale * timeScale, e.s ?? defaults[2],
    (e.r ?? defaults[3]) * timeScale, sr, e.curve ?? defaults[4], e.shape === "exp",
  );
}

class Lfo {
  private phase: number;
  constructor(private spec: Required<Pick<LfoSpec, "rate" | "shape" | "depth" | "target" | "delay">>, seed: number) {
    this.phase = spec.rate > 0 ? (seed % 1000) / 1000 : 0;
    this.rng = new Rng(seed);
  }
  private rng: Rng;
  private held = 0;
  private lastQuadrant = -1;

  tick(sr: number, elapsed: number): number {
    this.phase += this.spec.rate / sr;
    if (this.phase >= 1) this.phase -= 1;
    let v: number;
    switch (this.spec.shape) {
      case "tri": v = 1 - 4 * Math.abs(this.phase - 0.5); break;
      case "saw": v = 2 * this.phase - 1; break;
      case "square": v = this.phase < 0.5 ? 1 : -1; break;
      case "random": {
        const q = Math.floor(this.phase * 2);
        if (q !== this.lastQuadrant) { this.lastQuadrant = q; this.held = this.rng.bi(); }
        v = this.held;
        break;
      }
      default: v = Math.sin(2 * Math.PI * this.phase);
    }
    const fade = this.spec.delay > 0 ? clamp(elapsed / this.spec.delay, 0, 1) : 1;
    return v * fade;
  }
}

class Voice {
  private slots: UnisonSlot[][] = [];
  /** the oscillator specs actually in use, which is not always `patch.osc` */
  private oscSpecs: OscSpec[];
  private noise?: Noise;
  private ampEnv: Adsr;
  private filtEnv: Adsr;
  private pitchEnv?: Adsr;
  private filterL = new SVF();
  private filterR = new SVF();
  private ladderL?: Ladder;
  private ladderR?: Ladder;
  private lfos: Lfo[];
  /** per oscillator group, its hard-sync settings */
  private syncSpecs: (SyncSpec | undefined)[] = [];
  private driftRng?: Rng;
  private driftCents = 0;
  private driftClock = 0;
  private vcaDrive = 0;
  private elapsed = 0;
  /** samples since the note now sounding began (reset when a slide retargets) */
  private noteAge = 0;
  released = false;

  /** current and target pitch, in midi. They differ only while gliding. */
  private midi: number;
  private targetMidi: number;
  private glideRate = 0;

  constructor(
    private patch: SynthPatch,
    public note: ScheduledNote,
    private sr: number,
    rng: Rng,
    private card?: VoiceCard,
    /** a `decay` lane's value at note-on: replaces the filter envelope's decay time */
    filterDecay?: number,
  ) {
    this.midi = note.midi;
    this.targetMidi = note.midi;
    // A patch with a noise source and no oscillators is a legitimate voice — a
    // clap, a shaker, a hi-hat. Defaulting those to a saw would be worse than
    // silence, so the default only applies when there is nothing else to hear.
    const oscs: OscSpec[] = patch.osc?.length
      ? patch.osc
      : (patch.noise?.level ?? 0) > 0 ? [] : [{ wave: "saw" }];
    this.oscSpecs = oscs;
    for (const o of oscs) {
      if (o.shepard) {
        this.shepards[this.slots.length] = makeShepard(o, o.shepard, rng);
        this.slots.push([]);
        continue;
      }
      const sync = o.wave === "string" ? undefined : typeof o.sync === "number" ? { ratio: o.sync } : o.sync;
      this.syncSpecs[this.slots.length] = sync;
      if (o.supersaw !== undefined) {
        this.slots.push(this.withSync(this.supersawSlots(o, rng), o, sync));
        continue;
      }
      const count = Math.max(1, o.unison ?? 1);
      const spread = o.spread ?? 12;
      const stereo = o.stereo ?? 0.6;
      const slots: UnisonSlot[] = [];
      for (let u = 0; u < count; u++) {
        const rel = count === 1 ? 0 : (u / (count - 1)) * 2 - 1;
        // a pinned oscillator is meant to repeat exactly, so it also gives up
        // the per-voice tuning jitter (still drawn, to keep the stream in step)
        const jitter = rng.bi() * 1.5;
        const cents = (o.detune ?? 0) + rel * spread + (o.phase === undefined ? jitter : 0);
        const pan = rel * stereo;
        const [pl, pr] = panGains(pan);
        slots.push({
          osc: new Osc(o.wave, startPhase(o, rng)),
          string: o.wave === "string"
            ? new PluckedString(rng.int(1, 0x7fffffff), sr, o.string?.decay, o.string?.damp, o.string?.pick)
            : undefined,
          detuneRatio: Math.pow(2, ((o.semis ?? 0) * 100 + cents) / 1200),
          panL: pl,
          panR: pr,
          level: (o.level ?? 1) / Math.sqrt(count),
          modPhase: 0,
          modLast: 0,
          ringPhase: 0,
          drift: 0,
          driftRatio: 1,
        });
      }
      this.slots.push(this.withSync(slots, o, sync));
    }

    if ((patch.noise?.level ?? 0) > 0) {
      this.noise = new Noise(rng.int(1, 0x7fffffff), patch.noise?.color ?? "white", patch.noise?.density ?? 30, sr);
    }

    // An accent shortens the amp decay as well as opening the filter. On a 303
    // that is most of why an accented step reads as a different articulation
    // rather than just a louder one.
    const decayScale = note.accent ? (patch.accent?.decay ?? 1) : 1;
    const timeScale = card?.time ?? 1;
    const ae = patch.ampEnv ?? {};
    this.ampEnv = makeEnv(ae, sr, [0.01, 0.2, 0.7, 0.4, 1.5], decayScale, timeScale);
    const fe = filterDecay === undefined ? (patch.filterEnv ?? ae) : { ...(patch.filterEnv ?? ae), d: filterDecay };
    this.filtEnv = makeEnv(fe, sr, [0.01, 0.3, 0.5, 0.4, 1.5], 1, timeScale);

    if (patch.filter?.model === "ladder") {
      this.ladderL = new Ladder();
      this.ladderR = new Ladder();
    }
    const drift = patch.analog?.drift ?? 0;
    if (drift > 0) {
      // a fork reads the voice's stream without advancing it, so turning
      // drift on changes nothing else about the voice
      this.driftRng = rng.fork(0xd21f7);
      this.driftCents = drift;
      for (const group of this.slots) {
        for (const s of group) {
          s.drift = drift * 0.7 * this.driftRng.bi();
          s.driftRatio = Math.pow(2, s.drift / 1200);
        }
      }
    }
    this.vcaDrive = Math.max(0, patch.analog?.drive ?? 0);

    if (patch.pitchEnv) {
      this.pitchEnv = makeEnv(patch.pitchEnv, sr, [0.001, 0.08, 0, 0.05, 2.5]);
    }
    this.fmSpecs = oscs.map((o) => o.fm);

    this.lfos = (patch.lfo ?? []).map((l, i) => new Lfo({
      rate: l.rate ?? 5,
      shape: l.shape ?? "sine",
      depth: l.depth ?? 0,
      target: l.target ?? "pitch",
      delay: l.delay ?? 0,
    }, rng.int(1, 0x7fffffff) + i));
  }

  private fmSpecs: (FmSpec | undefined)[];

  private withSync(slots: UnisonSlot[], o: OscSpec, sync: SyncSpec | undefined): UnisonSlot[] {
    if (sync) for (const s of slots) s.sync = new SyncOsc(o.wave, s.osc.phase);
    return slots;
  }

  /**
   * One step of each copy's drift: an Ornstein–Uhlenbeck walk, which wanders
   * but is always pulled back towards true pitch, with a time constant of
   * about three seconds and a standard deviation of `analog.drift` cents.
   * Slow on purpose: at under a second, unison copies swam against each other
   * and a held chord audibly wobbled, where a warm oscillator only wanders.
   */
  private stepDrift(): void {
    const theta = 0.3;
    const dt = DRIFT_BLOCK / this.sr;
    // bi() is uniform with variance 1/3; scale it to unit variance
    const kick = this.driftCents * Math.sqrt(2 * theta * dt * 3);
    const pull = 1 - theta * dt;
    const rng = this.driftRng!;
    for (const group of this.slots) {
      for (const s of group) {
        s.drift = s.drift * pull + kick * rng.bi();
        s.driftRatio = Math.pow(2, s.drift / 1200);
      }
    }
  }
  /** per oscillator group, the Shepard stack that replaces its unison slots */
  private shepards: (ShepardState | undefined)[] = [];

  /** Seven saws at the JP-8000's offsets, centre and sides mixed by Szabo's gain curves. */
  private supersawSlots(o: OscSpec, rng: Rng): UnisonSlot[] {
    const x = clamp(o.supersaw ?? 0.3, 0, 1);
    const detune = supersawDetune(x);
    // Szabo's mix curves, evaluated at a fixed mix of 0.75: sides slightly
    // louder than the centre, which is where the hardware's default sat.
    const mix = 0.75;
    const centre = -0.55366 * mix + 0.99785;
    const side = -0.73764 * mix * mix + 1.2841 * mix + 0.044372;
    const norm = 1 / Math.sqrt(centre * centre + 6 * side * side);
    const stereo = o.stereo ?? 0.6;
    const base = Math.pow(2, ((o.semis ?? 0) * 100 + (o.detune ?? 0)) / 1200);
    return SUPERSAW_OFFSETS.map((off, u) => {
      const rel = (u / 6) * 2 - 1;
      // alternate sides so neighbouring detunes do not stack on one channel
      const pan = (u % 2 === 0 ? rel : -rel) * stereo;
      const [pl, pr] = panGains(pan);
      return {
        osc: new Osc(o.wave, startPhase(o, rng)),
        detuneRatio: base * (1 + off * detune),
        panL: pl,
        panR: pr,
        level: (o.level ?? 1) * (off === 0 ? centre : side) * norm,
        modPhase: 0,
        modLast: 0,
        ringPhase: 0,
        drift: 0,
        driftRatio: 1,
      };
    });
  }

  get done(): boolean { return this.ampEnv.done; }

  /**
   * Take over a new note without retriggering the envelope — the legato half of
   * a monophonic patch. `glideSec` of 0 snaps the pitch; anything else ramps it.
   */
  retarget(note: ScheduledNote, glideSec: number): void {
    this.note = note;
    this.noteAge = 0;
    this.targetMidi = note.midi;
    this.glideRate = glideSec > 0 ? Math.abs(this.targetMidi - this.midi) / (glideSec * this.sr) : Infinity;
    this.released = false;
  }

  release(): void {
    this.ampEnv.release();
    this.filtEnv.release();
    this.pitchEnv?.release();
    this.released = true;
  }

  /**
   * advances one sample, accumulating into out[]; `bendCents` is the track's
   * pitch lane and `filterHz` its filter lane (Hz added to the patch cutoff).
   * `resonance` and `envMod`, when given, replace the patch filter's `q` and
   * `envAmount` for this sample: the other two knobs of a 303.
   */
  tick(out: [number, number], bendCents = 0, filterHz = 0, resonance?: number, envMod?: number): void {
    const p = this.patch;
    const f = p.filter ?? {};
    let pitchMod = bendCents, filterMod = filterHz, ampMod = 1, panMod = 0, widthMod = 0, syncMod = 0;

    for (let i = 0; i < this.lfos.length; i++) {
      const spec = p.lfo![i];
      const v = this.lfos[i].tick(this.sr, this.elapsed);
      switch (spec.target ?? "pitch") {
        case "pitch": pitchMod += v * (spec.depth ?? 0); break;
        case "filter": filterMod += v * (spec.depth ?? 0); break;
        case "amp": ampMod *= 1 - (spec.depth ?? 0) * 0.5 * (1 - v); break;
        case "pan": panMod += v * (spec.depth ?? 0); break;
        case "width": widthMod += v * (spec.depth ?? 0); break;
        case "sync": syncMod += v * (spec.depth ?? 0); break;
      }
    }
    if (this.driftRng && this.driftClock++ % DRIFT_BLOCK === 0) this.stepDrift();

    if (this.midi !== this.targetMidi) {
      const d = this.targetMidi - this.midi;
      const step = Math.min(Math.abs(d), this.glideRate);
      this.midi += Math.sign(d) * step;
    }

    if (this.pitchEnv) pitchMod += this.pitchEnv.tick() * this.patch.pitchEnv!.amount * 100;
    const nb = this.note.bend;
    if (nb) {
      // holds its end value through the release, so a dive does not snap back
      const x = nb.to > nb.from ? clamp((this.noteAge - nb.from) / (nb.to - nb.from), 0, 1) : (this.noteAge >= nb.to ? 1 : 0);
      pitchMod += nb.semis * 100 * (nb.scoop ? 1 - x : x);
    }
    this.noteAge++;
    if (this.card) pitchMod += this.card.cents;
    const baseFreq = midiToHz(this.midi) * Math.pow(2, pitchMod / 1200);
    const fEnv = this.filtEnv.tick();
    const aEnv = this.ampEnv.tick();

    const keyTrack = (f.keyTrack ?? 0) * (midiToHz(this.midi) - midiToHz(60));
    const accentFilter = this.note.accent ? (p.accent?.filter ?? 0) : 0;
    let cutoff = (f.cutoff ?? 20000) + fEnv * (envMod ?? f.envAmount ?? 0) + filterMod + keyTrack + accentFilter;
    if (f.velocity) cutoff += f.velocity * this.note.velocity;
    if (this.card) cutoff *= this.card.cutoff;

    let l = 0, r = 0;
    for (let g = 0; g < this.slots.length; g++) {
      const sh = this.shepards[g];
      if (sh) {
        // the bell is centred on the note, so its lowest partial sits
        // octaves/2 below it; the glide moves every partial through the bell
        const lowest = baseFreq * Math.pow(2, (this.oscSpecs[g].semis ?? 0) / 12 - sh.octaves / 2);
        sh.phase += sh.rate / this.sr;
        sh.phase -= Math.floor(sh.phase);
        let v = 0;
        for (let k = 0; k < sh.octaves; k++) {
          const pos = (k + sh.phase) / sh.octaves;
          const f = lowest * Math.pow(2, k + sh.phase);
          const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * pos);
          // every partial keeps ticking so its phase stays continuous; one
          // above Nyquist is simply not heard
          const y = sh.oscs[k].tick(Math.min(f, this.sr * 0.45), this.sr);
          if (f < this.sr * 0.45) v += y * w;
        }
        v *= sh.level;
        l += v * 0.7071;
        r += v * 0.7071;
        continue;
      }
      // PWM: a `width` LFO moves the duty cycle of `pulse` oscillators. Kept off
      // the extremes, where a pulse thins to nothing and then flips polarity.
      const width = clamp((this.oscSpecs[g].width ?? 0.5) + widthMod, 0.03, 0.97);
      const sync = this.syncSpecs[g];
      if (sync) {
        let semis = syncMod;
        if (sync.sweep) semis += sync.sweep * Math.exp((-4.6 * this.elapsed) / (sync.decay ?? 0.3));
        const ratio = clamp(sync.ratio, 0.25, 16) * Math.pow(2, semis / 12);
        for (const s of this.slots[g]) {
          const f = baseFreq * s.detuneRatio * s.driftRatio;
          const v = s.sync!.tick(f, Math.min(f * ratio, this.sr * 0.45), this.sr, width) * s.level;
          l += v * s.panL;
          r += v * s.panR;
        }
        continue;
      }
      const fm = this.fmSpecs[g];
      const ring = this.oscSpecs[g].ring;
      let index = 0;
      if (fm) {
        const floor = fm.floor ?? 0;
        const env = fm.decay ? floor + (1 - floor) * Math.exp((-4.6 * this.elapsed) / fm.decay) : 1;
        index = (fm.index ?? 0) * env;
      }
      for (const s of this.slots[g]) {
        const f = this.driftRng ? baseFreq * s.detuneRatio * s.driftRatio : baseFreq * s.detuneRatio;
        if (s.string) {
          const v = s.string.tick(f) * s.level;
          l += v * s.panL;
          r += v * s.panR;
          continue;
        }
        let pm = 0;
        if (fm) {
          const mf = fm.fixed ?? f * (fm.ratio ?? 1);
          s.modPhase += mf / this.sr;
          if (s.modPhase >= 1) s.modPhase -= Math.floor(s.modPhase);
          const m = Math.sin(2 * Math.PI * s.modPhase + (fm.feedback ?? 0) * 2.5 * s.modLast);
          s.modLast = m;
          // index in radians -> phase offset in cycles
          pm = (index * m) / (2 * Math.PI);
        }
        let v = s.osc.tick(f, this.sr, width, pm) * s.level;
        if (ring) {
          s.ringPhase += (ring.fixed ?? f * (ring.ratio ?? 1)) / this.sr;
          if (s.ringPhase >= 1) s.ringPhase -= Math.floor(s.ringPhase);
          const mix = clamp(ring.mix ?? 1, 0, 1);
          v *= 1 - mix + mix * Math.sin(2 * Math.PI * s.ringPhase);
        }
        l += v * s.panL;
        r += v * s.panR;
      }
    }
    if (this.noise) {
      const n = this.noise.tick() * (p.noise!.level ?? 0);
      l += n; r += n;
    }

    const type = f.type ?? "lp";
    const q = resonance ?? f.q ?? 0.2;
    if (this.ladderL && this.ladderR) {
      const slope = f.slope === 12 ? 12 : 24;
      const drive = f.drive ?? 0.5;
      l = this.ladderL.tick(l, cutoff, q, this.sr, type, slope, drive);
      r = this.ladderR.tick(r, cutoff, q, this.sr, type, slope, drive);
    } else if (f.drive) {
      l = this.filterL.tickDrive(l, cutoff, q, this.sr, type, f.drive);
      r = this.filterR.tickDrive(r, cutoff, q, this.sr, type, f.drive);
    } else {
      l = this.filterL.tick(l, cutoff, q, this.sr, type);
      r = this.filterR.tick(r, cutoff, q, this.sr, type);
    }
    if ((f.slope ?? 12) === 24 && !this.ladderL) {
      l = this.filterL2.tick(l, cutoff, q * 0.5, this.sr, type);
      r = this.filterR2.tick(r, cutoff, q * 0.5, this.sr, type);
    }
    if (this.vcaDrive > 0) {
      const d = this.vcaDrive;
      l = Math.tanh(l * d) / d;
      r = Math.tanh(r * d) / d;
    }

    const accentLevel = this.note.accent ? (p.accent?.level ?? 0.25) : 0;
    const amp = aEnv * clamp(this.note.velocity + accentLevel, 0, 1) * ampMod * (this.note.gain ?? 1);
    if (this.card && this.card.pan !== 0) {
      const [pl, pr] = panGains(this.card.pan + panMod);
      out[0] += l * amp * pl * Math.SQRT2;
      out[1] += r * amp * pr * Math.SQRT2;
    } else if (panMod !== 0) {
      const [pl, pr] = panGains(panMod);
      out[0] += l * amp * pl * 1.4;
      out[1] += r * amp * pr * 1.4;
    } else {
      out[0] += l * amp;
      out[1] += r * amp;
    }
    this.elapsed += 1 / this.sr;
  }

  private filterL2 = new SVF();
  private filterR2 = new SVF();
}

/**
 * Renders every note of one track through one patch into a dry stereo buffer.
 *
 * A patch with `layers` renders each layer as its own synth over the same
 * notes — own envelopes, own filter, own fx — and sums them. The parent's own
 * oscillators, if it has any, are one more layer; its `fx` are applied by the
 * caller, after the sum, like any patch's.
 */
export interface SynthRenderOptions {
  /** per-sample pitch bend in semitones, applied to every voice (a `pitch` lane) */
  bend?: Float32Array;
  /** per-sample Hz added to the patch's own filter cutoff, layers included (a `filter` lane) */
  filter?: Float32Array;
  /** per-sample replacement for the patch filter's `q`, 0..1 (a `resonance` lane) */
  resonance?: Float32Array;
  /** per-sample replacement for the patch filter's `envAmount`, in Hz (an `envMod` lane) */
  envMod?: Float32Array;
  /** filter envelope decay in seconds, read once per note at its onset (a `decay` lane) */
  decay?: Float32Array;
  /** source-timeline position of sample 0, for tempo-synced layer inserts */
  offset?: number;
  /** loop length in seconds, for layer inserts whose modulation must close a loop */
  period?: number;
}

export function renderSynth(
  patch: SynthPatch,
  notes: ScheduledNote[],
  totalSamples: number,
  sampleRate: number,
  seed: number,
  bpm = 120,
  opts: SynthRenderOptions = {},
): StereoBuffer {
  if (patch.layers?.length) {
    const hasOwn = (patch.osc?.length ?? 0) > 0 || (patch.noise?.level ?? 0) > 0;
    const out = hasOwn
      ? renderVoices({ ...patch, layers: undefined }, notes, totalSamples, sampleRate, seed, opts)
      : makeBuffer(totalSamples, sampleRate);
    const trim = dbToLin(patch.gain ?? 0);
    patch.layers.forEach((layer, i) => {
      const layerSeed = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
      const buf = renderSynth(layer, notes, totalSamples, sampleRate, layerSeed, bpm, opts);
      applyFx(buf, layer.fx, bpm, layerSeed ^ 0x2545f491, { offset: opts.offset, period: opts.period });
      addInto(out, buf, trim);
    });
    return out;
  }
  return renderVoices(patch, notes, totalSamples, sampleRate, seed, opts);
}

function renderVoices(
  patch: SynthPatch,
  notes: ScheduledNote[],
  totalSamples: number,
  sampleRate: number,
  seed: number,
  lanes: SynthRenderOptions = {},
): StereoBuffer {
  const { bend, filter, resonance, envMod, decay } = lanes;
  const out = makeBuffer(totalSamples, sampleRate);
  const glide = patch.glide ?? 0;
  const mono = !!patch.mono || glide > 0;
  const maxVoices = mono ? 1 : (patch.voices ?? 24);
  const trim = dbToLin(patch.gain ?? 0);
  const rng = new Rng(seed);
  const slop = clamp(patch.analog?.slop ?? 0, 0, 1);
  const voicePan = mono ? 0 : clamp(patch.voicePan ?? 0, 0, 1);
  const cards = slop > 0 || voicePan > 0
    ? makeCards(mono ? 1 : Math.min(maxVoices, 8), slop, voicePan, seed)
    : undefined;
  let dealt = 0;

  const sorted = [...notes].sort((a, b) => a.start - b.start);
  // A slid note is legato: its gate stays open until the next note starts.
  // Without this the note releases at its written duration and the voice is
  // already dying when the note it was supposed to bend into arrives, so a
  // `-` step with any gate under 1.0 would just sound like two notes.
  if (mono) {
    for (let i = 0; i < sorted.length - 1; i++) {
      if (sorted[i].slide && sorted[i].end < sorted[i + 1].start) {
        sorted[i] = { ...sorted[i], end: sorted[i + 1].start };
      }
    }
  }
  let nextNote = 0;
  const active: Voice[] = [];
  const acc: [number, number] = [0, 0];
  /** in mono mode, whether the note now sounding was marked to slide onward */
  let slideFromPrevious = false;

  for (let i = 0; i < totalSamples; i++) {
    while (nextNote < sorted.length && sorted[nextNote].start <= i) {
      const n = sorted[nextNote++];
      // Monophonic legato: if the note that is sounding was marked `-`, the
      // running voice bends into this one instead of retriggering. That is the
      // whole trick behind an acid line.
      const running = active[active.length - 1];
      if (mono && slideFromPrevious && running && !running.released) {
        running.retarget(n, glide);
        slideFromPrevious = !!n.slide;
        continue;
      }
      if (active.length >= maxVoices) {
        // steal the oldest already-releasing voice, else the oldest voice
        let victim = active.findIndex((v) => v.released);
        if (victim < 0) victim = 0;
        active.splice(victim, 1);
      }
      const card = cards ? cards[(n.deal ?? dealt++) % cards.length] : undefined;
      // The decay knob is read when the note is struck: an envelope already
      // running keeps the time it started with, as a slid note keeps its envelope.
      const filterDecay = decay && decay.length ? Math.max(0.001, decay[Math.min(i, decay.length - 1)]) : undefined;
      active.push(new Voice(patch, n, sampleRate, rng.fork((n.seedStart ?? n.start) + n.midi), card, filterDecay));
      slideFromPrevious = !!n.slide;
    }

    acc[0] = 0; acc[1] = 0;
    const bendCents = bend && i < bend.length ? bend[i] * 100 : 0;
    const filterHz = filter && i < filter.length ? filter[i] : 0;
    const res = resonance && i < resonance.length ? clamp(resonance[i], 0, 1) : undefined;
    const env = envMod && i < envMod.length ? Math.max(0, envMod[i]) : undefined;
    for (let v = active.length - 1; v >= 0; v--) {
      const voice = active[v];
      if (!voice.released && i >= voice.note.end) voice.release();
      voice.tick(acc, bendCents, filterHz, res, env);
      if (voice.done) active.splice(v, 1);
    }
    out.left[i] = acc[0] * trim;
    out.right[i] = acc[1] * trim;
  }
  return out;
}
