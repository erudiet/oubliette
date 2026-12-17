#!/usr/bin/env node
/**
 * `oubliette`: a thin front end over the engine's operations (engine/src/ops.ts).
 * Engine commands take `--json` to print the operation's result as JSON.
 */

import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { Project, musicProject, ops, resolveProjectRoot, scoreFiles, type ValidationIssue } from "../../engine/dist/index.js";
import { init } from "./init.js";

const USAGE = `oubliette — adaptive music packs for games

  oubliette init [--no-skills] [--no-mcp]
  oubliette preview [theme.json | pack.json | manifest.json | export-directory]
  oubliette check-samples
  oubliette new theme <name> [--dir themes] [--key D] [--bpm 90]
  oubliette new pack  <name> [theme.json...] [--dir packs] [--title "..."]
  oubliette validate  <theme.json | pack.json>
  oubliette render    <theme.json> [--only state,cue] [--out dir] [--spectrogram] [--no-cache] [--target -16]
  oubliette analyze   <file.wav> [--spectrogram out.png]
  oubliette balance   <theme.json> [--target -16]
  oubliette density   <theme.json>
  oubliette presets   [<name> | <family> | <tag>]
  oubliette audit     <theme.json> [--out dir] [--intensity 1] [--target -16] [--timeline]
  oubliette export    [pack.json] [--out dir] [--no-cache]
  oubliette docs      [<name>]

Run oubliette without arguments to open the desktop player.
Run init in a game to configure project paths in oubliette.json. With no file
arguments, new pack includes all project themes and export selects the only pack.
Use --json for machine-readable results.`;

interface Args { _: string[]; flags: Record<string, string | boolean> }

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      if (v !== undefined) out.flags[k] = v;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") && !k.startsWith("no-") && k !== "json" && k !== "timeline") {
        out.flags[k] = argv[++i];
      } else out.flags[k] = true;
    } else out._.push(a);
  }
  return out;
}

const str = (a: Args, k: string): string | undefined => (typeof a.flags[k] === "string" ? (a.flags[k] as string) : undefined);
const num = (a: Args, k: string): number | undefined => {
  const v = str(a, k);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`--${k} needs a number, got "${v}"`);
  return n;
};
const list = (a: Args, k: string) => str(a, k)?.split(",").map((s) => s.trim()).filter(Boolean);

function fail(msg: string): never {
  console.error(`error: ${msg}`);
  process.exit(1);
}

function need(a: Args, i: number, what: string): string {
  const v = a._[i];
  if (!v) fail(`${what} is required\n\n${USAGE}`);
  return v;
}

const fmt = (x: number | null | undefined, unit = "") => (x === null || x === undefined ? "—" : `${x.toFixed(1)}${unit}`);

