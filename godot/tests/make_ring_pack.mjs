// Writes a variant of the fixture theme whose moves ring out (no fades) and a
// pack of it: `node make_ring_pack.mjs <dir>` -> <dir>/ring.theme.json, <dir>/ring.pack.json.
// The Godot run plays its flicker scenario and compares it with the audit's render.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = process.argv[2];
const here = dirname(fileURLToPath(import.meta.url));
const theme = JSON.parse(readFileSync(join(here, "..", "..", "test", "fixtures", "crypt.theme.json"), "utf8"));
theme.name = "ring";
theme.transitions = [
  { from: "*", to: "*", leave: "bar", fadeOut: 0 },
  { from: "explore", to: "combat", leave: "bar", fadeOut: 0, bridge: "rise", bridgeMode: "overlay", stinger: "hit" },
  { from: "combat", to: "explore", leave: "phrase", fadeOut: 0 },
  { from: "*", to: "victory", leave: "beat", fadeOut: 0, stinger: "hit" },
];
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "ring.theme.json"), JSON.stringify(theme, null, 2));
writeFileSync(join(dir, "ring.pack.json"), JSON.stringify({
  name: "ring-pack", title: "Ring-out pack", themes: ["ring.theme.json"], loudness: { target: -18, ceiling: -1 },
}, null, 2));
