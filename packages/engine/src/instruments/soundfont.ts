/**
 * SoundFont instruments, rendered by shelling out to FluidSynth.
 *
 * This is the escape hatch for sounds subtractive synthesis will not convincingly
 * produce — choir, harpsichord, bass flute, timpani. Optional: if fluidsynth is
 * not installed the track degrades to a warning and silence rather than failing
 * the whole render.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dbToLin, makeBuffer, type StereoBuffer } from "../dsp.js";
import type { ScheduledNote } from "./synth.js";
import { decodeWav } from "../util/wav.js";
import type { SoundfontPatch } from "../types/index.js";

let cachedAvailable: boolean | null = null;
let cachedBackendFingerprint: string | undefined;

export function fluidsynthAvailable(): boolean {
  if (cachedAvailable !== null) return cachedAvailable;
  const r = spawnSync("fluidsynth", ["--version"], { encoding: "utf8" });
  cachedAvailable = r.status === 0;
  return cachedAvailable;
}

/** Version string used to invalidate cached stems when the external renderer changes. */
export function fluidsynthFingerprint(): string {
  if (cachedBackendFingerprint !== undefined) return cachedBackendFingerprint;
  const r = spawnSync("fluidsynth", ["--version"], { encoding: "utf8" });
  cachedBackendFingerprint = r.status === 0
    ? `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim()
    : "unavailable";
  return cachedBackendFingerprint;
}

const BEND_CENTRE = 8192;
const BEND_RANGE = 2;
/** seconds a released note keeps ringing on its channel before a new bend may move it */
const RING_GUARD = 1.5;

interface ChannelSlot { channel: number; key: number; bend: number; setBend: boolean }

/**
 * Pitch bend is per channel, so a microtonal note gets a channel of its own
 * for as long as it sounds. Notes that share a bend share a channel; a note
 * needing a different one takes a channel whose notes have all rung out, or
 * failing that the one that went quiet longest ago. Channel 10 is the GM drum
 * channel and is skipped. A track with no microtonal notes is written on
 * channel 1 alone, exactly as before.
 */
function assignChannels(notes: ScheduledNote[], sampleRate: number): ChannelSlot[] {
  const split = notes.map((n) => {
    const key = Math.max(0, Math.min(127, Math.round(n.midi)));
    const cents = (n.midi - key) * 100;
    const bend = Math.max(0, Math.min(16383, Math.round(BEND_CENTRE + (cents / (BEND_RANGE * 100)) * 8192)));
    return { key, bend };
  });
  if (split.every((x) => x.bend === BEND_CENTRE)) {
    return split.map((x) => ({ channel: 0, key: x.key, bend: BEND_CENTRE, setBend: false }));
  }
  const pool = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  const state = pool.map(() => ({ bend: BEND_CENTRE, busyUntil: -Infinity }));
  const guard = RING_GUARD * sampleRate;
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].start - notes[b].start || a - b);
  const out: ChannelSlot[] = new Array(notes.length);
  for (const i of order) {
    const n = notes[i];
    const { key, bend } = split[i];
    let pick = state.findIndex((c) => c.bend === bend && c.busyUntil > n.start);
    if (pick < 0) pick = state.findIndex((c) => c.bend === bend);
    if (pick < 0) pick = state.findIndex((c) => c.busyUntil <= n.start);
    if (pick < 0) {
      pick = 0;
      for (let c = 1; c < state.length; c++) if (state[c].busyUntil < state[pick].busyUntil) pick = c;
    }
    const c = state[pick];
    const setBend = c.bend !== bend;
    c.bend = bend;
    c.busyUntil = Math.max(c.busyUntil, n.end + guard);
    out[i] = { channel: pool[pick], key, bend, setBend };
  }
  return out;
}

/** Writes a type-0 MIDI file containing one track's notes. */
export function writeMidi(notes: ScheduledNote[], sampleRate: number, program: number, bank: number, path: string): void {
  const ppq = 480;
  const usPerQuarter = 500000; // fixed 120bpm; note times are converted from samples
  const secToTicks = (sec: number) => Math.round((sec * 1e6 * ppq) / usPerQuarter);

  /**
   * `order` breaks ties within a tick and must be explicit. Sorting by the raw
   * status byte puts Note On (0x90) before Program Change (0xC0), so any note
   * starting at tick 0 sounds on the default program - i.e. every instrument
   * renders as Grand Piano. Setup first, then note-offs (freeing voices before
   * they are reused), then note-ons.
   */
  const ORDER = { setup: 0, off: 1, bend: 2, on: 3 } as const;
  type Ev = { tick: number; order: number; data: number[] };
  const events: Ev[] = [];
  const channels = assignChannels(notes, sampleRate);
  const used = [...new Set(channels.map((c) => c.channel))].sort((a, b) => a - b);
  if (!used.length) used.push(0);
  for (const ch of used) {
    events.push({ tick: 0, order: ORDER.setup, data: [0xb0 | ch, 0x00, bank >> 7] });
    events.push({ tick: 0, order: ORDER.setup, data: [0xb0 | ch, 0x20, bank & 0x7f] });
    events.push({ tick: 0, order: ORDER.setup, data: [0xc0 | ch, program & 0x7f] });
    if (channels.some((c) => c.bend !== BEND_CENTRE)) {
      // pitch-bend range: RPN 0 = 2 semitones, so a 14-bit bend is ±200 cents
      events.push({ tick: 0, order: ORDER.setup, data: [0xb0 | ch, 101, 0] });
      events.push({ tick: 0, order: ORDER.setup, data: [0xb0 | ch, 100, 0] });
      events.push({ tick: 0, order: ORDER.setup, data: [0xb0 | ch, 6, BEND_RANGE] });
      events.push({ tick: 0, order: ORDER.setup, data: [0xb0 | ch, 38, 0] });
    }
  }
  notes.forEach((n, i) => {
    const { channel: ch, key, bend, setBend } = channels[i];
    const on = secToTicks(n.start / sampleRate);
    const off = Math.max(on + 1, secToTicks(n.end / sampleRate));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
    if (setBend) events.push({ tick: on, order: ORDER.bend, data: [0xe0 | ch, bend & 0x7f, (bend >> 7) & 0x7f] });
    events.push({ tick: on, order: ORDER.on, data: [0x90 | ch, key, vel] });
    events.push({ tick: off, order: ORDER.off, data: [0x80 | ch, key, 0] });
  });
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const bytes: number[] = [];
  const vlq = (v: number) => {
    const stack = [v & 0x7f];
    v >>= 7;
    while (v > 0) { stack.unshift((v & 0x7f) | 0x80); v >>= 7; }
    return stack;
  };
  // tempo meta
  bytes.push(...vlq(0), 0xff, 0x51, 0x03,
    (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff);
  let last = 0;
  for (const e of events) {
    bytes.push(...vlq(e.tick - last), ...e.data);
    last = e.tick;
  }
  bytes.push(...vlq(0), 0xff, 0x2f, 0x00);

  const header = Buffer.alloc(14);
  header.write("MThd", 0, "ascii");
  header.writeUInt32BE(6, 4);
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(1, 10);
  header.writeUInt16BE(ppq, 12);
  const trkHeader = Buffer.alloc(8);
  trkHeader.write("MTrk", 0, "ascii");
  trkHeader.writeUInt32BE(bytes.length, 4);
  writeFileSync(path, Buffer.concat([header, trkHeader, Buffer.from(bytes)]));
}

export function renderSoundfont(
  patch: SoundfontPatch,
  notes: ScheduledNote[],
  totalSamples: number,
  sampleRate: number,
  projectRoot: string,
  warnings: string[],
): StereoBuffer {
  const out = makeBuffer(totalSamples, sampleRate);
  if (!notes.length) return out;

  if (!fluidsynthAvailable()) {
    warnings.push(
      `soundfont instrument "${patch.name ?? patch.sf2}" skipped: fluidsynth is not installed ` +
      `(brew install fluidsynth). The track rendered as silence.`,
    );
    return out;
  }
  const sf2 = resolve(projectRoot, patch.sf2);
  if (!existsSync(sf2)) {
    warnings.push(`soundfont file not found: ${sf2}. The track rendered as silence.`);
    return out;
  }

  const tmp = mkdtempSync(join(tmpdir(), "oubliette-sf-"));
  try {
    const mid = join(tmp, "part.mid");
    const wav = join(tmp, "part.wav");
    writeMidi(notes, sampleRate, patch.program, patch.bank ?? 0, mid);
    execFileSync("fluidsynth", [
      "-ni", "-g", "0.8", "-r", String(sampleRate),
      "-O", "s16", "-T", "wav", "-F", wav,
      // FluidSynth applies its own reverb and chorus by default. Leaving them on
      // would put a second, uncontrolled reverb on every soundfont track and
      // decorrelate the stereo image, defeating the theme's shared hall. The
      // score's own reverb send is the only reverb these tracks get.
      "-o", "synth.reverb.active=no",
      "-o", "synth.chorus.active=no",
      // writeMidi sends the bank as MSB (bank >> 7) + LSB (bank & 0x7f). FluidSynth's
      // default "gs" mode reads only the MSB, so any bank under 128 collapsed to
      // bank 0. "mma" reads MSB * 128 + LSB, which is exactly what we write; bank 0
      // (every GM preset) renders identically either way.
      "-o", "synth.midi-bank-select=mma",
      sf2, mid,
    ], { stdio: "pipe" });
    const rendered = decodeWav(readFileSync(wav));
    const n = Math.min(totalSamples, rendered.length);
    out.left.set(rendered.left.subarray(0, n));
    out.right.set(rendered.right.subarray(0, n));
    // The patch's own trim, as on every other backend: it is what lets a
    // preset carry a calibrated level.
    const trim = dbToLin(patch.gain ?? 0);
    if (trim !== 1) {
      for (let i = 0; i < n; i++) { out.left[i] *= trim; out.right[i] *= trim; }
    }
  } catch (err) {
    warnings.push(`fluidsynth failed for "${patch.name ?? patch.sf2}": ${(err as Error).message}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return out;
}
