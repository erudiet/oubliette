## Plays an Oubliette pack: the conductor (docs/conductor.md) driven by the
## director (docs/director.md).
##
## The plugin registers one instance as the `Oubliette` autoload, so music
## survives scene changes and there is exactly one player:
##
##     Oubliette.load_pack("res://music/dungeon")
##     Oubliette.play("crypt")
##     Oubliette.request("combat")
##     Oubliette.intensity = 0.8
##     Oubliette.fire("hit")
##
## How it stays sample-accurate: every stem, cue and state is its own
## AudioStreamPlayer. A silent looping stream counts output frames; under
## AudioServer.lock() no mix step can run, so the clock read there is the
## frame the next step starts at, and play(from) issued there starts on it
## exactly. Every file begins with `preRoll` frames of silence, so a start
## at frame T is issued up to preRoll frames early, seeking into the silence
## by the remaining lead. A state started at its top plays its stems' first
## pass, then their loop; a voice that starts anywhere else is held silent to
## the next mix step and ramps in across it. Volume changes ramp across one
## 512-frame mix step.
##
## The audio thread cannot mix while the lock is held, so nothing slow runs
## under it: players of a file share the stream preload_theme prepared (a
## copy would take ~17 ms for a 30 MB stem), the director runs outside it,
## and starts and volumes are computed outside it for the next mix step. The
## lock covers only the clock check, play(from) and the volume setters; every
## locked span is timed (get_lock_stats).
class_name OublietteMusic
extends Node

## The director moved the music into a state, at the moment it is heard.
signal state_entered(state: String)
## The director planned a move. `seconds` is the time until the boundary.
signal transition_scheduled(from: String, to: String, why: String, seconds: float)
## A planned move was dropped before it was heard.
signal transition_cancelled(from: String, to: String, reason: String)
## A beat of the current state is heard. `beat` counts within the bar (0-based),
## `bar` counts from the state's start, passes included.
signal beat(beat: int, bar: int)
## A bar of the current state is heard.
signal bar(bar: int)
## A cue (stinger or bridge) starts to be heard.
signal cue_played(cue: String, kind: String)
## The director planned a layer switch for a boundary (a layer with `at` or a
## cue). `seconds` is the time until the boundary; `cue` is "" without one.
signal layer_planned(state: String, layer: String, on: bool, seconds: float, cue: String)
## A planned layer switch was dropped before its boundary.
signal layer_cancelled(state: String, layer: String, on: bool, reason: String)
## A theme started (play, or a scenario).
signal theme_started(theme: String)
## The music stopped (after its fade).
signal stopped()
## Every director action as it is decided, with `time` in seconds of the
## theme's clock. For tools and logs.
signal director_action(action: Dictionary)
## A scenario from the manifest finished playing.
signal scenario_finished(name: String)

## Frames the director runs ahead of the mixer, so that every start is known
## before it must be issued. A request waits at most this long (43 ms) plus a
## tick before the director sees it.
const LOOKAHEAD := 2048
const MIX_STEP := 512
const _CLOCK_FRAMES := 1 << 22

## A pack folder to open in _ready (optional; for a player placed in a scene).
@export var pack_path := ""
## A theme to play in _ready once `pack_path` is open (optional).
@export var autoplay_theme := ""
## The bus every stem and cue plays on.
@export var bus: StringName = &"Master":
	set(v):
		bus = v
		for s: Session in _sessions:
			for vc in s.voices:
				if vc.player != null:
					vc.player.bus = v
## Volume of the whole music, in dB, applied to every file.
@export_range(-80, 24, 0.1, "suffix:dB") var volume_db := 0.0
## Inspector-editable director overrides; see OublietteDirectorSettings.
@export var director_settings: OublietteDirectorSettings:
	set(v):
		director_settings = v
		_apply_overrides()

## The open pack, or null.
var pack: OubliettePack
## Skip the director's rules: every request is acted on at its transition's
## next boundary. For auditioning a pack, not for games.
var director_bypass := false:
	set(v):
		director_bypass = v
		if _session != null:
			_session.director.bypass = v
## The game's intensity, 0..1. The director smooths it.
var intensity := 0.0:
	set(v):
		intensity = clampf(v, 0.0, 1.0)
		_push({"intensity": intensity})

var _clock: AudioStreamPlayer
var _clock_prev := 0
var _clock_wraps := 0
var _sessions: Array = []
var _session: Session = null
var _overrides := {}
var _mute := {}
var _solo := {}
var _dead: Array = []
var _lock_t0 := 0
var _lock_stats := {"max_usec": 0, "over": 0, "count": 0, "max_where": "", "max_at": 0}
var _lock_where := ""
var _lock_warned_msec := -1000000

## Longest the player may hold AudioServer.lock(). A 512-frame mix block is
## 10.7 ms; the audio thread waits while the lock is held.
const LOCK_BUDGET_USEC := 2000


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	var w := AudioStreamWAV.new()
	w.format = AudioStreamWAV.FORMAT_8_BITS
	w.mix_rate = int(AudioServer.get_mix_rate())
	w.stereo = false
	var d := PackedByteArray()
	d.resize(_CLOCK_FRAMES)
	w.data = d
	w.loop_mode = AudioStreamWAV.LOOP_FORWARD
	w.loop_begin = 0
	w.loop_end = _CLOCK_FRAMES
	_clock = AudioStreamPlayer.new()
	_clock.name = "Clock"
	_clock.stream = w
	add_child(_clock)
	_clock.play()
	if pack_path != "":
		load_pack(pack_path)
		if autoplay_theme != "" and pack != null and pack.is_valid():
			play(autoplay_theme)


# ================================================================= public API

