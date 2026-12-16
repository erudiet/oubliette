/**
 * Objective analysis of a render.
 *
 * Numbers an agent can reason about, plus a spectrogram PNG it can look at.
 * An agent that cannot take audio composes by these alone; one that can still
 * uses them to find what to listen to and to check a change did what it meant.
 */

import { deflateSync } from "node:zlib";
import { Biquad, linToDb, type StereoBuffer } from "../dsp.js";

/* ---------------------------------- FFT ---------------------------------- */

/** In-place iterative radix-2 FFT. `re`/`im` length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/* -------------------------------- Loudness -------------------------------- */

/** ITU-R BS.1770 K-weighting: a shelf plus a highpass. */
function kWeight(buf: StereoBuffer): { left: Float32Array; right: Float32Array } {
  const sr = buf.sampleRate;
  const shelfL = new Biquad(); const shelfR = new Biquad();
  shelfL.setHighShelf(1500, 4, sr); shelfR.setHighShelf(1500, 4, sr);
  const hpL = new Biquad(); const hpR = new Biquad();
  hpL.setHighpass(38, 0.5, sr); hpR.setHighpass(38, 0.5, sr);
  const l = new Float32Array(buf.length);
  const r = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    l[i] = hpL.tick(shelfL.tick(buf.left[i]));
    r[i] = hpR.tick(shelfR.tick(buf.right[i]));
  }
  return { left: l, right: r };
}

