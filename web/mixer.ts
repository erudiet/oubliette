import {
  createDirector,
  type TickEvent,
  type ScheduledPlan,
  type DirectorAction,
} from "../packages/engine/dist/adaptive/director.js";
import {
  MIX_BLOCK,
  entryRampStart,
  entryRampGain,
  fadeInGain,
  fadeOutGain,
  stemFrame,
  exitRegion,
} from "../packages/engine/dist/adaptive/conductor.js";
import type { ThemeManifest } from "../packages/engine/dist/adaptive/export.js";

type State = ThemeManifest["states"][number];
type Layer = State["layers"][number];
export type Scenario = ThemeManifest["scenarios"][number];
type Bank = Map<string, Int16Array>;

class Voice {
  stop = Infinity;
  exit = Infinity;
  tail?: Int16Array;
  tailIndex = 0;
  fadeOut = 0;
  boundary = Infinity;
  readonly layout;
  readonly ramp;
  readonly data;
  monitor = 1;
  level = 0;
  target = 0;
  change = 0;
  duration = 0;

  constructor(
    readonly bank: Bank,
    readonly file: Layer["file"],
    readonly start: number,
    readonly offset = 0,
    readonly fadeIn = 0,
    readonly state?: State,
    readonly layer?: Layer,
  ) {
    this.data = bank.get(file.path)!;
    this.layout = {
      intro: file.introFrames ?? 0,
      length: state?.frames ?? file.frames,
      loop: state?.loop ?? false,
    };
    this.ramp = entryRampStart(start, offset);
    if (!this.layout.loop) this.stop = start + file.frames - file.preRoll;
  }

  layerGain(t: number) {
    if (!this.duration) return this.target;
    const x = (t - this.change) / this.duration;
    return this.target
      ? this.level + (1 - this.level) * fadeInGain(x)
      : this.level * fadeOutGain(x);
  }

  gain(t: number) {
    let g = this.layerGain(t) * entryRampGain(this.ramp, t);
    if (this.fadeIn) g *= fadeInGain((t - this.start) / this.fadeIn);
    if (this.fadeOut) g *= fadeOutGain((t - this.boundary) / this.fadeOut);
    return g;
  }

  leave(plan: ScheduledPlan) {
    this.boundary = plan.boundary;
    this.fadeOut = plan.sourceFadeFrames;
    if (plan.sourceExits && this.layout.loop) {
      const exits = this.layer!.exits;
      const region = exitRegion(
        exits?.regions,
        this.boundary - this.start + this.offset,
        this.layout.length,
      );
      if (region) {
        this.exit = this.boundary;
        this.tail = region === "tail" ? this.data : this.bank.get(exits!.path);
        this.tailIndex = region === "tail" ? this.file.loopEnd! : region.start;
        this.stop =
          this.exit +
          (region === "tail" ? this.file.tailFrames : region.frames);
      } else this.fadeOut = MIX_BLOCK;
    }
    if (this.fadeOut)
      this.stop = Math.min(this.stop, this.boundary + this.fadeOut);
  }

  mix(
    left: Float32Array,
    right: Float32Array,
    frame: number,
    begin: number,
    end: number,
    audible: boolean,
  ) {
    const first = Math.max(frame, this.start);
    const last = Math.min(frame + end - begin, this.stop);
    if (first >= last) return;
    // Monitor changes are independent of the score's scheduled fades.
    const target = Number(audible);
    const from = this.monitor;
    const step = Math.sign(target - from) / MIX_BLOCK;
    this.monitor = Math.max(0, Math.min(1, from + step * (last - first)));
    if (!from && !target) return;
    const g0 = this.gain(first) / 32768;
    const g1 = this.gain(last) / 32768;
    if (!g0 && !g1) return;
    const slope = (g1 - g0) / (last - first);
    for (let t = first; t < last; t++) {
      const tail = t >= this.exit;
      const data = tail ? this.tail! : this.data;
      const j =
        2 *
        (tail
          ? this.tailIndex + t - this.exit
          : this.file.preRoll +
            stemFrame(this.layout, t - this.start + this.offset, this.offset));
      const monitor = Math.max(0, Math.min(1, from + step * (t - first)));
      const g = (g0 + (t - first) * slope) * monitor;
      const i = begin + t - frame;
      left[i] += data[j] * g;
      right[i] += data[j + 1] * g;
    }
  }
}

export class Mixer {
  private muted = new Set<string>();
  private solo = new Set<string>();

  monitor(muted: string[], solo: string[]) {
    this.muted = new Set(muted);
    this.solo = new Set(solo);
  }

  private audible(voice: Voice) {
    const name = voice.layer?.name;
    if (name === undefined) return !this.solo.size;
    return !this.muted.has(name) && (!this.solo.size || this.solo.has(name));
  }

  private director;
  private now = 0;
  private plan?: ScheduledPlan;
  private arrival = 0;
  private voices: Voice[] = [];
  private visit: Voice[] = [];
  private events: TickEvent[];
  private pending: DirectorAction[] = [];
  frame = 0;
  state = "";
  start = 0;
  next = "";
  notice = "";
  noticeUntil = 0;
  readonly end;