## Opens a pack folder (res://, user:// or an absolute path). Stops the music.
## Returns OK, or ERR_FILE_NOT_FOUND / ERR_INVALID_DATA (see pack.error).
func load_pack(path: String) -> Error:
	stop(0.0)
	var p := OubliettePack.open(path)
	if not p.is_valid():
		push_error("Oubliette: " + p.error)
		pack = p
		return ERR_FILE_NOT_FOUND if p.error.begins_with("no manifest") else ERR_INVALID_DATA
	pack = p
	return OK


## Starts a theme (default: the pack's first) in its start state, or in
## `state`. Whatever plays fades out over `fade` seconds while the new theme
## fades in over the same time; with nothing playing it starts at once.
func play(theme := "", fade := 0.0, state := "") -> bool:
	if pack == null or not pack.is_valid():
		push_error("Oubliette: play() before a pack is loaded")
		return false
	if theme == "":
		theme = pack.theme_names()[0]
	var entry := pack.theme(theme)
	if entry.is_empty():
		push_error("Oubliette: the pack has no theme \"%s\"" % theme)
		return false
	if state != "" and not _has_state(entry, state):
		push_error("Oubliette: theme \"%s\" has no state \"%s\"" % [theme, state])
		return false
	pack.preload_theme(theme)
	_start_session(entry, fade, state, intensity, null)
	return true


## Asks for a state. The director decides when (docs/director.md).
func request(state: String) -> bool:
	return _push({"request": state})


## Asks for a state and skips the director's waiting rules until the next
## request. A committed transition still completes first.
func force(state: String) -> bool:
	return _push({"request": state, "force": true})


## Plays a stinger on the next beat it can land on, unless it is cooling down.
func fire(cue: String) -> void:
	_push({"fire": cue})


func set_intensity(value: float) -> void:
	intensity = value


## Fades out over `fade` seconds and stops.
func stop(fade := 1.0) -> void:
	for s: Session in _sessions.duplicate():
		s.announce_stop = s.announce_stop or s == _session
		_fade_session(s, fade, "stop")


## Fades out and pauses. The music resumes exactly where it paused.
func pause(fade := 0.5) -> void:
	if _session != null and not _session.paused:
		_fade_session(_session, fade, "pause")


func resume(fade := 0.5) -> void:
	var s := _session
	if s == null or (not s.paused and s.master_then != "pause"):
		return
	_lock("resume")
	var out := _clock_frames()
	if s.paused:
		# a pausing stream mixes one more (faded) step before it stops
		s.base_out += out - s.pause_out - MIX_STEP
		for v in s.voices:
			if v.started:
				v.player.stream_paused = false
		s.paused = false
	var m := s.music_frame(out)
	s.set_master(m, s.frames(fade), s.master_gain(m), 1.0, "")
	_unlock()


func is_playing() -> bool:
	return _session != null


func is_paused() -> bool:
	return _session != null and _session.paused


## The theme playing, or "".
func current_theme() -> String:
	return _session.theme_name if _session != null else ""


## The state playing (or committed to play next), or "".
func current_state() -> String:
	return _session.director.current() if _session != null else ""


## The state the game last asked for, or "".
func requested_state() -> String:
	return _session.director.target if _session != null else ""


## Overrides one director value of a state at runtime: priority, minBars,
## linger, fallTo, enterDelay. `null` removes the override. Overrides belong
## to a theme (default: the one playing) and outlive restarts of it.
func set_state_value(state: String, field: String, value, theme := "") -> void:
	var o: Dictionary = _over(theme).states
	if not o.has(state):
		o[state] = {}
	if value == null:
		o[state].erase(field)
	else:
		o[state][field] = value
	_apply_overrides()


## Overrides a theme-level director value at runtime: start, intensityRise,
## intensityFall, hysteresis, stingerCooldown. `null` removes the override.
func set_director_value(field: String, value, theme := "") -> void:
	var o: Dictionary = _over(theme).director
	if value == null:
		o.erase(field)
	else:
		o[field] = value
	_apply_overrides()


## Overrides one cue's cooldown in seconds. `null` removes the override.
func set_cue_cooldown(cue: String, seconds, theme := "") -> void:
	var o: Dictionary = _over(theme).cues
	if seconds == null:
		o.erase(cue)
	else:
		o[cue] = float(seconds)
	_apply_overrides()


## Drops a theme's runtime overrides (default: the one playing); the settings
## resource still applies.
func clear_overrides(theme := "") -> void:
	_overrides.erase(theme if theme != "" else current_theme())
	_apply_overrides()


## The manifest theme entry with every override applied: what the director reads.
func effective_theme(theme := "") -> Dictionary:
	if pack == null:
		return {}
	return _merged(pack.theme(theme if theme != "" else current_theme()))


## Mutes a layer (by name, in every state). "cues" mutes the cues.
func set_layer_mute(layer: String, muted: bool) -> void:
	_mute[layer] = muted


## Solos layers: while any layer is soloed, only soloed layers sound.
func set_layer_solo(layer: String, solo: bool) -> void:
	_solo[layer] = solo


## Plays one of the manifest's scenarios (the ones `oubliette audit` renders)
## on the theme playing or on `theme`, from the start. Game events are
## ignored while it plays. Emits scenario_finished after its tail.
func run_scenario(name: String, theme := "", tail_seconds := 6.0) -> bool:
	if pack == null or not pack.is_valid():
		return false
	if theme == "":
		theme = current_theme() if current_theme() != "" else pack.theme_names()[0]
	var entry := pack.theme(theme)
	for sc in entry.get("scenarios", []):
		if sc.name == name:
			pack.preload_theme(theme)
			_start_session(entry, 0.0, str(sc.get("start", "")) if sc.get("start") != null else "", float(sc.get("intensity", 0.0)), sc, tail_seconds)
			return true
	push_error("Oubliette: theme \"%s\" has no scenario \"%s\"" % [theme, name])
	return false


