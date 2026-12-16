## The director: decides when the music acts on what the game asks for.
##
## A port of packages/engine/src/adaptive/director.ts; docs/director.md is the
## specification and test/director/vectors/*.json are the shared test
## vectors, which this class must reproduce exactly (godot/tests/vectors.gd).
##
## It is pure and deterministic: no clocks, no randomness, no audio. Feed it
## events stamped with frames (`push_event`) and move it forward
## (`advance_to`); it appends actions to `actions`. A player reads the actions
## and plays them. Decisions are taken once per 512-frame tick, in the order
## the spec gives: commit a transition, start layer cues and complete layer
## switches, arrive, apply events, smooth intensity, switch layers, apply the
## rules.
##
## The theme is a manifest theme entry (or any Dictionary of that shape).
## Director values are read from it on every tick, so a player can change
## them while the music plays (see OublietteDirectorSettings).
class_name OublietteDirector
extends RefCounted

const MIX_BLOCK := 512

## Every decision so far, in the order taken. Action frames may lie in the
## future (a planned cue); `sorted_actions()` orders them by frame.
var actions: Array = []
## When true, the rules are skipped: every request is acted on at the rule's
## next boundary, like a force that never ends. For auditioning.
var bypass := false

var sample_rate := 48000.0
var theme: Dictionary
var _states := {}
var _cues := {}
var _clock := {}

# director state
var x := 0.0 ## smoothed intensity
var x_target := 0.0 ## the game's intensity
var target := "" ## the state the game wants
var target_since := 0
var forced := false
## Frame at which the game started wanting something lower than the current
## state, or -1. Rule 3's linger counts from here.
var below_since := -1
## The state now playing: {state, start, offset, on: {layer: bool}}.
var visit := {}
## The scheduled transition or null: {id, from, to, why, plan, committed}.
var pending = null
## Planned layer switches of the current visit, by layer:
## {id, layer, on, boundary, cue: {cue, start} or null, committed}.
var switches := {}
## The state to start in; "" for the theme's director.start.
var start_state := ""
var next_tick := 0
var _next_id := 1
var _last_start := {}
var _queue: Array = []
var _seq := 0
var _started := false


func _init(theme_entry: Dictionary, rate: float = 48000.0, intensity: float = 0.0) -> void:
	sample_rate = rate
	x = clampf(intensity, 0.0, 1.0)
	x_target = x
	set_theme(theme_entry)


## Replaces the theme (for instance with new director values). The current
## visit and pending transition keep their state names.
func set_theme(theme_entry: Dictionary) -> void:
	theme = theme_entry
	_states.clear()
	for s in theme.states:
		_states[s.name] = s
	_cues.clear()
	for c in theme.get("cues", []):
		_cues[c.name] = c
	_clock = {"samplesPerBeat": float(theme.samplesPerBeat), "beatsPerBar": float(theme.beatsPerBar),
		"phraseBars": float(theme.phraseBars)}


## Starts the director at frame 0 in the theme's start state.
func start() -> void:
	target = start_state if start_state != "" else str(theme.director.start)
	target_since = 0
	_enter(_state(target), 0, 0)
	_started = true


func has_state(name: String) -> bool:
	return _states.has(name)


func state_model(name: String) -> Dictionary:
	return _states.get(name, {})


## Queues a game event at `frame`: any of request (state name), force (bool),
## intensity (0..1), fire (cue name). It is applied at the first tick at or
## after `frame`, or at the next tick if that one has passed.
## Returns false (and queues nothing) when it requests an unknown state.
func push_event(frame: int, event: Dictionary) -> bool:
	if event.has("request") and not _states.has(str(event.request)):
		push_error("Oubliette director: no state \"%s\"" % event.request)
		return false
	_queue.append({"frame": frame, "seq": _seq, "e": event})
	_seq += 1
	_queue.sort_custom(func(a, b): return a.frame < b.frame or (a.frame == b.frame and a.seq < b.seq))
	return true


## Runs every tick up to and including `frame`.
func advance_to(frame: int) -> void:
	if not _started:
		start()
	while next_tick <= frame:
		_tick(next_tick)
		next_tick += MIX_BLOCK


