// The director against the shared test vectors in test/director/vectors/,
// which the GDScript director must reproduce too. Regenerate them with
// `node test/director/make-vectors.mjs` (which checks each rule first).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { E, ROOT } from "./helpers.mjs";

const dir = join(ROOT, "test", "director", "vectors");
const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();

test("there is a vector for every numbered rule and for force", () => {
  const rules = new Set(files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")).rule));
  for (const r of [1, 2, 3, 4, 5, 6, 7, 8, 9, "force"]) assert.ok(rules.has(r), `no vector for rule ${r}`);
});

for (const f of files) {
  const v = JSON.parse(readFileSync(join(dir, f), "utf8"));
  test(`vector ${v.name}: ${v.description.slice(0, 70)}...`, () => {
    const { actions } = E.runDirector(v.theme, v.input);
    assert.deepEqual(JSON.parse(JSON.stringify(actions)), v.expected);
  });
}

test("the director is a pure function: same input, same timeline, input untouched", () => {
  const v = JSON.parse(readFileSync(join(dir, files[0]), "utf8"));
  const before = JSON.stringify(v);
  const a = E.runDirector(v.theme, v.input);
  const b = E.runDirector(v.theme, v.input);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(v), before);
});

test("a request for an unknown state is an error, not a silent no-op", () => {
  const v = JSON.parse(readFileSync(join(dir, files[0]), "utf8"));
  assert.throws(() => E.runDirector(v.theme, { ...v.input, events: [{ at: 1, request: "nowhere" }] }), /nowhere/);
});
