/**
 * Arrangement density from the theme alone, without rendering: how busy each
 * track is per state, how many notes sound at once, and where tracks crowd
 * the same register. Cheap enough to run after every edit.
 */

import type { PresetLibrary } from "../presets/library.js";
import { beatToSample, scheduleTrack, type ScheduleWarning } from "../render/schedule.js";
import type { Patch, Theme } from "../types/index.js";
import { midiToNote } from "../util/theory.js";
import { beatsPerBar, layerOfTrack } from "../adaptive/theme.js";

export interface TrackDensity {
  track: string;
  layer?: string;
  notes: number;
  /** note onsets per bar */
  perBar: number;
  /** average notes sounding at once while the track plays */
  polyphony: number;
  low?: string;
  high?: string;
  /** share of the state the track is sounding, 0..1 */
  coverage: number;
}

export interface StateDensity {
  state: string;
  bars: number;
  tracks: TrackDensity[];
  /** octaves (named by their C) where three or more pitched tracks overlap */
  crowded: { octave: string; tracks: string[] }[];
}

export function themeDensity(theme: Theme, presets: PresetLibrary, sampleRate = 48000): StateDensity[] {
  const bpb = beatsPerBar(theme);
  const layerOf = layerOfTrack(theme);
  const timing = { bpm: theme.bpm, sampleRate };
  const out: StateDensity[] = [];
  for (const [name, state] of Object.entries(theme.states ?? {})) {
    const beats = state.bars * bpb;
    const total = beatToSample(timing, beats);
    const tracks: TrackDensity[] = [];
    const octaves = new Map<number, Set<string>>();
    for (const [id, parts] of Object.entries(state.parts ?? {})) {
      const track = theme.tracks.find((t) => t.id === id);
      if (!track) continue;
      let patch: Patch | undefined;
      try { patch = presets.resolve(track.instrument, { controls: track.controls }); } catch { /* reported by validate */ }
      const warnings: ScheduleWarning[] = [];
      const notes = scheduleTrack({ seed: theme.seed ?? 1, key: theme.key, tuning: theme.tuning }, track, parts,
        { name, beats, bpm: theme.bpm, beatsPerBar: bpb, sampleRate }, warnings, patch);
      const pitched = patch?.kind !== "kit" ? notes : [];
      // sounding time and polyphony by sweeping note on/off events
      const events = notes.flatMap((n) => [[n.start, 1], [Math.min(n.end, total), -1]] as [number, number][]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let level = 0, last = 0, sounding = 0, weighted = 0;
      for (const [t, d] of events) {
        if (level > 0) { sounding += t - last; weighted += (t - last) * level; }
        level += d; last = t;
      }
      const midis = pitched.map((n) => n.midi);
      for (const m of new Set(midis.map((x) => Math.floor(x / 12)))) {
        if (!octaves.has(m)) octaves.set(m, new Set());
        octaves.get(m)!.add(id);
      }
      tracks.push({
        track: id,
        layer: layerOf.get(id),
        notes: notes.length,
        perBar: Math.round((notes.length / state.bars) * 10) / 10,
        polyphony: sounding ? Math.round((weighted / sounding) * 10) / 10 : 0,
        low: midis.length ? midiToNote(Math.min(...midis)) : undefined,
        high: midis.length ? midiToNote(Math.max(...midis)) : undefined,
        coverage: Math.round((Math.min(sounding, total) / total) * 100) / 100,
      });
    }
    const crowded = [...octaves].filter(([, s]) => s.size >= 3).sort((a, b) => a[0] - b[0])
      .map(([o, s]) => ({ octave: `C${o - 1}`, tracks: [...s].sort() }));
    out.push({ state: name, bars: state.bars, tracks, crowded });
  }
  return out;
}
