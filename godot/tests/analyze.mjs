// Measurements on what the addon actually played (captures from harness.gd).
//
//   node analyze.mjs offline <pack-dir> <theme> <scenario> <out.f32>
//       the offline reference: the pack's own files mixed by the engine's
//       renderTimeline on the TypeScript director's timeline
//   node analyze.mjs ruler <capture.f32> [beat=24000]
//       finds every click and reports how far each is from the beat grid
//   node analyze.mjs compare <capture.f32> <reference.f32|.wav> [skip-seconds]
//       aligns the two, then reports the offset, gain and residual, overall
//       and per 4-second window (to show drift and where differences sit)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as E from "../../packages/engine/dist/index.js";

const [cmd, ...args] = process.argv.slice(2);

function readF32(path) {
  if (path.endsWith(".wav")) {
    const b = E.decodeWav(readFileSync(path));
    return { left: b.left, right: b.right, length: b.length };
  }
  const buf = readFileSync(path);
  const f = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const n = f.length / 2, left = new Float32Array(n), right = new Float32Array(n);
  for (let i = 0; i < n; i++) { left[i] = f[2 * i]; right[i] = f[2 * i + 1]; }
  return { left, right, length: n };
}

function writeF32(path, b) {
  const f = new Float32Array(b.length * 2);
  for (let i = 0; i < b.length; i++) { f[2 * i] = b.left[i]; f[2 * i + 1] = b.right[i]; }
  writeFileSync(path, Buffer.from(f.buffer));
}

const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

/** The pack's files as the engine's RenderedTheme, so renderTimeline can play them. */
function renderedFromPack(dir, themeName) {
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const t = m.themes.find((x) => x.name === themeName);
  // [pre-roll][first pass][loop or body][tail][post-roll]: the first pass and the rest, as the engine holds them
  const part = (b, from, n) => ({ left: b.left.slice(from, from + n), right: b.right.slice(from, from + n), length: n, sampleRate: m.sampleRate });
  const strip = (file) => {
    const b = E.decodeWav(readFileSync(join(dir, file.path)));
    const intro = file.introFrames ?? 0;
    const at = file.preRoll + intro;
    return { buffer: part(b, at, b.length - at - m.postRoll), intro: intro ? part(b, file.preRoll, intro) : undefined };
  };
  const rt = {
    theme: { bpm: (60 * m.sampleRate) / t.samplesPerBeat },
    sampleRate: m.sampleRate,
    states: t.states.map((s) => ({
      name: s.name, loop: s.loop, length: s.frames, gainDb: 0,
      layers: s.layers.map((l) => ({ name: l.name, intensity: l.intensity, fadeIn: l.fadeIn, fadeOut: l.fadeOut, ...strip(l.file) })),
    })),
    cues: t.cues.map((c) => ({ name: c.name, kind: c.kind, length: c.frames, landing: c.landingFrame, gainDb: 0, buffer: strip(c.file).buffer })),
  };
  return { m, t, rt };
}