  constructor(
    readonly theme: ThemeManifest,
    readonly rate: number,
    readonly bank: Bank,
    start: string,
    intensity: number,
    scenario?: Scenario,
  ) {
    this.director = createDirector(theme, {
      sampleRate: rate,
      start,
      intensity,
    });
    this.events = (scenario?.events ?? [])
      .map((e) => ({ ...e, frame: Math.round(e.at * rate) }))
      .sort((a, b) => a.frame - b.frame);
    this.end = scenario ? Math.round(scenario.duration * rate) : Infinity;
  }

  send(event: Omit<TickEvent, "frame">) {
    this.events.push({ ...event, frame: this.now });
  }

  private advance() {
    while (this.now <= this.frame + MIX_BLOCK) {
      const batch = [];
      while (this.events.length && this.events[0].frame <= this.now)
        batch.push(this.events.shift()!);
      for (const a of this.director.tick(batch)) {
        if (a.type === "cue") {
          const cue = this.theme.cues.find((c) => c.name === a.cue)!;
          const v = new Voice(this.bank, cue.file, a.frame);
          v.monitor = Number(this.audible(v));
          v.target = 1;
          this.voices.push(v);
          if (a.via === "fire") {
            this.notice = a.cue;
            this.noticeUntil = a.frame + this.rate * 1.5;
          }
        } else this.pending.push(a);
      }
      this.now += MIX_BLOCK;
    }
    // A tick can report several different musical boundaries in decision order.
    if (this.pending.length > 1) this.pending.sort((a, b) => a.frame - b.frame);
  }

  private applyDueActions() {
    while (this.pending.length && this.pending[0].frame <= this.frame) {
      const a = this.pending.shift()!;
      switch (a.type) {
        case "schedule":
          this.plan = a.plan;
          this.next = a.to;
          break;
        case "cancel":
          this.next = "";
          break;
        case "commit":
          this.arrival = this.plan!.destFadeFrames;
          for (const v of this.visit) v.leave(this.plan!);
          break;
        case "enter": {
          this.next = "";
          this.state = a.state;
          this.start = a.frame - a.offset;
          const s = this.theme.states.find((s) => s.name === a.state)!;
          this.visit = s.layers.map((l) => {
            const v = new Voice(
              this.bank,
              l.file,
              a.frame,
              a.offset,
              this.arrival,
              s,
              l,
            );
            v.monitor = Number(this.audible(v));
            v.target = Number(a.layers.includes(l.name));
            return v;
          });
          this.voices.push(...this.visit);
          break;
        }
        case "layer": {
          const v = this.visit.find((v) => v.layer!.name === a.layer)!;
          v.level = v.layerGain(a.frame);
          v.change = a.frame;
          v.target = Number(a.on);
          v.duration = Math.round(
            (a.on ? v.layer!.fadeIn : v.layer!.fadeOut) *
              this.theme.samplesPerBeat,
          );
          break;
        }
        case "skip":
          this.notice = a.cue + " · " + a.reason;
          this.noticeUntil = this.frame + this.rate * 1.5;
          break;
      }
    }
  }

  status() {
    // Include both sides of a crossfade in each layer meter.
    const levels: Record<string, number> = Object.create(null);
    for (const v of this.voices) {
      if (!v.layer || this.frame < v.start) continue;
      const name = v.layer.name;
      levels[name] = Math.hypot(levels[name] ?? 0, v.gain(this.frame) * v.monitor);
    }
    return {
      state: this.state,
      next: this.next,
      elapsed: this.frame / this.rate,
      beat: (this.frame - this.start) / this.theme.samplesPerBeat,
      intensity: this.director.intensity,
      levels,
      notice: this.frame < this.noticeUntil ? this.notice : "",
      ended: this.frame >= this.end,
    };
  }

  render(left: Float32Array, right: Float32Array) {
    for (let i = 0; i < left.length && this.frame < this.end;) {
      const offset = this.frame % MIX_BLOCK;
      if (!offset) this.advance();
      this.applyDueActions();
      // End the gain ramp at the event, even inside a Web Audio callback.
      const last = Math.min(
        i + (this.pending[0]?.frame ?? Infinity) - this.frame,
        left.length,
        i + MIX_BLOCK - offset,
        i + this.end - this.frame,
      );
      for (let k = this.voices.length - 1; k >= 0; k--) {
        const v = this.voices[k];
        if (v.stop <= this.frame) this.voices.splice(k, 1);
        else v.mix(left, right, this.frame, i, last, this.audible(v));
      }
      for (; i < last; i++, this.frame++) {
        const remaining = this.end - this.frame;
        const fade =
          remaining < 6 * this.rate
            ? Math.sin((Math.PI * remaining) / (12 * this.rate)) ** 2
            : 1;
        const gain = Math.min(1, this.frame / MIX_BLOCK) * fade;
        left[i] *= gain;
        right[i] *= gain;
      }
    }
  }
}
