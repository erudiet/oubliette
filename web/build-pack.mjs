// Exports a pack and writes the web player's copy of its first theme to web/pack/: FLAC stems and cues
// plus the manifest. Run from the repository root after `npm run build`. Requires ffmpeg.
//
//   node web/build-pack.mjs packs/<name>.pack.json
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packFile = process.argv[2];
if (!packFile) throw Error("usage: node web/build-pack.mjs packs/<name>.pack.json");
const exported = join(root, "out", "web", basename(packFile, ".pack.json"));
const web = join(root, "web", "pack");

execFileSync(process.execPath, [join(root, "packages/cli/dist/index.js"), "export", packFile, "--out", exported], {
  stdio: "inherit",
  cwd: root,
});
const manifest = JSON.parse(readFileSync(join(exported, "manifest.json"), "utf8"));

rmSync(web, { recursive: true, force: true });
const score = manifest.themes[0];
for (const { file } of [...score.states.flatMap((s) => s.layers), ...score.cues]) {
  const path = join(web, file.path.replace(/\.wav$/, ".flac"));
  mkdirSync(dirname(path), { recursive: true });
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", join(exported, file.path), "-c:a", "flac", path]);
}
copyFileSync(join(exported, "manifest.json"), join(web, "manifest.json"));
console.log(`wrote ${score.title} to ${web}`);
