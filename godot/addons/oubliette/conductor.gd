## The conductor's arithmetic: grid, boundaries, transition plans and fades.
##
## A line-for-line port of packages/engine/src/adaptive/conductor.ts, which is
## the reference (docs/conductor.md is the prose). Time is frames at the pack's
## sample rate. All functions are static and pure.
class_name OublietteConductor
extends RefCounted

## Frames the mixer works in; volume changes ramp linearly across one block.
const MIX_BLOCK := 512


## JavaScript's Math.round: halves round up, also for negative numbers.
static func jround(x: float) -> int:
	return int(floor(x + 0.5))


static func grid_frame(samples_per_beat: float, beat: float) -> int:
	return jround(beat * samples_per_beat)


## The frame of a stem (after its pre-roll) a voice plays at `rel` frames into
## its state. A voice that starts at the top of its state (`clean`: offset 0)
## plays the first pass (`intro` frames), then the loop; one that enters
## part-way plays the loop. Negative results fall in the pre-roll.
static func stem_frame(intro: int, length: int, loop: bool, rel: float, clean: bool) -> float:
	if not loop or (clean and rel < intro):
		return rel
	return intro + fposmod(rel, float(length))


## Where a voice that starts part-way (offset > 0) begins its entry ramp: the
## first mix block boundary at or after its start. -1: no ramp.
static func entry_ramp_start(start: int, offset: int) -> float:
	return float(ceili(float(start) / MIX_BLOCK) * MIX_BLOCK) if offset > 0 else -1.0


## The entry ramp's gain at `t`: silent up to the ramp, then linear across one block.
static func entry_ramp_gain(ramp: float, t: float) -> float:
	if ramp < 0.0:
		return 1.0
	return clampf((t - ramp) / MIX_BLOCK, 0.0, 1.0)


## Equal-power fade out, as a function of progress 0..1 through the fade.
static func fade_out_gain(x: float) -> float:
	if x <= 0.0:
		return 1.0
	if x >= 1.0:
		return 0.0
	return cos(PI / 2.0 * x)


## Equal-power fade in, as a function of progress 0..1 through the fade.
static func fade_in_gain(x: float) -> float:
	if x <= 0.0:
		return 0.0
	if x >= 1.0:
		return 1.0
	return sin(PI / 2.0 * x)


## The first boundary of kind `leave` at or after `pos`, both in frames since
## the source state started (counting every pass). A one-shot's "loop" is the
## end of its body.
static func next_boundary(leave: String, pos: float, length: float, loop: bool, clock: Dictionary) -> float:
	if leave == "now":
		return pos
	var pass_i := floorf(pos / length) if loop else 0.0
	var local := pos - pass_i * length
	if leave == "loop":
		return pos if local == 0.0 else (pass_i + 1.0) * length
	var spb: float = clock.samplesPerBeat
	var bpb: float = clock.beatsPerBar
	var step := 1.0 if leave == "beat" else (bpb if leave == "bar" else bpb * float(clock.phraseBars))
	var beats := length / spb
	var k := ceilf(local / spb / step - 1e-9) * step
	while k <= beats + 1e-9:
		var f := float(grid_frame(spb, k))
		if f >= local:
			return pass_i * length + minf(f, length)
		k += step
	return (pass_i + 1.0) * length


## Does a move let its source ring out (conductor.ts ringsOut)? `fadeOut` 0 on
## a musical boundary: the source stops playing there and rings on at full
## level. A one-shot can only ring out from the end of its body.
static func rings_out(rule: Dictionary, source_loop: bool) -> bool:
	return float(rule.fadeOut) == 0.0 and rule.leave != "now" and (source_loop or rule.leave == "loop")


## Where a loop left at `boundary` (frames since its state's frame 0 played)
## rings out (conductor.ts exitRegion): "tail" at the loop's end, the region
## of the boundary inside it, or null when the stem has no ring-out there.
static func exit_region(regions: Array, boundary: int, length: int):
	var local := posmod(boundary, length)
	if local == 0:
		return "tail"
	for r in regions:
		if int(r.frame) == local:
			return r
	return null


## When and how one move happens (conductor.ts planTransition). `rule` has
## leave, enter, fadeOut, fadeIn, bridgeMode and optional bridge/stinger
## (empty string or absent for none). Frames are relative to the source
## state's start. Returns boundary, sourceExits, sourceFadeFrames, destStart,
## destOffset, destFadeFrames and, when present, bridge/stinger {start}.
static func plan_transition(clock: Dictionary, rule: Dictionary, source_len: float, source_loop: bool,
		dest_len: float, dest_loop: bool, bridge_landing: float, stinger_landing: float, request: float) -> Dictionary:
	var spb: float = clock.samplesPerBeat
	var has_bridge := str(rule.get("bridge", "")) != ""
	var has_stinger := str(rule.get("stinger", "")) != ""
	var landing := bridge_landing if has_bridge else 0.0
	var overlay: bool = has_bridge and rule.get("bridgeMode", "between") == "overlay"
	var between := landing if has_bridge and not overlay else 0.0
	var stinger_lead := maxf(0.0, stinger_landing - between) if has_stinger else 0.0
	var lead := maxf(landing if overlay else 0.0, stinger_lead)
	var boundary := next_boundary(rule.leave, request + lead, source_len, source_loop, clock)
	var dest_start := boundary + between
	var source_pos := fmod(boundary, source_len) if source_loop else minf(boundary, source_len)
	var dest_offset := fmod(source_pos, dest_len) if rule.get("enter", "start") == "sync" and dest_loop else 0.0
	# a source that rings out is not faded: its ring-out plays in full
	var ring := rings_out(rule, source_loop)
	var fade_frames := 0
	if not ring:
		# a one-shot interrupted before its end has no ring-out there: it fades over a beat
		var interrupted: bool = float(rule.fadeOut) == 0.0 and rule.leave != "now" and not source_loop
		fade_frames = maxi(MIX_BLOCK, jround((1.0 if interrupted else float(rule.fadeOut)) * spb))
	var plan := {
		"boundary": boundary,
		"sourceExits": rule.leave == "loop" or ring,
		"sourceFadeFrames": fade_frames,
		"destStart": dest_start,
		"destOffset": dest_offset,
		"destFadeFrames": jround(float(rule.get("fadeIn", 0)) * spb),
	}
	if has_bridge:
		plan.bridge = {"start": boundary - landing if overlay else boundary}
	if has_stinger:
		plan.stinger = {"start": dest_start - stinger_landing}
	return plan