/** Gated integrated loudness in LUFS. */
export function integratedLoudness(buf: StereoBuffer): number {
  const { left, right } = kWeight(buf);
  const sr = buf.sampleRate;
  const blockSize = Math.round(0.4 * sr);
  const hop = Math.round(0.1 * sr);
  if (buf.length < blockSize) return -Infinity;

  const blocks: number[] = [];
  for (let s = 0; s + blockSize <= buf.length; s += hop) {
    let sum = 0;
    for (let i = s; i < s + blockSize; i++) sum += left[i] * left[i] + right[i] * right[i];
    blocks.push(sum / blockSize);
  }
  const toLufs = (ms: number) => -0.691 + 10 * Math.log10(Math.max(ms, 1e-12));

  const abs = blocks.filter((m) => toLufs(m) > -70);
  if (!abs.length) return -Infinity;
  const relGate = toLufs(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const kept = abs.filter((m) => toLufs(m) > relGate);
  if (!kept.length) return -Infinity;
  return toLufs(kept.reduce((a, b) => a + b, 0) / kept.length);
}

/* -------------------------------- Metrics -------------------------------- */

export interface AudioMetrics {
  durationSec: number;
  sampleRate: number;
  peakDb: number;
  truePeakApproxDb: number;
  rmsDb: number;
  lufs: number;
  crestDb: number;
  /** -1 (out of phase) .. 1 (mono) */
  stereoCorrelation: number;
  /**
   * The same, measured below 200 Hz only. A club mix wants this near 1: a sub
   * or a pad whose bottom octave is wide cancels on a mono system and smears
   * the kick everywhere else.
   */
  lowStereoCorrelation: number;
  /** fraction of the file below -60 dBFS */
  silenceFraction: number;
  dcOffset: number;
  clippedSamples: number;
  spectralCentroidHz: number;
  bands: { sub: number; low: number; lowMid: number; mid: number; highMid: number; high: number; air: number };
  /**
   * Sensory roughness (Sethares' fit of Plomp and Levelt) summed over the
   * strongest spectral peaks, averaged over the file, normalised so the
   * roughest possible pair of equal sines is 1. A pure tone is 0, an octave
   * or a fifth low, a ♭2 cluster in the middle register high; a full
   * arrangement reads 1-4. It is fast beating inside a critical band, so a
   * voice a few cents out, which beats slowly, barely moves it, and close
   * voicings low in the bass read rough whatever the harmony. Compare
   * sections of one piece in the same register.
   */
  roughness: number;
  /** share of the spectral power below 40 Hz: the infrasonic weight no small speaker plays */
  subRatio: number;
}

/** The same measurements over one section of a render. */
export interface SectionMetrics {
  name: string;
  startSec: number;
  durSec: number;
  lufs: number;
  rmsDb: number;
  peakDb: number;
  roughness: number;
  subRatio: number;
  spectralCentroidHz: number;
}

const BAND_EDGES: [keyof AudioMetrics["bands"], number, number][] = [
  ["sub", 20, 60],
  ["low", 60, 200],
  ["lowMid", 200, 600],
  ["mid", 600, 2000],
  ["highMid", 2000, 5000],
  ["high", 5000, 10000],
  ["air", 10000, 20000],
];

/** L/R correlation of the signal under `hz`, via a fourth-order low-pass. */
function lowBandCorrelation(buf: StereoBuffer, hz: number): number {
  const sr = buf.sampleRate;
  const [l1, l2, r1, r2] = [new Biquad(), new Biquad(), new Biquad(), new Biquad()];
  for (const b of [l1, l2, r1, r2]) b.setLowpass(hz, 0.707, sr);
  let num = 0, el = 0, er = 0;
  for (let i = 0; i < buf.length; i++) {
    const l = l2.tick(l1.tick(buf.left[i]));
    const r = r2.tick(r1.tick(buf.right[i]));
    num += l * r; el += l * l; er += r * r;
  }
  return el > 1e-12 && er > 1e-12 ? num / Math.sqrt(el * er) : 1;
}

export function analyzeBuffer(buf: StereoBuffer): AudioMetrics {
  const n = buf.length;
  let peak = 0, sumSq = 0, sumL = 0, sumR = 0, clipped = 0;
  let corrNum = 0, corrL = 0, corrR = 0;
  for (let i = 0; i < n; i++) {
    const l = buf.left[i], r = buf.right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += l * l + r * r;
    sumL += l; sumR += r;
    if (Math.abs(l) >= 0.999 || Math.abs(r) >= 0.999) clipped++;
    corrNum += l * r; corrL += l * l; corrR += r * r;
  }
  const rms = Math.sqrt(sumSq / (2 * n || 1));

  const lowCorr = lowBandCorrelation(buf, 200);

  // silence fraction over 50 ms windows
  const win = Math.max(1, Math.round(0.05 * buf.sampleRate));
  let silentWindows = 0, windows = 0;
  for (let s = 0; s + win <= n; s += win) {
    let acc = 0;
    for (let i = s; i < s + win; i++) acc += buf.left[i] * buf.left[i] + buf.right[i] * buf.right[i];
    if (Math.sqrt(acc / (2 * win)) < 0.001) silentWindows++;
    windows++;
  }

  // averaged spectrum over evenly spaced windows
  const size = 4096;
  const spec = new Float64Array(size / 2);
  let frames = 0;
  const stride = Math.max(size, Math.floor(n / 60));
  for (let s = 0; s + size <= n; s += stride) {
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
      re[i] = ((buf.left[s + i] + buf.right[s + i]) * 0.5) * w;
    }
    fft(re, im);
    for (let k = 0; k < size / 2; k++) spec[k] += Math.hypot(re[k], im[k]);
    frames++;
  }
  if (frames) for (let k = 0; k < spec.length; k++) spec[k] /= frames;

  const binHz = buf.sampleRate / size;
  let cNum = 0, cDen = 0;
  const bands: Record<string, number> = {};
  for (const [name] of BAND_EDGES) bands[name] = 0;
  let totalEnergy = 0;
  for (let k = 1; k < spec.length; k++) {
    const hz = k * binHz;
    const mag = spec[k];
    cNum += hz * mag; cDen += mag;
    totalEnergy += mag;
    for (const [name, lo, hi] of BAND_EDGES) {
      if (hz >= lo && hz < hi) { bands[name] += mag; break; }
    }
  }
  for (const k of Object.keys(bands)) bands[k] = totalEnergy > 0 ? bands[k] / totalEnergy : 0;

  return {
    durationSec: n / buf.sampleRate,
    sampleRate: buf.sampleRate,
    peakDb: round(linToDb(peak)),
    truePeakApproxDb: round(linToDb(peak * 1.02)),
    rmsDb: round(linToDb(rms)),
    lufs: round(integratedLoudness(buf)),
    crestDb: round(linToDb(peak) - linToDb(rms)),
    stereoCorrelation: round(corrL && corrR ? corrNum / Math.sqrt(corrL * corrR) : 1, 3),
    lowStereoCorrelation: round(lowCorr, 3),
    silenceFraction: round(windows ? silentWindows / windows : 0, 3),
    dcOffset: round((sumL + sumR) / (2 * n || 1), 5),
    clippedSamples: clipped,
    spectralCentroidHz: Math.round(cDen ? cNum / cDen : 0),
    bands: {
      sub: round(bands.sub, 3), low: round(bands.low, 3), lowMid: round(bands.lowMid, 3),
      mid: round(bands.mid, 3), highMid: round(bands.highMid, 3), high: round(bands.high, 3),
      air: round(bands.air, 3),
    },
    ...(() => {
      const c = spectralCharacter(buf, 0, n);
      return { roughness: round(c.roughness, 3), subRatio: round(c.subRatio, 4) };
    })(),
  };
}

/* ------------------------------- Roughness ------------------------------- */

const ROUGH_FFT = 16384;
/** max of e^-3.5x - e^-5.75x is 0.181; a pair of equal sines normalises to half that */
const ROUGH_NORM = 1 / 0.0905;

