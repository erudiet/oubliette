#!/bin/bash
# Runs the Godot checks. Needs `npm run build` first, and Godot 4.4+ as $GODOT
# (default: the macOS app). Real-time tests play through the audio driver
# muted; pass AUDIO=Dummy where there is no audio device.
#
#   godot/tests/run.sh            vectors, demo smoke, click ruler, end-to-end scenario, ladder, ring-outs, audio lock
#   godot/tests/run.sh quick      vectors and demo smoke only
set -e
cd "$(dirname "$0")/.."
G=${GODOT:-/Applications/Godot.app/Contents/MacOS/Godot}
AUDIO=${AUDIO:-CoreAudio}
OUT=${OUT:-$(mktemp -d)}
RT="--display-driver headless --rendering-driver dummy --audio-driver $AUDIO"

echo "== packs"
node ../packages/cli/dist/index.js export ../test/fixtures/pack.json --out "$OUT/fixture-pack" >/dev/null
rm -rf tests/fixture_pack tests/click_pack
cp -R "$OUT/fixture-pack" tests/fixture_pack
node tests/make_click_pack.mjs tests/click_pack >/dev/null
node tests/make_click_pack.mjs "$OUT/click-pack" >/dev/null
"$G" --headless --path . --import >/dev/null 2>&1 || true

echo "== director vectors"
"$G" --headless --path . --script res://tests/vectors.gd 2>&1 | grep -E "^(ok|FAIL|[0-9]+/)"

echo "== previewer smoke"
"$G" --headless --path . res://tests/demo_smoke.tscn -- --pack="$OUT/fixture-pack" 2>&1 | grep -E "^(ok|FAIL|demo)"

[ "$1" = quick ] && exit 0

echo "== click ruler (64 s, PCM from disk): every click must be on the grid"
"$G" --path . $RT res://tests/harness.tscn -- test=ruler pack="$OUT/click-pack" out="$OUT/ruler" >/dev/null 2>&1
node tests/analyze.mjs ruler "$OUT/ruler.f32"
echo "   against the offline render (first pass, its exit into the tail, the loop):"
node tests/analyze.mjs offline "$OUT/click-pack" clicks ruler "$OUT/ruler_offline.f32" 0 >/dev/null
node tests/analyze.mjs compare "$OUT/ruler.f32" "$OUT/ruler_offline.f32" > "$OUT/ruler_vs_offline.json"
grep -m1 '"residualDb"' "$OUT/ruler_vs_offline.json"
grep -c '"localLag": 0' "$OUT/ruler_vs_offline.json" | xargs echo "   windows with no lag (of 16):"

echo "== click ruler from res:// (imported: QOA by default). QOA smears single-sample"
echo "   clicks, so a few weak side lobes may read as off grid; local lags must be 0"
"$G" --path . $RT res://tests/harness.tscn -- test=ruler pack=res://tests/click_pack out="$OUT/ruler_res" >/dev/null 2>&1
node tests/analyze.mjs ruler "$OUT/ruler_res.f32" | grep -E '"(clicks|off_grid|max_dev)"'
node tests/analyze.mjs compare "$OUT/ruler_res.f32" "$OUT/ruler.f32" | grep -c '"localLag": 0' | xargs echo "windows aligned to the PCM run:"

echo "== pause and resume, then a transition (PCM from disk)"
"$G" --path . $RT res://tests/harness.tscn -- test=pause pack="$OUT/click-pack" out="$OUT/pause" >/dev/null 2>&1
node tests/analyze.mjs ruler "$OUT/pause.f32" | grep -E '"(clicks|span_s)"'

echo "== end to end: scenario flicker on the fixture pack (94 s, from disk)"
"$G" --path . $RT res://tests/harness.tscn -- test=scenario pack="$OUT/fixture-pack" theme=crypt scenario=flicker out="$OUT/flicker" >/dev/null 2>&1
node tests/analyze.mjs offline "$OUT/fixture-pack" crypt flicker "$OUT/flicker_offline.f32"
node tests/analyze.mjs compare "$OUT/flicker.f32" "$OUT/flicker_offline.f32"
echo "== ladder: combat alone, its drums switched on a bar under a pickup cue and off again;"
echo "   the capture must match the audit's own WAV of the scenario (same loudness target)"
"$G" --path . $RT res://tests/harness.tscn -- test=scenario pack="$OUT/fixture-pack" theme=crypt scenario=ladder-combat out="$OUT/ladder" >/dev/null 2>&1
TARGET=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).loudness.target)' "$OUT/fixture-pack/manifest.json")
node ../packages/cli/dist/index.js audit ../test/fixtures/crypt.theme.json --target "$TARGET" --out "$OUT/audit" >/dev/null
node tests/analyze.mjs compare "$OUT/ladder.f32" "$OUT/audit/scenario-ladder-combat.wav" > "$OUT/ladder_vs_audit.json"
grep -m1 '"residualDb"' "$OUT/ladder_vs_audit.json"
grep -c '"localLag": 0' "$OUT/ladder_vs_audit.json" | xargs echo "   windows with no lag (of $(grep -c '"localLag"' "$OUT/ladder_vs_audit.json")):"
echo "== ring-outs: the fixture with moves that do not fade. Every loop is left on a bar,"
echo "   a beat or a phrase and rings out; the capture must match the audit's WAV"
node tests/make_ring_pack.mjs "$OUT/ring-src" >/dev/null
node ../packages/cli/dist/index.js export "$OUT/ring-src/ring.pack.json" --out "$OUT/ring-pack" >/dev/null
node ../packages/cli/dist/index.js audit "$OUT/ring-src/ring.theme.json" --target -18 --out "$OUT/ring-audit" >/dev/null
for SC in flicker fight-then-victory; do
  "$G" --path . $RT res://tests/harness.tscn -- test=scenario pack="$OUT/ring-pack" theme=ring scenario=$SC out="$OUT/ring-$SC" >/dev/null 2>&1
  node tests/analyze.mjs compare "$OUT/ring-$SC.f32" "$OUT/ring-audit/scenario-$SC.wav" > "$OUT/ring-$SC.json"
  grep -m1 '"residualDb"' "$OUT/ring-$SC.json" | xargs echo "   $SC:"
  grep -c '"localLag": 0' "$OUT/ring-$SC.json" | xargs echo "   windows with no lag (of $(grep -c '"localLag"' "$OUT/ring-$SC.json")):"
done
echo "== audio lock: a scenario with every state change on 60 s stems; the player"
echo "   must never hold AudioServer.lock() longer than 2 ms (a mix block is 10.7 ms)"
node tests/make_big_pack.mjs "$OUT/big-pack" >/dev/null
LOCK_OK=0
"$G" --path . $RT res://tests/harness.tscn -- test=lock pack="$OUT/big-pack" out="$OUT/lock" > "$OUT/lock.log" 2>&1 || LOCK_OK=$?
grep -E "^LOCK" "$OUT/lock.log" || { echo "FAIL the lock test did not run (see $OUT/lock.log)"; exit 1; }
[ "$LOCK_OK" = 0 ] || { echo "FAIL the audio lock was held too long"; exit 1; }
echo "captures in $OUT"
