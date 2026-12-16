/** Minimal RIFF/WAVE reader and writer (8-, 16- and 24-bit PCM, 32-bit float). */

import { makeBuffer, type StereoBuffer } from "../dsp.js";
import { Rng } from "./rng.js";

export type BitDepth = 16 | 24 | 32;

export interface WavOptions {
  /**
   * A loop written to a `smpl` chunk: `[start, end)` in frames. Godot's WAV
   * loader reads `end` as exclusive, which is what is written here (the RIFF
   * spec calls it inclusive); the pack manifest carries the same numbers.
   */
  loop?: [number, number];
  /** seed for TPDF dither when quantising to 16 or 24 bits; omit for none */
  dither?: number;
}

export function encodeWav(buf: StereoBuffer, bitDepth: BitDepth = 16, opts: WavOptions = {}): Buffer {
  const channels = 2;
  const bytesPerSample = bitDepth === 32 ? 4 : bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = buf.length * blockAlign;
  const smplSize = opts.loop ? 36 + 24 : 0;
  const extra = opts.loop ? 8 + smplSize : 0;
  const out = Buffer.alloc(44 + dataSize + extra);

  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + dataSize + extra, 4);
  out.write("WAVE", 8, "ascii");
  out.write("fmt ", 12, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(bitDepth === 32 ? 3 : 1, 20); // 3 = IEEE float
  out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(buf.sampleRate, 24);
  out.writeUInt32LE(buf.sampleRate * blockAlign, 28);
  out.writeUInt16LE(blockAlign, 32);
  out.writeUInt16LE(bitDepth, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(dataSize, 40);

  let o = 44;
  // TPDF dither: the difference of two uniform draws, one LSB peak to peak each.
  // Exact zeros stay digital silence, so pre-roll, post-roll and silent
  // stems are silent in the file too.
  const rng = opts.dither !== undefined && bitDepth !== 32 ? new Rng(opts.dither >>> 0 || 1) : undefined;
  const lsb = bitDepth === 24 ? 1 / 8388607 : 1 / 32767;
  for (let i = 0; i < buf.length; i++) {
    for (const ch of [buf.left, buf.right]) {
      const d = rng && ch[i] !== 0 ? (rng.next() - rng.next()) * lsb : 0;
      const s = Math.max(-1, Math.min(1, ch[i] + d));
      if (bitDepth === 32) {
        out.writeFloatLE(s, o); o += 4;
      } else if (bitDepth === 24) {
        const v = Math.round(s * 8388607);
        out.writeUInt8(v & 0xff, o);
        out.writeUInt8((v >> 8) & 0xff, o + 1);
        out.writeUInt8((v >> 16) & 0xff, o + 2);
        o += 3;
      } else {
        out.writeInt16LE(Math.round(s * 32767), o); o += 2;
      }
    }
  }
  if (opts.loop) {
    out.write("smpl", o, "ascii");
    out.writeUInt32LE(smplSize, o + 4);
    const b = o + 8;
    out.writeUInt32LE(0, b);                                       // manufacturer
    out.writeUInt32LE(0, b + 4);                                   // product
    out.writeUInt32LE(Math.round(1e9 / buf.sampleRate), b + 8);    // sample period, ns
    out.writeUInt32LE(60, b + 12);                                 // MIDI unity note
    out.writeUInt32LE(0, b + 16);                                  // pitch fraction
    out.writeUInt32LE(0, b + 20);                                  // SMPTE format
    out.writeUInt32LE(0, b + 24);                                  // SMPTE offset
    out.writeUInt32LE(1, b + 28);                                  // loop count
    out.writeUInt32LE(0, b + 32);                                  // sampler data
    out.writeUInt32LE(0, b + 36);                                  // cue point id
    out.writeUInt32LE(0, b + 40);                                  // type: forward
    out.writeUInt32LE(opts.loop[0], b + 44);
    out.writeUInt32LE(opts.loop[1], b + 48);
    out.writeUInt32LE(0, b + 52);                                  // fraction
    out.writeUInt32LE(0, b + 56);                                  // play count: forever
  }
  return out;
}

/** The first `smpl` loop of a WAV file, as written by `encodeWav`. */
export function readWavLoop(data: Buffer): [number, number] | undefined {
  let pos = 12;
  while (pos + 8 <= data.length) {
    const id = data.toString("ascii", pos, pos + 4);
    const size = data.readUInt32LE(pos + 4);
    if (id === "smpl" && size >= 60 && data.readUInt32LE(pos + 8 + 28) > 0) {
      return [data.readUInt32LE(pos + 8 + 44), data.readUInt32LE(pos + 8 + 48)];
    }
    pos += 8 + size + (size % 2);
  }
  return undefined;
}

export function decodeWav(data: Buffer): StereoBuffer {
  if (data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("not a RIFF/WAVE file");
  }
  let pos = 12;
  let format = 1, channels = 2, sampleRate = 44100, bits = 16;
  let dataStart = -1, dataLen = 0;
  while (pos + 8 <= data.length) {
    const id = data.toString("ascii", pos, pos + 4);
    const size = data.readUInt32LE(pos + 4);
    if (id === "fmt ") {
      format = data.readUInt16LE(pos + 8);
      channels = data.readUInt16LE(pos + 10);
      sampleRate = data.readUInt32LE(pos + 12);
      bits = data.readUInt16LE(pos + 22);
    } else if (id === "data") {
      dataStart = pos + 8;
      dataLen = size;
    }
    pos += 8 + size + (size % 2);
  }
  if (dataStart < 0) throw new Error("no data chunk");

  const bytes = format === 3 ? 4 : bits / 8;
  const frames = Math.floor(dataLen / (bytes * channels));
  const out = makeBuffer(frames, sampleRate);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const o = dataStart + (i * channels + c) * bytes;
      let v: number;
      if (format === 3) v = data.readFloatLE(o);
      else if (bits === 24) {
        const raw = data.readUInt8(o) | (data.readUInt8(o + 1) << 8) | (data.readInt8(o + 2) << 16);
        v = raw / 8388608;
      } else if (bits === 32) v = data.readInt32LE(o) / 2147483648;
      else v = data.readInt16LE(o) / 32768;
      if (c === 0) out.left[i] = v;
      if (c === 1 || channels === 1) out.right[i] = v;
    }
  }
  return out;
}