/**
 * Sethares' dissonance over the strongest peaks of one magnitude spectrum,
 * normalised by the peaks' power so loudness does not count. Returns the
 * value and the power it was weighted by.
 */
function frameRoughness(mag: Float64Array, binHz: number): [number, number] {
  const lo = Math.max(2, Math.floor(30 / binHz));
  const hi = Math.min(mag.length - 2, Math.ceil(5000 / binHz));
  let max = 0;
  for (let k = lo; k <= hi; k++) if (mag[k] > max) max = mag[k];
  if (max <= 1e-9) return [0, 0];
  const floor = max * 0.01;
  const peaks: { f: number; a: number }[] = [];
  for (let k = lo; k <= hi; k++) {
    const m = mag[k];
    if (m < floor || m < mag[k - 1] || m <= mag[k + 1]) continue;
    // parabolic interpolation on log magnitude for the true frequency
    const a = Math.log(mag[k - 1] + 1e-12), b = Math.log(m), c = Math.log(mag[k + 1] + 1e-12);
    const den = a - 2 * b + c;
    const off = den !== 0 ? clampNum(0.5 * (a - c) / den, -0.5, 0.5) : 0;
    peaks.push({ f: (k + off) * binHz, a: m });
  }
  peaks.sort((x, y) => y.a - x.a);
  const top = peaks.slice(0, 24);
  let d = 0, power = 0;
  for (let i = 0; i < top.length; i++) {
    power += top[i].a * top[i].a;
    for (let j = i + 1; j < top.length; j++) {
      const fmin = Math.min(top[i].f, top[j].f);
      const x = (0.24 / (0.0207 * fmin + 18.96)) * Math.abs(top[j].f - top[i].f);
      d += top[i].a * top[j].a * (Math.exp(-3.5 * x) - Math.exp(-5.75 * x));
    }
  }
  return power > 0 ? [(d / power) * ROUGH_NORM, power] : [0, 0];
}

function clampNum(x: number, lo: number, hi: number): number { return x < lo ? lo : x > hi ? hi : x; }

/**
 * Roughness and sub-40 Hz power share between two sample positions, from up
 * to `frames` long FFT windows spread across the span. Each frame's roughness
 * is weighted by its peak power, so silence and tails do not dilute it.
 */
function spectralCharacter(buf: StereoBuffer, start: number, end: number, frames = 48): { roughness: number; subRatio: number } {
  const size = ROUGH_FFT;
  const span = end - start;
  if (span < size / 4) return { roughness: 0, subRatio: 0 };
  const n = Math.min(size, span);
  const binHz = buf.sampleRate / size;
  const subBin = Math.floor(40 / binHz);
  const count = Math.max(1, Math.min(frames, Math.floor(span / (n / 2))));
  const stride = count > 1 ? (span - n) / (count - 1) : 0;
  let rNum = 0, rDen = 0, sub = 0, total = 0;
  const re = new Float64Array(size), im = new Float64Array(size), mag = new Float64Array(size / 2);
  for (let f = 0; f < count; f++) {
    const s0 = start + Math.round(f * stride);
    re.fill(0); im.fill(0);
    for (let i = 0; i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
      re[i] = (buf.left[s0 + i] + buf.right[s0 + i]) * 0.5 * w;
    }
    fft(re, im);
    for (let k = 0; k < mag.length; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      mag[k] = Math.sqrt(p);
      if (k > 0) { total += p; if (k <= subBin) sub += p; }
    }
    const [r, w] = frameRoughness(mag, binHz);
    rNum += r * w; rDen += w;
  }
  return { roughness: rDen > 0 ? rNum / rDen : 0, subRatio: total > 0 ? sub / total : 0 };
}

/**
 * Per-section measurements, for checking that a piece develops: that the
 * corruption section really is rougher than the hymn it corrupts, that a
 * silence is silent. `sections` are in seconds from the start of `buf`, as in
 * a render's manifest.
 */
