/**
 * Fills the stem cache on several cores. Rendering is a pure function of the
 * theme, so a track's stem, and each of its ring-outs, can be rendered by any
 * process: this module hands the renders the cache lacks to child processes,
 * which write them to the cache, and the caller then reads them back. The
 * audio is the same whichever process rendered it.
 *
 * Run as a script it is the pool (`node prewarm.js <jobs.json>`) or one of
 * its children (`node prewarm.js <jobs.json> <index> <count>`).
 */

import { fork, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cueSegment, stateSegment } from "../adaptive/theme.js";
import type { PrewarmJob } from "../adaptive/render-theme.js";
import { PresetLibrary } from "../presets/library.js";
import type { Theme } from "../types/index.js";
import { renderSegment, type RenderContext } from "./segment.js";

interface JobFile {
  root: string;
  cacheDir: string;
  sampleRate: number;
  theme: Theme;
  reportProgress?: boolean;
  /** one track render each */
  units: { kind: "state" | "cue"; name: string; trackId: string; what: "main" | number }[];
}

/** How many processes to render on: OUBLIETTE_JOBS, or the cores less two. */
export function renderJobs(): number {
  const env = Number(process.env.OUBLIETTE_JOBS);
  if (Number.isFinite(env) && env >= 1) return Math.floor(env);
  return Math.max(1, availableParallelism() - 2);
}

/**
 * A `prewarm` for renderTheme: renders the missing stems of a theme in child
 * processes and returns when the cache holds them. With one job, or one
 * missing render, it does nothing and the caller renders them itself.
 */
export function prewarmer(root: string, cacheDir: string, sampleRate: number, say?: (msg: string) => void, reportProgress = false) {
  return (theme: Theme, jobs: PrewarmJob[]): void => {
    const units: JobFile["units"] = jobs.flatMap((j) => j.missing.map((m) => ({ kind: j.kind, name: j.name, trackId: m.trackId, what: m.what })));
    const n = Math.min(renderJobs(), units.length);
    if (n < 2) return;
    say?.(`${theme.name}: rendering ${units.length} stems on ${n} cores`);
    const dir = mkdtempSync(join(tmpdir(), "oubliette-"));
    const file = join(dir, "jobs.json");
    try {
      writeFileSync(file, JSON.stringify({ root, cacheDir, sampleRate, theme, units, reportProgress } satisfies JobFile));
      spawnSync(process.execPath, [fileURLToPath(import.meta.url), file], { stdio: reportProgress ? ["ignore", "ignore", "inherit"] : "ignore" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

function child(job: JobFile, index: number, count: number): void {
  const ctx: RenderContext = {
    theme: job.theme, presets: new PresetLibrary(join(job.root, "presets"), job.root), projectRoot: job.root,
    sampleRate: job.sampleRate, cacheDir: job.cacheDir, warnings: [],
  };
  job.units.forEach((u, i) => {
    if (i % count !== index) return;
    const spec = u.kind === "state" ? stateSegment(u.name, job.theme.states[u.name]) : cueSegment(u.name, job.theme.cues![u.name]);
    try {
      if (u.what === "main") renderSegment(ctx, spec, { only: [u.trackId] });
      else renderSegment(ctx, spec, { only: [u.trackId], exits: [u.what], skipMain: true });
      if (job.reportProgress) process.send?.(true);
    } catch {
      // left for the caller, which reports it
    }
  });
}

async function pool(file: string, job: JobFile): Promise<void> {
  const n = Math.min(renderJobs(), job.units.length);
  let completed = 0;
  await Promise.all(Array.from({ length: n }, (_, i) => new Promise<void>((done) => {
    const worker = fork(fileURLToPath(import.meta.url), [file, String(i), String(n)], { stdio: "ignore" }).on("exit", () => done());
    if (job.reportProgress) worker.on("message", () => console.error(`Rendering stems · ${++completed} / ${job.units.length}`));
  })));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2];
  const job = JSON.parse(readFileSync(file, "utf8")) as JobFile;
  if (process.argv[3] !== undefined) child(job, Number(process.argv[3]), Number(process.argv[4]));
  else await pool(file, job);
}
