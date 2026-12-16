## Headless measurement harness: drives the Oubliette autoload exactly as a
## game would and captures the master bus.
##   godot --path godot res://tests/harness.tscn -- test=<name> pack=<dir> out=<prefix> [theme=..] [scenario=..]
## Writes <prefix>.f32 (interleaved stereo float32, the master bus from the
## moment the test starts) and <prefix>.json (events with capture positions).
extends Node

var args := {}
var cap: AudioEffectCapture
var chunks: Array[PackedVector2Array] = []
var captured := 0
var events := []
var exit_code := 0


func _ready() -> void:
	for a in OS.get_cmdline_user_args():
		var kv := a.split("=", true, 1)
		args[kv[0]] = kv[1] if kv.size() > 1 else ""
	cap = AudioEffectCapture.new()
	cap.buffer_length = 10.0
	AudioServer.add_bus_effect(0, cap, 0)
	AudioServer.set_bus_mute(0, not args.has("audible"))
	ev("info", {"driver": AudioServer.get_driver_name(), "mix_rate": AudioServer.get_mix_rate(),
		"latency": AudioServer.get_output_latency()})
	for sig in ["state_entered", "transition_scheduled", "transition_cancelled", "cue_played", "bar", "scenario_finished", "stopped"]:
		Oubliette.connect(sig, func(a = null, b = null, c = null, d = null): ev(sig, {"args": [a, b, c, d].filter(func(x): return x != null)}))
	if Oubliette.load_pack(args.get("pack", "")) != OK:
		push_error("cannot open pack: " + Oubliette.pack.error)
		get_tree().quit(2)
		return
	await wait(0.3)
	await call("t_" + args.get("test", "scenario"))
	await wait(0.3)
	finish()


func _process(_dt: float) -> void:
	pull()


func pull() -> void:
	var n := cap.get_frames_available()
	if n > 0:
		chunks.append(cap.get_buffer(n))
		captured += n


func ev(name: String, data := {}) -> void:
	var e := {"ev": name, "cap": captured + cap.get_frames_available(), "us": Time.get_ticks_usec()}
	e.merge(data)
	events.append(e)


func wait(sec: float) -> void:
	await get_tree().create_timer(sec, true, false, true).timeout


func finish() -> void:
	pull()
	ev("end", {"discarded": cap.get_discarded_frames(), "lock": Oubliette.get_lock_stats()})
	var all := PackedVector2Array()
	for c in chunks:
		all.append_array(c)
	var prefix: String = args.get("out", "user://capture")
	var f := FileAccess.open(prefix + ".f32", FileAccess.WRITE)
	f.store_buffer(all.to_byte_array())
	f.close()
	var j := FileAccess.open(prefix + ".json", FileAccess.WRITE)
	j.store_string(JSON.stringify(events, " "))
	j.close()
	get_tree().quit(exit_code)


## Plays a manifest scenario with several state changes (default "churn" on a
## pack from make_big_pack.mjs) and fails when the player held the audio lock
## longer than its budget at any point after the pack was preloaded.
func t_lock() -> void:
	var theme: String = args.get("theme", Oubliette.pack.theme_names()[0])
	var t0 := Time.get_ticks_msec()
	Oubliette.pack.preload_theme(theme)
	var preload_ms := Time.get_ticks_msec() - t0
	ev("preloaded", {"ms": preload_ms})
	Oubliette.reset_lock_stats()
	Oubliette.run_scenario(args.get("scenario", "churn"), theme)
	await Oubliette.scenario_finished
	var st := Oubliette.get_lock_stats()
	print("LOCK max %.2f ms (%s, span %d), %d of %d locked spans over %.1f ms (preload %d ms)" % [
		st.max_usec / 1000.0, st.max_where, st.max_at, st.over, st.count, Oubliette.LOCK_BUDGET_USEC / 1000.0, preload_ms])
	if st.over > 0:
		exit_code = 1


## Plays a manifest scenario through the addon until it finishes.
func t_scenario() -> void:
	var name: String = args.get("scenario", "flicker")
	ev("scenario_start")
	Oubliette.run_scenario(name, args.get("theme", ""))
	ev("scenario_started", {"base_out": Oubliette._session.base_out, "clock": Oubliette._clock_frames()})
	await Oubliette.scenario_finished


## Plays the click ruler's scenario, then pauses and resumes once.
func t_ruler() -> void:
	ev("scenario_start")
	Oubliette.run_scenario("ruler", "clicks", 0.0)
	await Oubliette.scenario_finished


## Plays theme "clicks", pauses for 1.5 s with a short fade, resumes.
func t_pause() -> void:
	Oubliette.play("clicks")
	await wait(5.0)
	Oubliette.pause(0.1)
	await wait(1.5)
	var s = Oubliette._session
	ev("paused", {"pause_out": s.pause_out, "paused": s.paused})
	AudioServer.lock()
	var before: float = s.base_out
	AudioServer.unlock()
	Oubliette.resume(0.1)
	ev("resumed", {"base_before": before, "base_after": s.base_out})
	await wait(1.0)
	# a start scheduled after the resume must land on the resumed grid
	Oubliette.request("b")
	await wait(6.0)
	Oubliette.stop(0.0)