## The state that is playing or committed to play next.
func current() -> String:
	if pending != null and pending.committed:
		return pending.to
	return visit.state


## Actions ordered by frame; actions in one frame keep their decision order.
func sorted_actions() -> Array:
	var idx := []
	for i in actions.size():
		idx.append([actions[i], i])
	idx.sort_custom(func(a, b): return a[0].frame < b[0].frame or (a[0].frame == b[0].frame and a[1] < b[1]))
	var out := []
	for p in idx:
		out.append(p[0])
	return out


## Runs a whole scenario (as the TypeScript runDirector does) and returns the
## sorted actions. `input` is {sampleRate, duration, intensity?, events}.
static func run(theme_entry: Dictionary, input: Dictionary) -> Array:
	var sr := float(input.get("sampleRate", 48000))
	var d := OublietteDirector.new(theme_entry, sr, float(input.get("intensity", 0.0)))
	if input.get("start") != null:
		d.start_state = str(input.start)
	for e in input.events:
		d.push_event(OublietteConductor.jround(float(e.at) * sr), e)
	d.advance_to(OublietteConductor.jround(float(input.duration) * sr))
	return d.sorted_actions()


# ------------------------------------------------------------------ internals

func _sec(s: float) -> int:
	return OublietteConductor.jround(s * sample_rate)


func _state(name: String) -> Dictionary:
	return _states[name]


func _dir(name: String) -> Dictionary:
	return _states[name].get("director", {})


func _prio(name: String) -> int:
	return int(_dir(name).get("priority", 0))


func _cfg(key: String, fallback: float) -> float:
	return float(theme.director.get(key, fallback))


func _in_range(v: float, r: Array) -> bool:
	return v >= float(r[0]) and v <= float(r[1])


func _layers_on(s: Dictionary) -> Dictionary:
	var on := {}
	for l in s.layers:
		on[l.name] = _in_range(x, l.intensity)
	return on


func _reset_fall_clock(at: int) -> void:
	below_since = at if _prio(target) < _prio(current()) else -1


func _enter(s: Dictionary, start_frame: int, offset: int) -> void:
	switches.clear()
	visit = {"state": s.name, "start": start_frame, "offset": offset, "on": _layers_on(s)}
	var names := []
	for l in s.layers:
		if visit.on[l.name]:
			names.append(l.name)
	actions.append({"frame": start_frame, "type": "enter", "state": s.name, "offset": offset, "layers": names})


func _cue_cooldown(cue: Dictionary) -> float:
	return float(cue.get("cooldown", _cfg("stingerCooldown", 25.0) if cue.kind == "stinger" else 0.0))


func _cooling(cue: Dictionary, at: int) -> bool:
	return _last_start.has(cue.name) and at - int(_last_start[cue.name]) < _sec(_cue_cooldown(cue))


func _play_cue(cue: Dictionary, start_frame: int, via: String) -> void:
	_last_start[cue.name] = start_frame
	actions.append({"frame": start_frame, "type": "cue", "cue": cue.name, "kind": cue.kind, "via": via})


## Starts a planned layer switch's cue once its time has come, and completes
## the switch at its boundary.
func _advance_switch(sw: Dictionary, now: int) -> void:
	if sw.cue != null and not sw.committed and int(sw.cue.start) <= now:
		var cue: Dictionary = _cues[sw.cue.cue]
		if _last_start.has(cue.name) and int(_last_start[cue.name]) == int(sw.cue.start):
			# the same cue already starts on this frame: it plays once
			sw.committed = true
		elif _cooling(cue, int(sw.cue.start)):
			actions.append({"frame": now, "type": "skip", "cue": cue.name, "reason": "cooldown", "via": "layer", "id": sw.id})
			sw.cue = null
		else:
			sw.committed = true
			_play_cue(cue, int(sw.cue.start), "layer")
	if int(sw.boundary) <= now:
		switches.erase(sw.layer)
		visit.on[sw.layer] = sw.on
		actions.append({"frame": int(sw.boundary), "type": "layer", "state": visit.state, "layer": sw.layer, "on": sw.on, "id": sw.id})