export function analyzeSections(
  buf: StereoBuffer, sections: { name: string; startSec: number; durSec: number }[],
): SectionMetrics[] {
  const sr = buf.sampleRate;
  return sections.map((sec) => {
    const start = Math.max(0, Math.min(buf.length, Math.round(sec.startSec * sr)));
    const end = Math.max(start, Math.min(buf.length, Math.round((sec.startSec + sec.durSec) * sr)));
    const part: StereoBuffer = {
      left: buf.left.subarray(start, end), right: buf.right.subarray(start, end), sampleRate: sr, length: end - start,
    };
    let peak = 0, sumSq = 0, cNum = 0, cDen = 0;
    for (let i = 0; i < part.length; i++) {
      const l = part.left[i], r = part.right[i];
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      sumSq += l * l + r * r;
    }
    const { roughness, subRatio } = spectralCharacter(buf, start, end, 24);
    // centroid from a coarse averaged spectrum, as in analyzeBuffer
    const size = 4096;
    for (let s0 = start; s0 + size <= end; s0 += Math.max(size, Math.floor((end - start) / 24))) {
      const re = new Float64Array(size), im = new Float64Array(size);
      for (let i = 0; i < size; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
        re[i] = (buf.left[s0 + i] + buf.right[s0 + i]) * 0.5 * w;
      }
      fft(re, im);
      for (let k = 1; k < size / 2; k++) { const m = Math.hypot(re[k], im[k]); cNum += k * (sr / size) * m; cDen += m; }
    }
    return {
      name: sec.name,
      startSec: round(sec.startSec),
      durSec: round(sec.durSec),
      lufs: round(integratedLoudness(part)),
      rmsDb: round(linToDb(Math.sqrt(sumSq / (2 * part.length || 1)))),
      peakDb: round(linToDb(peak)),
      roughness: round(roughness, 3),
      subRatio: round(subRatio, 4),
      spectralCentroidHz: Math.round(cDen ? cNum / cDen : 0),
    };
  });
}

function round(x: number, digits = 2): number {
  if (!isFinite(x)) return x;
  const f = Math.pow(10, digits);
  return Math.round(x * f) / f;
}

/* ------------------------------- Spectrogram ------------------------------ */

function crc32(buf: Buffer): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** Minimal RGB8 PNG encoder — avoids pulling an image library into the engine. */
export function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0; // filter: none
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** magma-ish colour ramp, 0..1 -> rgb */
function ramp(v: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, v));
  const stops: [number, number, number][] = [
    [0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99],
    [212, 72, 66], [245, 125, 21], [252, 201, 79], [252, 253, 191],
  ];
  const p = x * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  const f = p - i;
  return [
    Math.round(stops[i][0] + (stops[i + 1][0] - stops[i][0]) * f),
    Math.round(stops[i][1] + (stops[i + 1][1] - stops[i][1]) * f),
    Math.round(stops[i][2] + (stops[i + 1][2] - stops[i][2]) * f),
  ];
}

/** Log-frequency spectrogram. Returns PNG bytes. */
export function spectrogramPng(buf: StereoBuffer, width = 900, height = 320, floorDb = -78): Buffer {
  const size = 2048;
  const rgb = new Uint8Array(width * height * 3);
  const hop = Math.max(1, Math.floor((buf.length - size) / width));
  const binHz = buf.sampleRate / size;
  const minHz = 30;
  const maxHz = Math.min(16000, buf.sampleRate / 2);
  const logMin = Math.log(minHz);
  const logMax = Math.log(maxHz);

  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const mags = new Float64Array(size / 2);

  for (let x = 0; x < width; x++) {
    const s = x * hop;
    if (s + size > buf.length) break;
    im.fill(0);
    for (let i = 0; i < size; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
      re[i] = ((buf.left[s + i] + buf.right[s + i]) * 0.5) * w;
    }
    fft(re, im);
    for (let k = 0; k < size / 2; k++) mags[k] = Math.hypot(re[k], im[k]) / (size / 4);

    for (let y = 0; y < height; y++) {
      const hz = Math.exp(logMin + ((height - 1 - y) / (height - 1)) * (logMax - logMin));
      const k = hz / binHz;
      const k0 = Math.max(1, Math.min(mags.length - 2, Math.floor(k)));
      const frac = k - k0;
      const mag = mags[k0] * (1 - frac) + mags[k0 + 1] * frac;
      const db = 20 * Math.log10(Math.max(mag, 1e-9));
      const v = (db - floorDb) / -floorDb;
      const [r, g, b] = ramp(v);
      const o = (y * width + x) * 3;
      rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b;
    }
  }
  return encodePng(width, height, rgb);
}

/* --------------------------------- Peaks ---------------------------------- */

/**
 * Downsample a buffer to per-bucket peak amplitudes for waveform display.
 *
 * The player used to decode every stem into an AudioBuffer purely to draw it,
 * which costs ~94 MB per stereo minute-and-a-half. Shipping peaks in the
 * manifest means it can draw without decoding anything at all.
 */
export function peaks(buf: StereoBuffer, buckets = 1200): number[] {
  const out = new Array<number>(buckets).fill(0);
  const step = buf.length / buckets;
  for (let b = 0; b < buckets; b++) {
    const s0 = Math.floor(b * step);
    const s1 = Math.min(buf.length, Math.floor((b + 1) * step));
    let peak = 0;
    // stride by 4: a peak envelope does not need every sample and this keeps
    // long renders cheap
    for (let i = s0; i < s1; i += 4) {
      const v = Math.max(Math.abs(buf.left[i]), Math.abs(buf.right[i]));
      if (v > peak) peak = v;
    }
    out[b] = Math.round(peak * 1000) / 1000;
  }
  return out;
}
