// Reports which sample files and tools the presets need and which are missing.
// Exits 1 when a preset would render silence. Run from anywhere: node scripts/check-samples.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(process.env.OUBLIETTE_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), ".."));

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (name.endsWith(".json")) yield path;
  }
}

function* references(value) {
  if (typeof value === "string" && /\.(sfz|sf2|sf3)$/.test(value)) yield value;
  else if (value && typeof value === "object") for (const v of Object.values(value)) yield* references(v);
}

/** The sample files an sfz map reads, resolved against its default_path. */
function samplesOf(sfz) {
  const text = readFileSync(sfz, "utf8");
  const base = resolve(dirname(sfz), /default_path=([^\r\n]+)/.exec(text)?.[1].trim().replaceAll("\\", "/") ?? "");
  return [...text.matchAll(/sample=(.+?\.(?:wav|flac|ogg))/gi)].map((m) => join(base, m[1].replaceAll("\\", "/")));
}

const onPath = (tool) => {
  try {
    execFileSync("which", [tool], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

const missing = new Map(); // library or tool -> { presets that need it, an example missing file }
const need = (path, preset) => {
  const rel = relative(root, path);
  const what = rel.startsWith("sfz/VSCO-2-CE") ? "sfz/VSCO-2-CE/ (VSCO 2 Community Edition)" : rel;
  const entry = missing.get(what) ?? { presets: new Set(), example: rel };
  entry.presets.add(preset);
  missing.set(what, entry);
};
let presets = 0;

for (const file of files(join(root, "presets"))) {
  const preset = relative(join(root, "presets"), file).replace(/\.json$/, "");
  const refs = [...new Set(references(JSON.parse(readFileSync(file, "utf8"))))];
  if (refs.length) presets++;
  for (const ref of refs) {
    const path = join(root, ref);
    if (/\.sf[23]$/.test(ref)) {
      if (!existsSync(path)) need(path, preset);
      if (!onPath("fluidsynth")) need(join(root, "fluidsynth (not on PATH)"), preset);
    } else if (!existsSync(path)) {
      need(path, preset);
    } else {
      const gone = samplesOf(path).find((s) => !existsSync(s));
      if (gone) need(gone, preset);
    }
  }
}

console.log(`${presets} presets play samples (root ${root})`);
if (!onPath("ffmpeg")) console.log("note: ffmpeg is not on PATH (needed for FLAC and the web player's pack)");
if (!missing.size) {
  console.log("ok: every sample file and tool they need is present");
} else {
  for (const [what, { presets: by, example }] of missing) {
    const names = [...by];
    console.log(`missing ${what}: ${names.length} preset(s) silent, e.g. ${names.slice(0, 3).join(", ")}`);
    if (example !== what && !what.startsWith(example)) console.log(`  first missing file: ${example}`);
  }
  process.exitCode = 1;
}