function printIssues(issues: ValidationIssue[], label: string) {
  for (const i of issues) console.log(`  ${label} ${i.path ? i.path + ": " : ""}${i.message}`);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const cmd = process.argv.length === 2 ? "preview" : args._[0];
  const json = args.flags.json === true;
  const root = resolveProjectRoot({ env: process.env.OUBLIETTE_ROOT, moduleUrl: import.meta.url });
  const tool = resolve(import.meta.dirname, "../../..");
  const music = musicProject();
  const p = new Project(root, music, music?.dir ?? process.cwd());
  const out = (value: unknown, human: () => void) => (json ? console.log(JSON.stringify(value, null, 2)) : human());

  switch (cmd) {
    case "init": {
      const result = init(tool, { skills: !args.flags["no-skills"], mcp: !args.flags["no-mcp"] });
      return out(result, () => {
        console.log("Ready " + result.file);
        for (const path of result.installed) console.log("Installed " + path);
        for (const path of result.skipped) console.log("Kept existing " + path);
        if (!args.flags["no-mcp"]) console.log("Open a new agent session in this project and approve Oubliette if prompted.");
      });
    }
    case "preview":
    case "check-samples": {
      const script = cmd === "preview" ? "desktop/launch.mjs" : "scripts/check-samples.mjs";
      const paths = cmd === "preview" && args._[1] ? [resolve(args._[1])] : [];
      const child = spawnSync(process.execPath, [join(tool, script), ...paths], { stdio: "inherit" });
      if (child.error) throw child.error;
      process.exitCode = child.status ?? 1;
      return;
    }
    case "new": {
      const what = need(args, 1, '"theme" or "pack"');
      const name = need(args, 2, "a name");
      const file = what === "theme"
        ? ops.newTheme(p, name, { dir: str(args, "dir"), key: str(args, "key"), bpm: num(args, "bpm") })
        : what === "pack"
          ? ops.newPack(p, name, args._.slice(3), { dir: str(args, "dir"), title: str(args, "title") })
          : fail(`"new ${what}": say "new theme" or "new pack"`);
      return out({ file }, () => console.log(`wrote ${file}`));
    }
    case "validate": {
      const r = ops.validateFile(p, need(args, 1, "a theme or pack file"));
      out(r, () => {
        console.log(`${r.file} (${r.kind}): ${r.ok ? "ok" : `${r.errors.length} error(s)`}, ${r.warnings.length} warning(s)`);
        printIssues(r.errors, "error  ");
        printIssues(r.warnings, "warning");
      });
      if (!r.ok) process.exitCode = 1;
      return;
    }
    case "render": {
      const r = ops.renderThemeFile(p, need(args, 1, "a theme file"), {
        out: str(args, "out"), only: list(args, "only"), spectrogram: args.flags.spectrogram === true,
        cache: args.flags["no-cache"] !== true, target: num(args, "target"),
      });
      return out(r, () => {
        console.log(`${r.outDir}  (${r.renderedTracks} track renders, ${r.cachedTracks} from cache)`);
        for (const s of r.states) {
          console.log(`  ${s.preview.padEnd(22)} ${s.loop ? "loop ×2 + tail" : "one-shot      "} ${fmt(s.seconds, "s").padStart(7)}  ${fmt(s.lufs, " LUFS")}  peak ${fmt(s.peakDb, " dBFS")}  gain ${fmt(s.gainDb, " dB")}`);
          for (const l of s.layers) console.log(`      ${l.file.padEnd(30)} ${fmt(l.lufs, " LUFS")}`);
        }
        for (const c of r.cues) console.log(`  ${c.file.padEnd(22)} cue            ${fmt(c.lufs, " LUFS")}  peak ${fmt(c.peakDb, " dBFS")}`);
        for (const w of [...r.warnings, ...r.notes]) console.log(`  note: ${w}`);
      });
    }
    case "analyze": {
      const r = ops.analyzeWav(need(args, 1, "a .wav file"), { spectrogram: str(args, "spectrogram") });
      return out(r, () => console.log(JSON.stringify(r, null, 2)));
    }
    case "balance": {
      const r = ops.balanceThemeFile(p, need(args, 1, "a theme file"), { target: num(args, "target") });
      return out(r, () => {
        console.log(`${r.theme}: target ${r.target} LUFS, raw spread between states ${fmt(r.spreadLU, " LU")}`);
        for (const s of r.states) {
          console.log(`  ${s.name.padEnd(16)} raw ${fmt(s.rawLufs, " LUFS")}  export gain ${fmt(s.gainDb, " dB")}`);
          for (const l of s.layers) console.log(`      ${l.name.padEnd(14)} ${fmt(l.shareDb, " dB").padStart(9)} of full mix  intensity ${l.intensity[0]}..${l.intensity[1]}`);
        }
        for (const a of r.advice) console.log(`  - ${a}`);
      });
    }
    case "density": {
      const r = ops.densityThemeFile(p, need(args, 1, "a theme file"));
      return out(r, () => {
        for (const s of r) {
          console.log(`${s.state} (${s.bars} bars)`);
          for (const t of s.tracks) {
            console.log(`  ${t.track.padEnd(12)} ${(t.layer ?? "-").padEnd(10)} ${String(t.notes).padStart(4)} notes  ${t.perBar}/bar  poly ${t.polyphony}  ${t.low ?? ""}${t.high ? ".." + t.high : ""}  sounding ${Math.round(t.coverage * 100)}%`);
          }
          for (const c of s.crowded) console.log(`  crowded around ${c.octave}: ${c.tracks.join(", ")}`);
        }
      });
    }
    case "presets": {
      const q = args._[1];
      if (q && p.presets.has(q)) {
        const d = ops.presetDetail(p, q);
        return out(d, () => {
          console.log(`${d.name}  (${d.family}, ${d.kind}${d.articulation ? ", " + d.articulation : ""}${d.range ? `, ${d.range[0]}..${d.range[1]}` : ""})`);
          if (d.description) console.log(`  ${d.description}`);
          if (!d.available) console.log(`  unavailable: ${d.reason}`);
          if (d.source) console.log(`  source: ${d.source}`);
          for (const c of d.controls) console.log(`  control ${c.name} (default ${c.default}): ${c.description}`);
          for (const l of d.lanes ?? []) console.log(`  lane ${l.name}: ${l.instrument}${l.note !== undefined ? " @" + l.note : ""}`);
          console.log(`  file: ${d.file}`);
        });
      }
      const all = ops.listPresets(p, q);
      return out(all, () => {
        let family = "";
        for (const x of all) {
          if (x.family !== family) { family = x.family; console.log(`\n${family}`); }
          const range = x.range ? `${x.range[0]}..${x.range[1]}` : "";
          console.log(`  ${x.name.padEnd(24)} ${(x.articulation ?? x.kind).padEnd(11)} ${range.padEnd(9)}${x.available ? "" : "  (unavailable)"}`);
          for (const c of x.controls) console.log(`      ${c.name.padEnd(12)} ${c.description}`);
        }
        if (!all.length) console.log(q ? `no preset, family or tag "${q}"` : "no presets");
      });
    }
    case "audit": {
      const r = ops.auditThemeFile(p, need(args, 1, "a theme file"), { out: str(args, "out"), intensity: num(args, "intensity"), target: num(args, "target") });
      return out(r, () => {
        console.log(`${r.outDir}  (intensity ${r.intensity})`);
        for (const m of r.moves) {
          console.log(`  ${(m.from + " -> " + m.to + (m.handover ? " (end)" : "")).padEnd(26)} step ${fmt(m.levelStepLU, " LU").padStart(8)}  bright ${fmt(m.spectralJumpOct, " oct").padStart(8)}  seam ${fmt(m.clickDb, " dB").padStart(8)}  src ${fmt(m.sourceLufs)} / dst ${fmt(m.destLufs)} LUFS  ${m.file}`);
          for (const q of m.problems) console.log(`      ! ${q}`);
        }
        for (const l of r.loops) console.log(`  loop ${(l.state + "/" + l.layer).padEnd(24)} seam error ${fmt(l.closureDb, " dB")} ${l.ok ? "ok" : "DOES NOT CLOSE"}`);
        for (const x of r.exits) {
          console.log(`  ring-outs ${(x.state + "/" + x.layer).padEnd(19)} ${String(x.exits).padStart(3)} boundaries, longest ${x.longest}s, join error ${fmt(x.worstDb, " dB")} ${x.ok ? "ok" : `DOES NOT CONTINUE THE LOOP (beat ${x.worstBeat})`}`);
        }
        const worst = [...r.entries].sort((a, b) => b.stepDb - a.stepDb)[0];
        const bad = r.entries.filter((e) => !e.ok);
        console.log(`  entries: ${r.entries.length - bad.length} of ${r.entries.length} start cleanly` +
          (worst ? ` (largest step ${worst.stem} ${fmt(worst.stepDb, " dB")})` : ""));
        for (const e of bad) console.log(`  entry ${e.stem.padEnd(23)} step ${fmt(e.stepDb, " dB")} at ${fmt(e.levelDb, " dBFS")} CLICKS`);
        for (const sc of r.scenarios) {
          const c = sc.counts;
          const ent = Object.entries(c.entrances).map(([k, v]) => `${k}×${v}`).join(" ");
          console.log(`  scenario ${sc.name}${sc.builtIn ? "" : " (theme)"}: ${c.stateChanges} changes [${ent}], ${c.stingers} stingers, ${c.bridges} bridges, ` +
            `${c.cuesSkipped} skipped, ${c.cancelled} cancelled, shortest stay ${c.shortestStay ? `${c.shortestStay.state} ${c.shortestStay.seconds}s` : "—"}  ${sc.file ?? ""}`);
          // a ladder's job is to show each switch; other scenarios list theirs with --timeline
          if (sc.switches.length && (sc.name.startsWith("ladder-") || args.flags.timeline === true)) {
            for (const w of sc.switches) {
              const cue = w.cue ? `, ${w.cue.cue} from ${w.cue.start.toFixed(2)}` : "";
              const skip = w.skipped.length ? `, skipped ${w.skipped.join(", ")}` : "";
              const end = w.outcome === "done" ? "" : `  -- ${w.outcome}`;
              console.log(`      ${w.planned.toFixed(2).padStart(7)}  ${w.layer} ${w.on ? "on " : "off"} at ${w.at} ${w.boundary.toFixed(2)}${cue}${skip}${end}`);
            }
          }
          if (args.flags.timeline === true) {
            for (const a of sc.timeline) {
              if (a.type === "layer") console.log(`      ${a.time.toFixed(2).padStart(7)}  layer ${a.layer} ${a.on ? "on" : "off"}`);
              else if (a.type === "layer-plan") console.log(`      ${a.time.toFixed(2).padStart(7)}  plan ${a.layer} ${a.on ? "on" : "off"} at ${a.at} ${(a.boundary / r.sampleRate).toFixed(2)}${a.cue ? ` with ${a.cue.cue}` : ""}`);
              else if (a.type === "layer-cancel") console.log(`      ${a.time.toFixed(2).padStart(7)}  drop ${a.layer} ${a.on ? "on" : "off"}: ${a.reason}`);
              else if (a.type === "enter") console.log(`      ${a.time.toFixed(2).padStart(7)}  enter ${a.state} [${a.layers.join(", ")}]`);
              else if (a.type === "schedule") console.log(`      ${a.time.toFixed(2).padStart(7)}  schedule ${a.why} ${a.from} -> ${a.to} at ${(a.plan.boundary / r.sampleRate).toFixed(2)}`);
              else if (a.type === "cancel") console.log(`      ${a.time.toFixed(2).padStart(7)}  cancel ${a.from} -> ${a.to}: ${a.reason}`);
              else if (a.type === "commit") console.log(`      ${a.time.toFixed(2).padStart(7)}  commit ${a.from} -> ${a.to}`);
              else if (a.type === "cue") console.log(`      ${a.time.toFixed(2).padStart(7)}  ${a.kind} ${a.cue}`);
              else if (a.type === "skip") console.log(`      ${a.time.toFixed(2).padStart(7)}  skip ${a.cue}: ${a.reason}`);
            }
          }
          for (const q of sc.problems) console.log(`      ! ${q}`);
        }
        console.log(r.problems.length ? `${r.problems.length} problem(s)` : "no problems");
      });
    }
    case "export": {
      let pack = args._[1];
      if (!pack) {
        if (!music) fail("Specify a pack file or run oubliette init first.");
        const packs = scoreFiles(music.packs);
        if (!packs.length) fail("No packs found. Run oubliette new pack <name> first.");
        if (packs.length > 1) fail("Multiple packs found. Specify a pack file:\n" + packs.join("\n"));
        pack = packs[0];
      }
      const r = ops.exportPackFile(p, pack, {
        out: str(args, "out"), cache: args.flags["no-cache"] !== true, progress: json ? undefined : (m) => console.log(`  ${m}`),
      });
      return out(r, () => {
        console.log(`${r.outDir}  (${r.rendered} track renders, ${r.cached} from cache)`);
        console.log(`  loudness target ${r.manifest.loudness.target} LUFS, ceiling ${r.manifest.loudness.ceiling} dBFS`);
        for (const w of [...r.warnings, ...r.notes]) console.log(`  note: ${w}`);
      });
    }
    case "docs": {
      const name = args._[1];
      if (!name) {
        const docs = ops.listDocs(p);
        return out(docs, () => {
          const width = Math.max(20, ...docs.map(d => d.name.length));
          for (const d of docs) console.log(`  ${d.name.padEnd(width)} ${d.title}`);
        });
      }
      const text = ops.readDoc(p, name);
      return out({ name, text }, () => console.log(text));
    }
    default:
      console.log(USAGE);
      process.exit(cmd && cmd !== "help" ? 1 : 0);
  }
}

try {
  main();
} catch (e) {
  fail((e as Error).message);
}