if (cmd === "offline") {
  const [dir, themeName, scenarioName, outPath, tail = "6"] = args;
  const { m, t, rt } = renderedFromPack(dir, themeName);
  const sc = t.scenarios.find((s) => s.name === scenarioName);
  const result = E.runDirector(t, { sampleRate: m.sampleRate, duration: sc.duration, intensity: sc.intensity, start: sc.start, events: sc.events });
  const audio = E.renderTimeline(rt, result, +tail);
  writeF32(outPath, audio);
  console.log(JSON.stringify({ frames: audio.length, actions: result.actions.length }));
} else if (cmd === "ruler") {
  const [path, beatArg] = args;
  const beat = +(beatArg ?? 24000);
  const b = readF32(path);
  const clicks = [];
  for (const [ch, x] of [["L", b.left], ["R", b.right]]) {
    for (let i = 1; i + 1 < x.length; i++) {
      const v = Math.abs(x[i]);
      if (v > 0.02 && v >= Math.abs(x[i - 1]) && v > Math.abs(x[i + 1])) {
        // one click per neighbourhood: keep the largest within 64 frames
        const last = clicks[clicks.length - 1];
        if (last && last.ch === ch && i - last.i < 64) { if (v > Math.abs(last.v)) Object.assign(last, { i, v: x[i] }); continue; }
        clicks.push({ ch, i, v: x[i] });
      }
    }
  }
  clicks.sort((p, q) => p.i - q.i);
  const first = clicks[0].i;
  const dev = clicks.map((c) => { const r = (c.i - first) % beat; return r > beat / 2 ? r - beat : r; });
  const off = dev.filter((d) => d !== 0);
  const markers = clicks.filter((c) => c.ch === "L" && c.v > 0.7).map((c) => c.i);
  const passes = markers.slice(1).map((x, k) => x - markers[k]);
  console.log(JSON.stringify({
    clicks: clicks.length, left: clicks.filter((c) => c.ch === "L").length, right: clicks.filter((c) => c.ch === "R").length,
    span_s: +((clicks[clicks.length - 1].i - first) / 48000).toFixed(2),
    off_grid: off.length, max_dev: Math.max(0, ...dev.map(Math.abs)),
    loop_markers: markers.length, pass_lengths: [...new Set(passes)],
    first_offgrid: clicks.filter((_, k) => dev[k] !== 0).slice(0, 8).map((c, k) => ({ ...c, t: +((c.i - first) / 48000).toFixed(4) })),
  }, null, 1));
} else if (cmd === "compare") {
  const [capPath, refPath, skipArg] = args;
  const cap = readF32(capPath), ref = readF32(refPath);
  const mono = (b) => { const o = new Float32Array(b.length); for (let i = 0; i < b.length; i++) o[i] = b.left[i] + b.right[i]; return o; };
  const c = mono(cap), r = mono(ref);
  // coarse: correlate 64-frame energy envelopes over lags 0..2 s
  const D = 64, env = (x) => { const o = new Float32Array(Math.floor(x.length / D)); for (let i = 0; i < o.length; i++) { let s = 0; for (let j = 0; j < D; j++) s += Math.abs(x[i * D + j]); o[i] = s; } return o; };
  const ec = env(c), er = env(r);
  let best = -Infinity, lag0 = 0;
  for (let lag = 0; lag < 96000 / D; lag++) {
    let s = 0;
    const n = Math.min(er.length, ec.length - lag);
    for (let i = 0; i < n; i++) s += ec[i + lag] * er[i];
    if (s > best) { best = s; lag0 = lag * D; }
  }
  // fine: sample correlation around the coarse lag, over the first 20 s with signal
  const W = Math.min(r.length, 20 * 48000);
  best = -Infinity;
  let lag = lag0;
  for (let l = lag0 - 2 * D; l <= lag0 + 2 * D; l++) {
    let s = 0;
    for (let i = 0; i < W; i++) s += (c[i + l] ?? 0) * r[i];
    if (s > best) { best = s; lag = l; }
  }
  const skip = Math.round(+(skipArg ?? 0) * 48000);
  const stats = (a, b) => {
    // least-squares gain of capture against reference, then the residual
    let cr = 0, rr = 0, cc = 0;
    for (let i = a; i < b; i++) for (const [x, y] of [[cap.left[i + lag], ref.left[i]], [cap.right[i + lag], ref.right[i]]]) { cr += x * y; rr += y * y; cc += x * x; }
    const g = rr > 0 ? cr / rr : 1;
    let e1 = 0, eg = 0;
    for (let i = a; i < b; i++) for (const [x, y] of [[cap.left[i + lag], ref.left[i]], [cap.right[i + lag], ref.right[i]]]) { e1 += (x - y) ** 2; eg += (x - g * y) ** 2; }
    return { refDb: +db(Math.sqrt(rr / (2 * (b - a)))).toFixed(1), gainDb: +db(g).toFixed(3), residualDb: +(10 * Math.log10(e1 / rr)).toFixed(1), residualAfterGainDb: +(10 * Math.log10(eg / rr)).toFixed(1) };
  };
  const end = Math.min(ref.length, cap.length - lag);
  const windows = [];
  for (let a = skip; a + 4 * 48000 <= end; a += 4 * 48000) {
    // local lag: does the capture drift against the reference?
    let lb = -Infinity, ll = 0;
    for (let l = -16; l <= 16; l++) { let s = 0; for (let i = a; i < a + 4 * 48000; i++) s += (c[i + lag + l] ?? 0) * r[i]; if (s > lb) { lb = s; ll = l; } }
    windows.push({ t: a / 48000, localLag: ll, ...stats(a, a + 4 * 48000) });
  }
  console.log(JSON.stringify({ offset: lag, compared_s: +((end - skip) / 48000).toFixed(1), overall: stats(skip, end), windows }, null, 1));
}
