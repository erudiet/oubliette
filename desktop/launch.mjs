import electron from "electron";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Editors based on Electron can leave this set in their integrated terminal.
const env = { ...process.env, OUBLIETTE_NODE: process.execPath };
delete env.ELECTRON_RUN_AS_NODE;
const args = process.argv.slice(2);
let temp;
if (args[0] === "--smoke") {
  temp = mkdtempSync(join(tmpdir(), "oubliette-desktop-test-"));
  args.splice(0, args.length, join(import.meta.dirname, "smoke.mjs"), "--user-data-dir=" + temp);
} else {
  args.unshift(join(import.meta.dirname, "main.mjs"));
}
const child = spawn(electron, args, { env, stdio: "inherit" });
child.on("exit", code => {
  if (temp) rmSync(temp, { recursive: true, force: true });
  process.exitCode = code ?? 1;
});