## The scenarios the manifest carries for a theme: [{name, description, duration, builtIn, events}].
func scenarios(theme := "") -> Array:
	if pack == null:
		return []
	return pack.theme(theme if theme != "" else current_theme()).get("scenarios", [])


## How long the player has held the audio lock: {max_usec, max_where (which
## section: process, start, fade, resume), max_at (its index), over (spans
## above LOCK_BUDGET_USEC), count}. Debug builds warn (at most once a second) when a
## span goes over the budget.
func get_lock_stats() -> Dictionary:
	return _lock_stats.duplicate()


func reset_lock_stats() -> void:
	_lock_stats = {"max_usec": 0, "over": 0, "count": 0, "max_where": "", "max_at": 0}


## Everything a tool needs to show what the director and conductor are doing.
func get_status() -> Dictionary:
	if _session == null:
		return {"playing": false}
	return _session.status(self)


## The director of the theme playing (read it, don't drive it), or null.
func get_director() -> OublietteDirector:
	return _session.director if _session != null else null


# ================================================================ internals

func _push(event: Dictionary) -> bool:
	var s := _session
	if s == null or s.scenario != null:
		return false
	if event.has("request") and not s.director.has_state(str(event.request)):
		push_error("Oubliette: theme \"%s\" has no state \"%s\"" % [s.theme_name, event.request])
		return false
	# while paused the music's clock is stopped: stamp events with the paused frame
	var out := s.pause_out if s.paused else _clock_frames()
	return s.director.push_event(int(s.music_frame(out)), event)


func _has_state(entry: Dictionary, state: String) -> bool:
	for st in entry.states:
		if st.name == state:
			return true
	return false


func _clock_frames() -> int:
	var f := int(round(_clock.get_playback_position() * AudioServer.get_mix_rate()))
	if f < _clock_prev:
		_clock_wraps += 1
	_clock_prev = f
	return _clock_wraps * _CLOCK_FRAMES + f


func _merged(entry: Dictionary) -> Dictionary:
	if entry.is_empty():
		return entry
	var t: Dictionary = entry.duplicate(true)
	var dir_over := {}
	var state_over := {}
	var cue_over := {}
	if director_settings != null and director_settings.applies_to(t.name):
		dir_over.merge(director_settings.director_overrides(), true)
		for k in director_settings.state_overrides():
			state_over[k] = director_settings.state_overrides()[k].duplicate()
		cue_over.merge(director_settings.cue_cooldowns, true)
	var rt: Dictionary = _overrides.get(t.name, {"director": {}, "states": {}, "cues": {}})
	dir_over.merge(rt.director, true)
	for k in rt.states:
		if not state_over.has(k):
			state_over[k] = {}
		state_over[k].merge(rt.states[k], true)
	cue_over.merge(rt.cues, true)
	t.director.merge(dir_over, true)
	for st in t.states:
		if state_over.has(st.name):
			for f in state_over[st.name]:
				if state_over[st.name][f] == null:
					st.director.erase(f)
				else:
					st.director[f] = state_over[st.name][f]
	for c in t.get("cues", []):
		if cue_over.has(c.name):
			c.cooldown = float(cue_over[c.name])
		elif c.kind == "stinger" and dir_over.has("stingerCooldown"):
			c.cooldown = float(dir_over.stingerCooldown)
	return t


func _over(theme: String) -> Dictionary:
	if theme == "":
		theme = current_theme()
	if not _overrides.has(theme):
		_overrides[theme] = {"director": {}, "states": {}, "cues": {}}
	return _overrides[theme]


func _apply_overrides() -> void:
	if _session != null and pack != null:
		_session.director.set_theme(_merged(_session.entry))


func _start_session(entry: Dictionary, fade: float, state: String, start_intensity: float, scenario, tail := 6.0) -> void:
	var theme := _merged(entry)
	if state != "":
		theme.director.start = state
	var s := Session.new()
	s.music = self
	s.entry = entry
	s.theme_name = entry.name
	s.sr = pack.sample_rate()
	s.inc = floor(s.sr / AudioServer.get_mix_rate() * 65536.0) / 65536.0
	s.pre = pack.pre_roll()
	s.spb = float(entry.samplesPerBeat)
	s.bpb = int(entry.beatsPerBar)
	s.phrase_bars = int(entry.phraseBars)
	s.director = OublietteDirector.new(theme, s.sr, start_intensity)
	s.director.bypass = director_bypass
	s.scenario = scenario
	if scenario != null:
		s.limit = OublietteConductor.jround(float(scenario.duration) * s.sr)
		s.end_at = s.limit + OublietteConductor.jround(tail * s.sr)
		for e in scenario.events:
			s.director.push_event(OublietteConductor.jround(float(e.at) * s.sr), e)
	var had := not _sessions.is_empty()
	s.set_master(0.0, s.frames(fade) if had else 0, 0.0 if had and fade > 0.0 else 1.0, 1.0, "")
	# Decide and prepare the first step outside the lock, for music frame 0 at
	# the next mix step; under the lock, check that no step ran meanwhile.
	_decide(s, 0.0)
	var ahead := _clock_frames()
	s.base_out = float(ahead)
	_prepare(s, ahead)
	_lock("start")
	var out := _clock_frames()
	for old: Session in _sessions.duplicate():
		_fade_session(old, fade, "stop", out)
	if out != ahead:
		s.base_out = float(out)
		_prepare(s, out)
	_sessions.append(s)
	_session = s
	s.apply()
	_unlock()
	_flush_signals(s)
	theme_started.emit(s.theme_name)