func _cancel_switch(sw: Dictionary, frame: int, reason: String) -> void:
	switches.erase(sw.layer)
	actions.append({"frame": frame, "type": "layer-cancel", "id": sw.id, "state": visit.state, "layer": sw.layer,
		"on": sw.on, "reason": reason})


## Commits a pending transition whose audio has started, and arrives at one
## whose destination has.
func _advance(now: int) -> void:
	if pending != null and not pending.committed and int(pending.plan.audioStart) <= now:
		pending.committed = true
		var p: Dictionary = pending
		actions.append({"frame": int(p.plan.audioStart), "type": "commit", "id": p.id, "from": p.from, "to": p.to})
		for k in ["bridge", "stinger"]:
			if p.plan.has(k):
				_play_cue(_cues[p.plan[k].cue], int(p.plan[k].start), "transition")
		# the source is leaving: switches not yet under way are dropped, and so
		# are those whose boundary the source no longer reaches
		for l in _state(visit.state).layers:
			var sw = switches.get(l.name)
			if sw != null and (not sw.committed or int(sw.boundary) >= int(p.plan.destStart)):
				_cancel_switch(sw, int(p.plan.audioStart), "the state is changing to %s" % p.to)
	for l in _state(visit.state).layers:
		var sw = switches.get(l.name)
		if sw != null:
			_advance_switch(sw, now)
	if pending != null and pending.committed and int(pending.plan.destStart) <= now:
		var p: Dictionary = pending
		pending = null
		# a one-shot consumes the request that brought it
		if p.why == "handover" and target == p.from:
			target = p.to
			target_since = int(p.plan.destStart)
			forced = false
		_enter(_state(p.to), int(p.plan.destStart), int(p.plan.destOffset))
		_reset_fall_clock(int(p.plan.destStart))


func _plan(to: String, why: String, now: int):
	var from: Dictionary = _state(visit.state)
	var written = theme.transitions.moves.get(from.name, {}).get(to)
	if written == null:
		push_error("Oubliette director: no transition rule for %s -> %s" % [from.name, to])
		return null
	var rule := {
		"leave": "loop" if why == "handover" else str(written.leave),
		"enter": "sync" if written.get("enter", "start") == "sync" else "start",
		"fadeOut": float(written.get("fadeOut", 0)),
		"fadeIn": float(written.get("fadeIn", 0)),
		"bridge": str(written.get("bridge", "")) if written.get("bridge") != null else "",
		"bridgeMode": "overlay" if written.get("bridgeMode", "between") == "overlay" else "between",
		"stinger": str(written.get("stinger", "")) if written.get("stinger") != null else "",
	}
	var base: int = int(visit.start) - int(visit.offset)
	var pos := now - base
	var dest: Dictionary = _state(to)
	var skipped := []
	while true:
		var bridge = _cues.get(rule.bridge) if rule.bridge != "" else null
		var stinger = _cues.get(rule.stinger) if rule.stinger != "" else null
		var p := OublietteConductor.plan_transition(_clock, rule, float(from.frames), bool(from.loop),
			float(dest.frames), bool(dest.loop),
			float(bridge.landingFrame) if bridge != null else 0.0,
			float(stinger.landingFrame) if stinger != null else 0.0,
			float(maxi(1, pos)) if why == "handover" else float(pos))
		var drop = null
		for which in ["bridge", "stinger"]:
			var c = bridge if which == "bridge" else stinger
			if c == null or not p.has(which) or drop != null:
				continue
			var at: int = base + int(p[which].start)
			if at < now:
				drop = {"which": which, "cue": c.name, "reason": "no room"}
			elif _cooling(c, at):
				drop = {"which": which, "cue": c.name, "reason": "cooldown"}
		if drop != null:
			skipped.append({"cue": drop.cue, "reason": drop.reason})
			rule[drop.which] = ""
			continue
		var audio_start := float(p.boundary)
		for k in ["bridge", "stinger"]:
			if p.has(k):
				audio_start = minf(audio_start, float(p[k].start))
		var plan := {
			"leave": rule.leave,
			"boundary": base + int(p.boundary),
			"destStart": base + int(p.destStart),
			"destOffset": int(p.destOffset),
			"audioStart": base + int(audio_start),
			"sourceExits": p.sourceExits,
			"sourceFadeFrames": int(p.sourceFadeFrames),
			"destFadeFrames": int(p.destFadeFrames),
		}
		if p.has("bridge") and rule.bridge != "":
			plan.bridge = {"cue": rule.bridge, "start": base + int(p.bridge.start)}
		if p.has("stinger") and rule.stinger != "":
			plan.stinger = {"cue": rule.stinger, "start": base + int(p.stinger.start)}
		return {"plan": plan, "skipped": skipped}
	return null


