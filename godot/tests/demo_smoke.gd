## Drives the previewer with key presses and checks the addon followed.
##   godot --headless --path godot res://tests/demo_smoke.tscn -- --pack=<dir>
extends Node

var fails := 0


func _ready() -> void:
	var demo: Control = load("res://demo/main.tscn").instantiate()
	add_child(demo)
	await wait(0.5)
	check(Oubliette.is_playing(), "the pack plays on open")
	check(Oubliette.current_theme() != "", "a theme is selected")
	var t := Oubliette.pack.theme(Oubliette.current_theme())
	key(KEY_UP, true)
	await wait(0.1)
	check(is_equal_approx(Oubliette.intensity, 0.25), "Shift+Up raises intensity by 0.25 (%s)" % Oubliette.intensity)
	key(KEY_2)
	await wait(0.2)
	check(Oubliette.requested_state() == t.states[1].name, "2 requests the second state")
	key(KEY_Q)
	await wait(0.1)
	key(KEY_B)
	await wait(0.1)
	check(Oubliette.director_bypass, "B turns the bypass on")
	key(KEY_B)
	# change a director setting through the API the panel uses, then reset
	demo._set_value(demo._setting_widgets[1], 2.0)
	check(is_equal_approx(float(Oubliette.effective_theme().director.intensityRise), 2.0), "a setting changes the effective theme")
	key(KEY_R, false, true)
	await wait(0.1)
	check(float(Oubliette.effective_theme().director.intensityRise) == float(t.director.intensityRise), "Ctrl+R resets to the pack")
	key(KEY_SPACE)
	await wait(0.6)
	check(Oubliette.is_paused(), "Space pauses")
	key(KEY_SPACE)
	await wait(0.2)
	check(not Oubliette.is_paused(), "Space resumes")
	# the optional threat tracker drives the same API
	var threat := OublietteThreat.new()
	threat.events = {"spotted": 0.8}
	threat.levels = [{"above": 0.0, "state": t.states[0].name}, {"above": 0.5, "state": t.states[1].name, "low": 0.4, "high": 1.0}]
	threat.decay = 2.0
	threat.hold = 0.2
	add_child(threat)
	await wait(0.1)
	check(Oubliette.requested_state() == t.states[0].name, "threat 0 requests the first level")
	threat.notify("spotted")
	await wait(0.1)
	check(Oubliette.requested_state() == t.states[1].name and Oubliette.intensity > 0.4, "threat 0.8 requests the second level (%s, %.2f)" % [Oubliette.requested_state(), Oubliette.intensity])
	await wait(0.6)
	check(Oubliette.requested_state() == t.states[0].name, "threat decays back to the first level")
	threat.queue_free()
	key(KEY_F5)
	await wait(0.3)
	check(Oubliette.get_status().get("scenario", "") != "", "F5 runs a scenario")
	await wait(2.0)
	var st := Oubliette.get_status()
	print("status: ", JSON.stringify({"state": st.state, "target": st.target, "layers": st.layers.size(), "position": st.position}))
	key(KEY_ESCAPE)
	await wait(1.3)
	check(not Oubliette.is_playing(), "Esc stops")
	print("demo smoke: %s" % ("ok" if fails == 0 else "%d failed" % fails))
	get_tree().quit(1 if fails else 0)


func key(k: Key, shift := false, ctrl := false) -> void:
	var e := InputEventKey.new()
	e.keycode = k
	e.pressed = true
	e.shift_pressed = shift
	e.ctrl_pressed = ctrl
	Input.parse_input_event(e)
	var up := e.duplicate()
	up.pressed = false
	Input.parse_input_event(up)


func check(ok: bool, what: String) -> void:
	print(("ok   " if ok else "FAIL ") + what)
	if not ok:
		fails += 1


func wait(s: float) -> void:
	await get_tree().create_timer(s).timeout