func _fade_session(s: Session, fade: float, then: String, out := -1) -> void:
	var lock := out < 0
	if lock:
		_lock("fade")
		out = _clock_frames()
	if s == _session and then == "stop":
		_session = null
	if s.paused:
		if then == "stop":
			s.master_then = "stop"
			_finish_fade(s, out)
	else:
		var m := s.music_frame(out)
		s.set_master(m, s.frames(fade), s.master_gain(m), 0.0, then)
		if fade <= 0.0:
			_finish_fade(s, out)
	if lock:
		_unlock()


func _finish_fade(s: Session, out: int) -> void:
	if s.master_then == "stop":
		s.kill()
		_sessions.erase(s)
		if _session == s:
			_session = null
		if s.announce_stop:
			s.signals.append(["stopped", []])
		_dead.append(s)
	elif s.master_then == "pause":
		for v in s.voices:
			if v.started:
				v.player.stream_paused = true
		s.paused = true
		s.pause_out = out
		s.master_then = ""


func _process(_delta: float) -> void:
	if _sessions.is_empty():
		_clock_frames()
		return
	# Everything is decided and computed outside the audio lock for the mix
	# step the clock says is next. The lock is held only to check that no step
	# ran meanwhile (else it is computed again, for the new step) and to start
	# players and set volumes, which must all land on that step.
	var ahead := _clock_frames()
	for s: Session in _sessions:
		if not s.paused:
			_decide(s, s.music_frame(ahead))
			_prepare(s, ahead)
	_lock("process")
	var out := _clock_frames()
	var all := _sessions.duplicate()
	for s: Session in all:
		if s.paused:
			continue
		var m := s.music_frame(out)
		if s.master_then != "" and m >= s.master_start + s.master_frames:
			_finish_fade(s, out)
			continue
		if out != ahead:
			_prepare(s, out)
		s.apply()
		if s.end_at >= 0 and m >= s.end_at:
			s.kill()
			_sessions.erase(s)
			if _session == s:
				_session = null
			s.signals.append(["scenario_finished", [s.scenario.name]])
	_unlock()
	var latency := AudioServer.get_output_latency() * AudioServer.get_mix_rate()
	for s: Session in all:
		if not s.paused and _sessions.has(s):
			s.audible(s.music_frame(out - latency))
		_flush_signals(s)
	for s: Session in _dead:
		_flush_signals(s)
	_dead.clear()


## Runs the director LOOKAHEAD frames past music frame `m` and turns its new
## actions into voices. Outside the lock.
func _decide(s: Session, m: float) -> void:
	var horizon := int(m) + LOOKAHEAD
	if s.limit >= 0:
		horizon = mini(horizon, s.limit)
	s.director.advance_to(horizon)
	s.take_actions()


## Computes the session's starts and volumes for the mix step at output
## frame `out`, and creates (but does not start) the players it needs.
## Session.apply() then issues them, under the lock.
func _prepare(s: Session, out: int) -> void:
	var m := s.music_frame(out)
	var user := db_to_linear(volume_db)
	var any_solo := false
	for k in _solo:
		any_solo = any_solo or _solo[k]
	s.run_voices(m, out, user, _mute, _solo if any_solo else {})


## Every AudioServer.lock() of the player goes through these two, so each
## locked span is measured. Nothing that can take long (loading, copying
## audio) may run between them.
func _lock(where: String) -> void:
	AudioServer.lock()
	_lock_t0 = Time.get_ticks_usec()
	_lock_where = where


func _unlock() -> void:
	var span := Time.get_ticks_usec() - _lock_t0
	AudioServer.unlock()
	_lock_stats.count += 1
	if span > _lock_stats.max_usec:
		_lock_stats.max_usec = span
		_lock_stats.max_where = _lock_where
		_lock_stats.max_at = _lock_stats.count
	if span > LOCK_BUDGET_USEC:
		_lock_stats.over += 1
		if OS.is_debug_build() and Time.get_ticks_msec() - _lock_warned_msec >= 1000:
			_lock_warned_msec = Time.get_ticks_msec()
			push_warning("Oubliette: the audio lock was held %.1f ms (budget %.1f ms); expect a crackle" % [span / 1000.0, LOCK_BUDGET_USEC / 1000.0])


## The shared, prepared stream of a file, for use under the lock: never loads.
## A file preload_theme did not load plays as silence.
func _stream_for(file_entry: Dictionary) -> AudioStreamWAV:
	var c := pack.cached(file_entry)
	if not c[1]:
		push_warning("Oubliette: %s was not preloaded; it plays as silence (call preload_theme first)" % file_entry.get("path", ""))
		return null
	return c[0]


func _flush_signals(s: Session) -> void:
	var sigs: Array = s.signals
	s.signals = []
	for e in sigs:
		callv("emit_signal", [e[0]] + e[1])


# ================================================================== session