## Where the rules want to go now, or null to stay.
func _wanted(now: int):
	var cur: Dictionary = _state(visit.state)
	var t: Dictionary = _state(target)
	if target != cur.name and (forced or bypass):
		return {"to": target, "why": "force"}
	var rise_persisted := now - target_since >= _sec(float(t.get("director", {}).get("enterDelay", 0)))
	var cprio := _prio(cur.name)
	if not cur.loop:
		if target != cur.name and _prio(target) > cprio and rise_persisted:
			return {"to": target, "why": "rise"}
		var nxt = cur.get("next")
		var dest: String = target
		if target == cur.name:
			dest = str(nxt) if nxt != null and str(nxt) != "*" else str(theme.director.start)
		return null if dest == cur.name else {"to": dest, "why": "handover"}
	if target == cur.name:
		return null
	if _prio(target) > cprio:
		return {"to": target, "why": "rise"} if rise_persisted else null
	if _prio(target) == cprio:
		return {"to": target, "why": "lateral"}
	var d := _dir(cur.name)
	if below_since < 0 or now - below_since < _sec(float(d.get("linger", 0))) \
			or now - int(visit.start) < OublietteConductor.jround(float(d.get("minBars", 0)) * float(_clock.samplesPerBeat) * float(_clock.beatsPerBar)):
		return null
	var to := target
	var fall_to = d.get("fallTo")
	if fall_to != null and str(fall_to) != cur.name and _states.has(str(fall_to)) and _prio(str(fall_to)) > _prio(target):
		to = str(fall_to)
	return {"to": to, "why": "fall"}


## Plans a layer switch on its boundary, with its cue when the cue can reach it.
func _plan_switch(l: Dictionary, on: bool, now: int) -> void:
	var s := _state(visit.state)
	var at := str(l.get("at", "now"))
	var base: int = int(visit.start) - int(visit.offset)
	var pos := now - base
	var skipped := []
	var key := "enterCue" if on else "exitCue"
	var name = l.get(key)
	var cue = null
	if name != null:
		cue = _cues.get(str(name))
		if cue == null or cue.kind != "stinger":
			skipped.append({"cue": str(name), "reason": "not a stinger" if cue != null else "no such cue"})
			cue = null
	var boundary := 0
	var cue_at = null
	while true:
		var lead: int = int(cue.landingFrame) if cue != null else 0
		var b := base + int(OublietteConductor.next_boundary(at, float(pos + lead), float(s.frames), bool(s.loop), _clock))
		if cue != null:
			var st := b - int(cue.landingFrame)
			var reason := ""
			if st < now:
				reason = "no room"
			elif _cooling(cue, st):
				reason = "cooldown"
			if reason != "":
				skipped.append({"cue": cue.name, "reason": reason})
				cue = null
				continue
			boundary = b
			cue_at = {"cue": cue.name, "start": st}
		else:
			# a one-shot has no boundary after its end: switch at once
			boundary = maxi(b, now)
		break
	var sw := {"id": _next_id, "layer": l.name, "on": on, "boundary": boundary, "cue": cue_at, "committed": false}
	_next_id += 1
	switches[l.name] = sw
	var act := {"frame": now, "type": "layer-plan", "id": sw.id, "state": s.name, "layer": l.name, "on": on, "at": at,
		"boundary": boundary, "skipped": skipped}
	if cue_at != null:
		act.cue = cue_at.duplicate()
	actions.append(act)
	for k in skipped:
		actions.append({"frame": now, "type": "skip", "cue": k.cue, "reason": k.reason, "via": "layer", "id": sw.id})
	_advance_switch(sw, now)


