// The GDScript director must reproduce the same vectors as the TypeScript one.
// Runs only where Godot is installed ($GODOT, or the macOS app); the full
// Godot checks (timing, end to end) are godot/tests/run.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers.mjs";

const GODOT = process.env.GODOT ?? "/Applications/Godot.app/Contents/MacOS/Godot";
const project = join(ROOT, "godot");

test("GDScript director passes every shared vector", { skip: !existsSync(GODOT) && "Godot not installed" }, () => {
  // builds the class cache the vector script needs
  if (!existsSync(join(project, ".godot", "global_script_class_cache.cfg"))) {
    execFileSync(GODOT, ["--headless", "--path", project, "--import"], { stdio: "ignore", timeout: 300000 });
  }
  let out;
  try {
    out = execFileSync(GODOT, ["--headless", "--path", project, "--script", "res://tests/vectors.gd"], { encoding: "utf8", timeout: 120000 });
  } catch (e) {
    assert.fail((e.stdout ?? "") + (e.stderr ?? ""));
  }
  const summary = out.split("\n").find((l) => / vectors pass$/.test(l));
  assert.ok(summary, out);
  const [pass, total] = summary.split(" ")[0].split("/").map(Number);
  assert.ok(total >= 13 && pass === total, out);
});