## One theme playing: its director, its clock mapping and its players.
class Session:
	extends RefCounted

	var music: OublietteMusic
	var entry: Dictionary
	var theme_name := ""
	var director: OublietteDirector
	var sr := 48000.0
	var inc := 1.0
	var pre := 9375
	var spb := 24000.0
	var bpb := 4
	var phrase_bars := 2
	## output frame at which music frame 0 plays
	var base_out := 0.0
	var paused := false
	var pause_out := 0
	var scenario = null
	var limit := -1
	var end_at := -1
	var master_start := 0.0
	var master_frames := 0
	var master_g0 := 1.0
	var master_g1 := 1.0
	var master_then := ""
	var announce_stop := false
	var voices: Array = []
	var visits: Array = []
	var cur_visit = null
	var pending_dest = null
	var schedules := {}
	## planned layer switches of the current visit, by id: the plan action plus `cancel_at` (-1 while live)
	var layer_plans := {}
	var log: Array = []
	var signals: Array = []
	var _taken := 0
	var _heard_visit = null
	var _last_beat := -1
	var _last_bar := -1
	var _now := 0.0
	## the largest step the audio clock has taken between two runs (it moves
	## by the output buffer), capped at a quarter of the tail lead
	var _tick := 0.0

	func music_frame(out: float) -> float:
		return (out - base_out) * inc

	func frames(seconds: float) -> int:
		return OublietteConductor.jround(seconds * sr)

	func set_master(at: float, n: int, g0: float, g1: float, then: String) -> void:
		master_start = at
		master_frames = n
		master_g0 = g0
		master_g1 = g1
		master_then = then

	func master_gain(t: float) -> float:
		if master_frames <= 0 or t >= master_start + master_frames:
			return master_g1
		if t <= master_start:
			return master_g0
		var x := (t - master_start) / master_frames
		if master_g1 >= master_g0:
			return master_g0 + (master_g1 - master_g0) * OublietteConductor.fade_in_gain(x)
		return master_g1 + (master_g0 - master_g1) * OublietteConductor.fade_out_gain(x)

	func kill() -> void:
		for v in voices:
			_free_voice(v)
		voices.clear()

	# --------------------------------------------------------- director -> plan

	func take_actions() -> void:
		var acts: Array = director.actions
		while _taken < acts.size():
			var a: Dictionary = acts[_taken]
			_taken += 1
			_apply(a)
			if layer_plans.size() > 64:
				for id in layer_plans.keys():
					if float(layer_plans[id].boundary) < _now - sr:
						layer_plans.erase(id)
			var timed := a.duplicate()
			timed.time = float(a.frame) / sr
			log.append(timed)
			if log.size() > 4000:
				log = log.slice(-2000)
			signals.append(["director_action", [timed]])

	func _state(name: String) -> Dictionary:
		return director.state_model(name)

	func _new_visit(state: String, start: int, offset: int, arriving, on: Dictionary) -> Dictionary:
		var model := _state(state)
		var v := {"state": state, "start": start, "offset": offset, "arriving": arriving, "leaving": null,
			"sw": {}, "fade": {}, "model": model, "heard": false}
		for l in model.layers:
			v.sw[l.name] = [[start, bool(on.get(l.name, false)), 0.0]]
			v.fade[l.name] = [OublietteConductor.jround(float(l.fadeIn) * spb), OublietteConductor.jround(float(l.fadeOut) * spb)]
		visits.append(v)
		for l in model.layers:
			# runs under the audio lock: only look up what preload_theme prepared
			var st: AudioStreamWAV = music._stream_for(l.file)
			if st == null:
				continue
			voices.append({"kind": "layer", "layer": l.name, "visit": v, "stream": st, "player": null,
				"tail": music.pack.tail(l.file) if model.loop else {}, "tail_end": music.pack.tail(l.file) if model.loop else {},
				"exits": l.get("exits", {}) if model.loop else {}, "handed": null, "is_tail": false, "tail_base": 0, "tail_of": null,
				"start": start, "offset": offset, "loop": bool(model.loop), "frames": int(model.frames),
				"length": int(l.file.frames), "intro": int(l.file.get("introFrames", 0)) if model.loop else 0,
				"clean": offset == 0, "begin": start, "ramp_at": OublietteConductor.entry_ramp_start(start, offset),
				"xfade": -1.0, "xin": -1.0, "started": false, "exit_at": -1, "stop_at": -1, "done": false, "gain": 0.0, "from": 0.0})
		return v

	func _apply(a: Dictionary) -> void:
		match a.type:
			"enter":
				var on := {}
				for n in a.layers:
					on[n] = true
				if pending_dest != null and pending_dest.state == a.state and int(pending_dest.start) == int(a.frame):
					for l in pending_dest.model.layers:
						pending_dest.sw[l.name] = [[int(a.frame), on.has(l.name), 0.0]]
					cur_visit = pending_dest
					pending_dest = null
					schedules.clear()
				else:
					cur_visit = _new_visit(a.state, int(a.frame), int(a.offset), null, on)
			"layer":
				if cur_visit != null and cur_visit.state == a.state:
					var sw: Array = cur_visit.sw[a.layer]
					var g0 := _layer_level(cur_visit, a.layer, float(a.frame))
					sw.append([int(a.frame), bool(a.on), g0])
			"layer-plan":
				var lp := a.duplicate()
				lp.cancel_at = -1
				lp.visit = cur_visit
				layer_plans[a.id] = lp
				signals.append(["layer_planned", [a.state, a.layer, a.on, (float(a.boundary) - _now) / sr,
					str(a.cue.cue) if a.has("cue") else ""]])
			"layer-cancel":
				if layer_plans.has(a.id):
					layer_plans[a.id].cancel_at = int(a.frame)
			"skip":
				# a layer cue dropped when its start came round: the switch goes ahead without it
				if a.get("via") == "layer" and layer_plans.has(a.get("id", -1)):
					layer_plans[a.id].erase("cue")
				signals.append(["layer_cancelled", [a.state, a.layer, a.on, a.reason]])
			"schedule":
				var p: Dictionary = a.plan
				schedules[a.id] = {"from": a.from, "to": a.to, "why": a.why, "plan": p, "source": cur_visit}
				if cur_visit != null:
					_set_leaving(cur_visit, p)
				var on := {}
				for l in _state(a.to).layers:
					on[l.name] = director.x >= float(l.intensity[0]) and director.x <= float(l.intensity[1])
				pending_dest = _new_visit(a.to, int(p.destStart), int(p.destOffset), p, on)
				signals.append(["transition_scheduled", [a.from, a.to, a.why, (float(p.boundary) - _now) / sr]])
			"cancel":
				var sch = schedules.get(a.id)
				if sch != null and sch.source != null:
					_set_leaving(sch.source, null)
				if pending_dest != null:
					for v in voices:
						if v.visit == pending_dest:
							_free_voice(v)
							v.done = true
					visits.erase(pending_dest)
					pending_dest = null
				signals.append(["transition_cancelled", [a.from, a.to, a.reason]])
			"cue":
				var cue := {}
				for c in director.theme.get("cues", []):
					if c.name == a.cue:
						cue = c
				var st: AudioStreamWAV = music._stream_for(cue.file) if not cue.is_empty() else null
				if st != null:
					voices.append({"kind": "cue", "cue": a.cue, "cue_kind": a.kind, "layer": "cues", "visit": null, "stream": st,
						"tail": {}, "handed": null, "is_tail": false, "tail_base": 0, "tail_of": null,
						"player": null, "start": int(a.frame), "offset": 0, "loop": false, "frames": int(cue.frames),
						"length": int(cue.file.frames), "intro": 0, "clean": true, "begin": int(a.frame), "ramp_at": -1.0,
						"xfade": -1.0, "xin": -1.0, "started": false, "exit_at": -1, "stop_at": -1,
						"done": false, "heard": false, "gain": 0.0, "from": 0.0})

	func _set_leaving(visit: Dictionary, p) -> void:
		visit.leaving = p
		for v in voices:
			if v.visit != visit or v.done:
				continue
			if p == null:
				if v.has("tail_end") and not v.is_tail:
					v.tail = v.tail_end
				# the move was cancelled: a loop that began to hand over to its tail keeps looping
				if v.handed != null:
					_free_voice(v.handed)
					v.handed.done = true
					v.handed = null
					v.xfade = -1.0
				if v.is_tail and v.tail_of == null:
					_untail(v)
				v.exit_at = -1
				v.stop_at = -1
			else:
				if int(p.sourceFadeFrames) > 0 or not v.is_tail:
					v.stop_at = int(p.boundary) + int(p.sourceFadeFrames) if int(p.sourceFadeFrames) > 0 else -1
				if not v.is_tail:
					v.exit_at = int(p.boundary) if p.sourceExits and v.loop else -1
					if v.exit_at >= 0:
						v.tail = _exit_for(v, visit, p)
						# no ring-out on this boundary (an older pack): the loop is cut there
						if v.tail.is_empty() and int(p.sourceFadeFrames) == 0:
							v.exit_at = -1
							v.stop_at = int(p.boundary)

	## What a looping voice plays once it leaves at the plan's boundary: the
	## stem's tail at the loop's end, or the ring-out of a boundary inside the
	## loop (docs/conductor.md, Ring-outs), as {stream, base, length, ring}:
	## `base` is the file frame the boundary plays, `ring` the frames after it.
	func _exit_for(v: Dictionary, visit: Dictionary, p: Dictionary) -> Dictionary:
		var regions: Array = v.exits.get("regions", [])
		var r = OublietteConductor.exit_region(regions, int(p.boundary) - (int(visit.start) - int(visit.offset)), int(v.frames))
		if r == null:
			return {}
		if r is String:
			return v.tail_end
		var st: AudioStreamWAV = music._stream_for(v.exits)
		if st == null:
			return {}
		return {"stream": st, "base": int(r.start), "length": int(v.exits.frames), "ring": int(r.frames)}

	# ------------------------------------------------------------- envelopes

	func _layer_level(visit: Dictionary, layer: String, t: float) -> float:
		var sw: Array = visit.sw[layer]
		var i := sw.size() - 1
		while i > 0 and float(sw[i][0]) > t:
			i -= 1
		if i == 0:
			return 1.0 if sw[0][1] else 0.0
		var f: Array = visit.fade[layer]
		var on: bool = sw[i][1]
		var n: int = f[0] if on else f[1]
		var x := (t - float(sw[i][0])) / n if n > 0 else 1.0
		var g0: float = sw[i][2]
		return g0 + (1.0 - g0) * OublietteConductor.fade_in_gain(x) if on else g0 * OublietteConductor.fade_out_gain(x)

	## The conductor's gain for a voice at music frame t (docs/conductor.md).
	func env(v: Dictionary, t: float) -> float:
		if v.kind == "cue":
			return 1.0
		var visit: Dictionary = v.visit
		var g := _layer_level(visit, v.layer, t)
		var arr = visit.arriving
		if arr != null and int(arr.destFadeFrames) > 0:
			g *= OublietteConductor.fade_in_gain((t - float(visit.start)) / float(arr.destFadeFrames))
		var out = visit.leaving
		if out != null and int(out.sourceFadeFrames) > 0 and t >= float(out.boundary):
			g *= OublietteConductor.fade_out_gain((t - float(out.boundary)) / float(out.sourceFadeFrames))
		return g

	# --------------------------------------------------------------- players

	func run_voices(m: float, out: int, user: float, mute: Dictionary, solo: Dictionary) -> void:
		if m > _now and _now > 0.0:
			_tick = maxf(_tick, minf(m - _now, OubliettePack.TAIL_LEAD / 4.0))
		_now = m
		var step := OublietteMusic.MIX_STEP * inc
		var t_vol := m + step
		var gm := master_gain(t_vol) * user
		var added := []
		for v in voices:
			if v.done:
				continue
			if (v.stop_at >= 0 and m >= v.stop_at) or (v.xfade >= 0.0 and m >= v.xfade + 2.0 * step):
				_free_voice(v)
				v.done = true
				continue
			var lead: float = float(v.begin) - m
			var exiting: bool = v.exit_at >= 0 and not v.is_tail and m >= float(v.exit_at) - OubliettePack.TAIL_LEAD + 2.0 * step
			if not v.started:
				if lead > pre:
					continue
				# a loop that starts this close to its exit starts on its tail
				if exiting:
					_to_tail(v, null)
					if v.done:
						continue
				_prepare_start(v, m)
				if v.done:
					continue
			elif not v.player.playing:
				_free_voice(v)
				v.done = true
				continue
			elif exiting and v.handed == null:
				# leave the loop: a second player takes over on the stem's tail
				var nv = _hand_over(v, m)
				if nv != null:
					added.append(nv)
			var g := env(v, t_vol) * gm * OublietteConductor.entry_ramp_gain(v.ramp_at, t_vol)
			if v.xfade >= 0.0:
				g *= 1.0 - OublietteConductor.entry_ramp_gain(v.xfade, t_vol)
			if v.xin >= 0.0:
				g *= OublietteConductor.entry_ramp_gain(v.xin, t_vol)
			if mute.get(v.layer, false) or (not solo.is_empty() and not solo.get(v.layer, false)):
				g = 0.0
			v.gain = g
		voices.append_array(added)
		voices = voices.filter(func(v): return not v.done)
		var keep := []
		for vi in visits:
			if vi == cur_visit or vi == pending_dest or voices.any(func(v): return v.visit == vi):
				keep.append(vi)
		visits = keep

	## A looping voice that exits must play its stem's tail, which follows the
	## loop end in the file. Its stream is shared with every other player of the
	## stem and must keep looping, so a second player takes over on the tail
	## stream (pack.tail(): the loop's last TAIL_LEAD frames, then the tail; or a
	## ring-out region, which starts with the same lead, when the loop is left
	## on a boundary inside it),
	## in phase, a couple of blocks before the exit: a one-block crossfade
	## between identical signals. Volumes only change when the audio clock
	## moves, so where it moves in steps longer than two blocks (a large output
	## buffer) the crossfade is placed two of those steps before the exit: the
	## loop must be silent by the boundary, or its next downbeat is heard under
	## the ring-out. A voice still in its first pass hands over
	## the same way: the loop's last stretch is the first pass's (the first pass
	## is blended into it, docs/pack-format.md), so the signals are near-identical.
	func _hand_over(v: Dictionary, m: float):
		if v.tail.is_empty():
			return null
		var step := OublietteMusic.MIX_STEP * inc
		var guard: float = 2.0 * (_tick if _tick > 2.0 * step else float(OublietteMusic.MIX_STEP))
		var at := floorf((float(v.exit_at) - guard) / OublietteMusic.MIX_STEP) * OublietteMusic.MIX_STEP
		# the new player first mixes one silent step
		v.xfade = maxf(at, ceilf(m / step) * step + step)
		var nv: Dictionary = v.duplicate()
		nv.player = null
		nv.started = false
		nv.clean = false
		nv.begin = int(m)
		nv.ramp_at = -1.0
		nv.xfade = -1.0
		nv.xin = v.xfade
		_to_tail(nv, v)
		v.handed = nv
		return nv

	## Makes a voice play its stem's tail stream: music frame `exit_at` is the
	## loop end. `from` is the voice it takes over from, or null.
	func _to_tail(v: Dictionary, from) -> void:
		if v.tail.is_empty():
			v.done = true
			return
		v.is_tail = true
		v.tail_of = from
		v.tail_at = v.exit_at
		v.loop_stream = v.stream
		v.loop_length = v.length
		v.stream = v.tail.stream
		if v.tail.has("base"):
			# a ring-out region: it ends where the next region's lead begins
			v.tail_base = int(v.tail.base)
			v.length = int(v.tail.length)
			v.stop_at = int(v.exit_at) + int(v.tail.ring)
		else:
			v.tail_base = pre + int(v.intro) + int(v.frames) - int(v.tail.origin)
			v.length = int(v.length) - int(v.tail.origin)
		v.exit_at = -1
		v.handed = null

	## Undoes _to_tail on a voice that started on its tail (its move was cancelled).
	func _untail(v: Dictionary) -> void:
		_free_voice(v)
		v.started = false
		v.is_tail = false
		v.stream = v.loop_stream
		v.length = v.loop_length
		v.tail = v.tail_end
		v.ramp_at = 0.0

	## Issues what run_voices computed: starts the players due and sets every
	## volume. Under the lock, on the mix step run_voices computed for.
	func apply() -> void:
		for v in voices:
			if v.done or v.player == null:
				continue
			if not v.started:
				v.player.play((roundf(v.from) + 0.5) / sr)
				v.started = true
			v.player.volume_linear = v.gain

	func _prepare_start(v: Dictionary, m: float) -> void:
		# The file frame for music frame m, by the conductor's mapping. A start
		# issued early seeks into the pre-roll's silence (a clean start) or into
		# the loop, held silent until its entry ramp (a part-way start).
		var from: float
		if v.is_tail:
			from = float(v.tail_base) + (m - float(v.tail_at))
		else:
			var rel := m - float(v.start) + float(v.offset)
			from = pre + OublietteConductor.stem_frame(v.intro, v.frames, v.loop, rel, v.clean)
		if from >= v.length:
			v.done = true
			return
		# Godot plays a new player's first step at full volume: anything that
		# is not the pre-roll's silence (a late start after a hitch, a part-way
		# start) is held silent for that step and ramps in on the next.
		if (from > pre and not v.is_tail) or (v.is_tail and v.tail_of == null) or v.ramp_at >= 0.0:
			v.ramp_at = maxf(v.ramp_at, m + OublietteMusic.MIX_STEP * inc)
		v.from = from
		if v.player == null:
			var p := AudioStreamPlayer.new()
			p.stream = v.stream
			p.bus = music.bus
			p.volume_linear = 0.0
			music.add_child(p)
			v.player = p

	func _free_voice(v: Dictionary) -> void:
		if v.player != null:
			v.player.stop()
			v.player.queue_free()
			v.player = null

	# ---------------------------------------------------- what is heard, when

	func audible(ma: float) -> void:
		for vi in visits:
			if not vi.heard and vi != pending_dest and float(vi.start) <= ma:
				vi.heard = true
				_heard_visit = vi
				_last_beat = -1
				_last_bar = -1
				signals.append(["state_entered", [vi.state]])
		for v in voices:
			if v.kind == "cue" and not v.heard and float(v.start) <= ma:
				v.heard = true
				signals.append(["cue_played", [v.cue, v.cue_kind]])
		if _heard_visit == null:
			return
		var pos := ma - float(_heard_visit.start - _heard_visit.offset)
		if pos < 0:
			return
		var b := int(floor(pos / spb))
		if b != _last_beat:
			_last_beat = b
			var br := b / bpb
			if br != _last_bar:
				_last_bar = br
				signals.append(["bar", [br]])
			signals.append(["beat", [b % bpb, br]])

	# ----------------------------------------------------------------- status

	func status(owner: OublietteMusic) -> Dictionary:
		var d := director
		var out := owner._clock_frames()
		var m := (float(pause_out) - base_out) * inc if paused else music_frame(out)
		var ma := m if paused else music_frame(out - AudioServer.get_output_latency() * AudioServer.get_mix_rate())
		var vi = _heard_visit if _heard_visit != null else cur_visit
		var st := {}
		if vi != null:
			var model: Dictionary = vi.model
			var pos := maxf(0.0, ma - float(vi.start - vi.offset))
			var frames_len := float(model.frames)
			var in_pass := fmod(pos, frames_len) if model.loop else minf(pos, frames_len)
			var bar_frames := spb * bpb
			st = {
				"state": vi.state, "since": (ma - float(vi.start)) / sr, "loop": model.loop,
				"beat": int(floor(in_pass / spb)) % bpb, "bar": int(floor(in_pass / bar_frames)),
				"bars": int(round(frames_len / bar_frames)), "phrase_bar": int(floor(in_pass / bar_frames)) % phrase_bars,
				"pass": int(floor(pos / frames_len)) if model.loop else 0, "pass_progress": in_pass / frames_len,
			}
		var pend = null
		if d.pending != null:
			var p: Dictionary = d.pending.plan
			pend = {"from": d.pending.from, "to": d.pending.to, "why": d.pending.why, "committed": d.pending.committed,
				"leave": p.leave, "boundary_in": (float(p.boundary) - ma) / sr, "dest_in": (float(p.destStart) - ma) / sr,
				"bridge": p.bridge.cue if p.has("bridge") else "", "stinger": p.stinger.cue if p.has("stinger") else ""}
		var cur := d.current()
		var cdir: Dictionary = d.state_model(d.visit.state).get("director", {})
		var fall := {}
		if d.below_since >= 0:
			fall.wanting_lower_for = maxf(0.0, (ma - float(d.below_since)) / sr)
			fall.linger = float(cdir.get("linger", 0))
		var min_bars_left := maxf(0.0, float(cdir.get("minBars", 0)) * spb * bpb - (ma - float(d.visit.start))) / (spb * bpb)
		var layers := []
		var tv := m + OublietteMusic.MIX_STEP * inc
		for id in layer_plans.keys():
			var lp: Dictionary = layer_plans[id]
			if float(lp.boundary) <= ma or (lp.cancel_at >= 0 and float(lp.cancel_at) <= ma):
				layer_plans.erase(id)
		for v in voices:
			if v.kind == "layer" and v.visit == cur_visit and v.xfade < 0.0:
				# the switch heard last, and the one waiting for its boundary
				var sws: Array = cur_visit.sw[v.layer]
				var i := sws.size() - 1
				while i > 0 and float(sws[i][0]) > ma:
					i -= 1
				var row := {"name": v.layer, "on": sws[i][1], "level": env(v, tv), "range": _layer_range(v.layer), "pending": null}
				for lp in layer_plans.values():
					if lp.visit == cur_visit and lp.layer == v.layer and float(lp.frame) <= ma:
						row.pending = {"on": lp.on, "at": lp.at, "boundary_in": (float(lp.boundary) - ma) / sr,
							"cue": str(lp.cue.cue) if lp.has("cue") else "",
							"cue_in": (float(lp.cue.start) - ma) / sr if lp.has("cue") else 0.0}
				layers.append(row)
		return {
			"playing": true, "paused": paused, "theme": theme_name, "state": vi.state if vi != null else "",
			"current": cur, "target": d.target, "forced": d.forced, "bypass": d.bypass,
			"intensity": d.x, "intensity_target": d.x_target,
			"position": st, "pending": pend, "fall": fall, "min_bars_left": min_bars_left,
			"layers": layers, "seconds": ma / sr, "scenario": scenario.name if scenario != null else "",
			"tempo": {"bpm": 60.0 * sr / spb, "beats_per_bar": bpb, "phrase_bars": phrase_bars},
		}

	func _layer_range(layer: String) -> Array:
		for l in cur_visit.model.layers:
			if l.name == layer:
				return l.intensity
		return [0, 1]