func _fire(name: String, now: int) -> void:
	if not _cues.has(name):
		actions.append({"frame": now, "type": "skip", "cue": name, "reason": "no such cue", "via": "fire"})
		return
	var cue: Dictionary = _cues[name]
	if cue.kind != "stinger":
		actions.append({"frame": now, "type": "skip", "cue": name, "reason": "not a stinger", "via": "fire"})
		return
	var base: int = int(visit.start) - int(visit.offset)
	var s: Dictionary = _state(visit.state)
	var beat := base + int(OublietteConductor.next_boundary("beat", float(now - base) + float(cue.landingFrame), float(s.frames), bool(s.loop), _clock))
	var start_frame := beat - int(cue.landingFrame)
	if start_frame < now:
		actions.append({"frame": now, "type": "skip", "cue": name, "reason": "no room", "via": "fire"})
	elif _cooling(cue, start_frame):
		actions.append({"frame": now, "type": "skip", "cue": name, "reason": "cooldown", "via": "fire"})
	else:
		_play_cue(cue, start_frame, "fire")


func _tick(now: int) -> void:
	_advance(now)

	while not _queue.is_empty() and int(_queue[0].frame) <= now:
		var q: Dictionary = _queue.pop_front()
		var e: Dictionary = q.e
		if e.has("request") and e.request != null:
			var r := str(e.request)
			if r != target:
				target = r
				target_since = int(q.frame)
			forced = e.get("force", false) == true
			if _prio(target) >= _prio(current()):
				below_since = -1
			elif below_since < 0:
				below_since = int(q.frame)
		if e.has("intensity") and e.intensity != null:
			x_target = clampf(float(e.intensity), 0.0, 1.0)
		if e.has("fire") and e.fire != null:
			_fire(str(e.fire), now)

	var up := _cfg("intensityRise", 0.5) * MIX_BLOCK / sample_rate
	var down := _cfg("intensityFall", 0.08) * MIX_BLOCK / sample_rate
	x = minf(x_target, x + up) if x < x_target else maxf(x_target, x - down)

	if pending == null or not pending.committed:
		var hyst := _cfg("hysteresis", 0.05)
		var s := _state(visit.state)
		for l in s.layers:
			var sw = switches.get(l.name)
			# a layer heading somewhere is judged against where it is heading
			var aim: bool = sw.on if sw != null else visit.on.get(l.name, false)
			var lo := float(l.intensity[0])
			var hi := float(l.intensity[1])
			var nxt: bool = not (x < lo - hyst or x > hi + hyst) if aim else _in_range(x, l.intensity)
			if nxt == aim:
				continue
			if sw != null:
				# crossed back before the switch was under way: drop it
				if not sw.committed:
					_cancel_switch(sw, now, "intensity crossed back")
				continue
			if str(l.get("at", "now")) == "now" and l.get("enterCue" if nxt else "exitCue") == null:
				visit.on[l.name] = nxt
				actions.append({"frame": now, "type": "layer", "state": s.name, "layer": l.name, "on": nxt})
			else:
				_plan_switch(l, nxt, now)

		var w = _wanted(now)
		if pending != null and (w == null or w.to != pending.to):
			var reason := "no longer wanted"
			if w != null:
				reason = "replaced by a %s to %s" % [w.why, w.to]
			elif target == visit.state:
				reason = "the game wants the current state again"
			actions.append({"frame": now, "type": "cancel", "id": pending.id, "from": pending.from, "to": pending.to, "reason": reason})
			pending = null
		if w != null and pending == null:
			var r = _plan(w.to, w.why, now)
			if r != null:
				var id := _next_id
				_next_id += 1
				pending = {"id": id, "from": visit.state, "to": w.to, "why": w.why, "plan": r.plan, "committed": false}
				actions.append({"frame": now, "type": "schedule", "id": id, "from": visit.state, "to": w.to, "why": w.why,
					"plan": r.plan, "skipped": r.skipped})
				for sk in r.skipped:
					actions.append({"frame": now, "type": "skip", "cue": sk.cue, "reason": sk.reason, "via": "transition"})
				_advance(now)
