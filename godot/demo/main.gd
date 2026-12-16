## Oubliette pack previewer. Uses the addon exactly as a game would: the
## `Oubliette` autoload, its public API and its signals.
##
##   godot --path godot -- --pack=/path/to/exported/pack [--theme=name]
##
## Press F1 for the keyboard shortcuts.
extends Control

const CFG := "user://previewer.cfg"
const STATE_KEYS := "123456789"
const CUE_KEYS := "QWERTYUIOP"
const PALETTE := [Color("#5b8def"), Color("#e0a030"), Color("#d9534f"), Color("#8e6bd6"), Color("#3fb58a"),
	Color("#c96bb0"), Color("#8f9a3a"), Color("#4fb3c9"), Color("#b0794f")]
const C_DIM := Color(0.62, 0.64, 0.68)
const C_OK := Color("#3fb58a")
const C_WARN := Color("#e0a030")
const C_HOT := Color("#d9534f")

var mono: Font
var pack_label: Label
var theme_pick: OptionButton
var play_btn: Button
var pause_btn: Button
var bypass_box: CheckBox
var force_box: CheckBox
var volume: HSlider
var states_box: GridContainer
var cues_box: HFlowContainer
var layers_box: GridContainer
var intensity_slider: HSlider
var intensity_label: Label
var scen_list: ItemList
var scen_desc: Label
var now_label: RichTextLabel
var pos_label: RichTextLabel
var pass_bar: ProgressBar
var beat_dots: HBoxContainer
var pending_label: RichTextLabel
var rules_label: RichTextLabel
var fall_bar: ProgressBar
var minbars_bar: ProgressBar
var xs_bar: ProgressBar
var xt_bar: ProgressBar
var timeline: Timeline
var log_view: RichTextLabel
var settings_box: VBoxContainer
var help: PanelContainer
var empty_note: Label
var file_dialog: FileDialog

var state_buttons := {}
var layer_rows := {}
var theme_name := ""
var cfg := ConfigFile.new()
var _setting_widgets := []
var _flash := 0.0


func _ready() -> void:
	mono = SystemFont.new()
	mono.font_names = PackedStringArray(["Menlo", "Consolas", "DejaVu Sans Mono", "monospace"])
	var th := Theme.new()
	th.default_font_size = 13
	theme = th
	_build()
	cfg.load(CFG)
	_zoom = cfg.get_value("previewer", "zoom", 1.0)
	_open_window()
	Oubliette.director_action.connect(_on_action)
	Oubliette.beat.connect(func(_b, _br): _flash = 1.0)
	Oubliette.scenario_finished.connect(func(n): _log("[color=#8f9]scenario %s finished[/color]" % n))
	var path := ""
	var want_theme := ""
	for a in OS.get_cmdline_user_args() + OS.get_cmdline_args():
		var kv := a.trim_prefix("--").split("=", true, 1)
		if kv.size() == 2 and kv[0] == "pack":
			path = kv[1]
		elif kv.size() == 2 and kv[0] == "theme":
			want_theme = kv[1]
	if path == "":
		path = cfg.get_value("previewer", "pack", "")
		want_theme = cfg.get_value("previewer", "theme", "")
	if path != "":
		_open_pack(path, want_theme)
	else:
		_refresh_pack()


# ===================================================================== layout

func _build() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	var bg := ColorRect.new()
	bg.color = Color("#16181d")
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var root := VBoxContainer.new()
	root.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.add_theme_constant_override("separation", 6)
	var margin := MarginContainer.new()
	margin.set_anchors_preset(Control.PRESET_FULL_RECT)
	for side in ["left", "right", "top", "bottom"]:
		margin.add_theme_constant_override("margin_" + side, 8)
	add_child(margin)
	margin.add_child(root)

	# --- top bar
	var top := HBoxContainer.new()
	top.add_theme_constant_override("separation", 8)
	root.add_child(top)
	top.add_child(_button("Open pack… [Ctrl+O]", _ask_pack))
	pack_label = _label("", C_DIM)
	pack_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	pack_label.clip_text = true
	top.add_child(pack_label)
	top.add_child(_label("Theme [ / ]"))
	theme_pick = OptionButton.new()
	theme_pick.focus_mode = Control.FOCUS_NONE
	theme_pick.item_selected.connect(func(i): _select_theme(theme_pick.get_item_text(i)))
	top.add_child(theme_pick)
	play_btn = _button("Play [Enter]", func(): _play())
	top.add_child(play_btn)
	pause_btn = _button("Pause [Space]", _toggle_pause)
	top.add_child(pause_btn)
	top.add_child(_button("Stop [Esc]", func(): Oubliette.stop(1.0)))
	top.add_child(_label("Vol"))
	volume = HSlider.new()
	volume.min_value = -40
	volume.max_value = 6
	volume.step = 0.5
	volume.custom_minimum_size.x = 90
	volume.focus_mode = Control.FOCUS_NONE
	volume.value_changed.connect(func(v): Oubliette.volume_db = v)
	top.add_child(volume)
	force_box = _check("Force [hold Shift]", func(_on): pass)
	top.add_child(force_box)
	bypass_box = _check("Bypass director [B]", func(on): Oubliette.director_bypass = on; _log("director bypass %s" % ("on" if on else "off")))
	top.add_child(bypass_box)
	rec_button = _button("Record [F9]", _toggle_record)
	top.add_child(rec_button)
	top.add_child(_button("Keys [F1]", func(): help.visible = not help.visible))

	empty_note = _label("Open an exported pack folder (the one with manifest.json): Ctrl+O, or launch with  -- --pack=/path/to/pack", C_WARN)
	root.add_child(empty_note)

	# --- three columns
	var cols := HBoxContainer.new()
	cols.size_flags_vertical = Control.SIZE_EXPAND_FILL
	cols.add_theme_constant_override("separation", 8)
	root.add_child(cols)
	var left := _column(cols, 330)
	var mid := _column(cols, 0)
	var right := _column(cols, 380)

	# left: controls
	left.add_child(_heading("States  (1–9 request, Shift+n force)"))
	states_box = GridContainer.new()
	states_box.columns = 2
	left.add_child(states_box)
	left.add_child(_heading("Intensity  (↑ ↓ ±0.05, Shift ±0.25)"))
	var irow := HBoxContainer.new()
	intensity_slider = HSlider.new()
	intensity_slider.max_value = 1.0
	intensity_slider.step = 0.01
	intensity_slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	intensity_slider.focus_mode = Control.FOCUS_NONE
	intensity_slider.value_changed.connect(func(v): Oubliette.intensity = v)
	irow.add_child(intensity_slider)
	intensity_label = _label("0.00")
	intensity_label.add_theme_font_override("font", mono)
	irow.add_child(intensity_label)
	left.add_child(irow)
	left.add_child(_heading("Stingers  (Q W E R …)"))
	cues_box = HFlowContainer.new()
	left.add_child(cues_box)
	left.add_child(_heading("Layers  (level, on/off, Mute, Solo)"))
	layers_box = GridContainer.new()
	layers_box.columns = 6
	layers_box.add_theme_constant_override("h_separation", 6)
	left.add_child(layers_box)
	left.add_child(_heading("Scenarios  (F5 run the selected one)"))
	scen_list = ItemList.new()
	scen_list.custom_minimum_size.y = 110
	scen_list.focus_mode = Control.FOCUS_NONE
	scen_list.item_selected.connect(func(i): scen_desc.text = str(scen_list.get_item_metadata(i).get("description", "")))
	scen_list.item_activated.connect(func(_i): _run_scenario())
	left.add_child(scen_list)
	scen_desc = _label("", C_DIM)
	scen_desc.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	left.add_child(scen_desc)
	left.add_child(_button("Run scenario [F5]", _run_scenario))

	# middle: what the director is doing
	now_label = _rich(46)
	mid.add_child(now_label)
	pos_label = _rich(22)
	mid.add_child(pos_label)
	var prow := HBoxContainer.new()
	pass_bar = _bar(Color("#5b8def"))
	pass_bar.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	prow.add_child(pass_bar)
	beat_dots = HBoxContainer.new()
	prow.add_child(beat_dots)
	mid.add_child(prow)
	mid.add_child(_heading("Pending transition"))
	pending_label = _rich(40)
	mid.add_child(pending_label)
	mid.add_child(_heading("Waiting rules"))
	rules_label = _rich(40)
	mid.add_child(rules_label)
	var grid := GridContainer.new()
	grid.columns = 2
	grid.add_child(_label("fall clock (linger)", C_DIM))
	fall_bar = _bar(C_WARN)
	grid.add_child(fall_bar)
	grid.add_child(_label("minBars left", C_DIM))
	minbars_bar = _bar(C_HOT)
	grid.add_child(minbars_bar)
	grid.add_child(_label("intensity, smoothed", C_DIM))
	xs_bar = _bar(C_OK)
	grid.add_child(xs_bar)
	grid.add_child(_label("intensity, asked", C_DIM))
	xt_bar = _bar(Color("#8e6bd6"))
	grid.add_child(xt_bar)
	for c in grid.get_children():
		if c is ProgressBar:
			c.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	mid.add_child(grid)
	mid.add_child(_heading("Timeline  (last 40 s: state, smoothed intensity, decisions)"))
	timeline = Timeline.new()
	timeline.custom_minimum_size.y = 150
	timeline.font = mono
	mid.add_child(timeline)
	var lh := HBoxContainer.new()
	lh.add_child(_heading("Director log"))
	var sp := Control.new()
	sp.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	lh.add_child(sp)
	lh.add_child(_button("Clear [L]", func(): log_view.clear()))
	mid.add_child(lh)
	log_view = RichTextLabel.new()
	log_view.bbcode_enabled = true
	log_view.scroll_following = true
	log_view.size_flags_vertical = Control.SIZE_EXPAND_FILL
	log_view.add_theme_font_override("normal_font", mono)
	log_view.add_theme_font_size_override("normal_font_size", 12)
	mid.add_child(log_view)

	# right: director settings
	var rh := HBoxContainer.new()
	rh.add_child(_heading("Director settings"))
	var sp2 := Control.new()
	sp2.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	rh.add_child(sp2)
	rh.add_child(_button("Reset to pack [Ctrl+R]", _reset_settings))
	right.add_child(rh)
	right.add_child(_label("Changed values are highlighted. Changes apply at once.", C_DIM))
	var scroll := ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	right.add_child(scroll)
	settings_box = VBoxContainer.new()
	settings_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(settings_box)

	# help overlay
	help = PanelContainer.new()
	help.visible = false
	help.set_anchors_preset(Control.PRESET_CENTER)
	var hl := RichTextLabel.new()
	hl.bbcode_enabled = true
	hl.fit_content = true
	hl.custom_minimum_size = Vector2(520, 0)
	hl.add_theme_font_override("normal_font", mono)
	hl.text = "[b]Keys[/b]\n" + \
		"1–9        request state n        Shift+1–9  force state n\n" + \
		"↑ / ↓      intensity ±0.05         Shift      ±0.25;  0 = zero\n" + \
		"Q W E …    fire stinger n\n" + \
		"Enter      play the theme from its start\n" + \
		"Space      pause / resume          Esc        stop (1 s fade)\n" + \
		"[ / ]      previous / next theme   B          bypass the director\n" + \
		"F5         run selected scenario   L          clear the log\n" + \
		"Ctrl+O     open a pack             Ctrl+R     reset director settings\n" + \
		"Ctrl + / −  zoom the interface     Ctrl+0     zoom back to fit\n" + \
		"F9         record what you hear to a WAV (press again to save)\n" + \
		"F1         this help"
	help.add_child(hl)
	add_child(help)

	file_dialog = FileDialog.new()
	file_dialog.file_mode = FileDialog.FILE_MODE_OPEN_DIR
	file_dialog.access = FileDialog.ACCESS_FILESYSTEM
	file_dialog.title = "Open an exported pack folder"
	file_dialog.size = Vector2i(800, 520)
	file_dialog.dir_selected.connect(func(d): _open_pack(d, ""))
	add_child(file_dialog)


func _column(parent: Control, width: int) -> VBoxContainer:
	var panel := PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color("#1d2027")
	sb.set_corner_radius_all(4)
	sb.content_margin_left = 8
	sb.content_margin_right = 8
	sb.content_margin_top = 6
	sb.content_margin_bottom = 6
	panel.add_theme_stylebox_override("panel", sb)
	if width > 0:
		panel.custom_minimum_size.x = width
	else:
		panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	parent.add_child(panel)
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 4)
	panel.add_child(v)
	return v


func _label(text: String, color := Color.WHITE) -> Label:
	var l := Label.new()
	l.text = text
	if color != Color.WHITE:
		l.add_theme_color_override("font_color", color)
	return l


func _heading(text: String) -> Label:
	var l := _label(text, Color("#9fb3d9"))
	l.add_theme_font_size_override("font_size", 12)
	return l


func _rich(min_h: int) -> RichTextLabel:
	var r := RichTextLabel.new()
	r.bbcode_enabled = true
	r.fit_content = true
	r.scroll_active = false
	r.custom_minimum_size.y = min_h
	r.add_theme_font_override("mono_font", mono)
	return r


func _button(text: String, cb: Callable) -> Button:
	var b := Button.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE
	b.pressed.connect(cb)
	return b


func _check(text: String, cb: Callable) -> CheckBox:
	var b := CheckBox.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE
	b.toggled.connect(cb)
	return b


func _bar(color: Color) -> ProgressBar:
	var p := ProgressBar.new()
	p.max_value = 1.0
	p.step = 0.0
	p.show_percentage = false
	p.custom_minimum_size = Vector2(120, 12)
	var fill := StyleBoxFlat.new()
	fill.bg_color = color
	p.add_theme_stylebox_override("fill", fill)
	var bgs := StyleBoxFlat.new()
	bgs.bg_color = Color("#2a2e37")
	p.add_theme_stylebox_override("background", bgs)
	return p


# ======================================================================= pack

func _ask_pack() -> void:
	var last: String = cfg.get_value("previewer", "pack", "")
	if last != "":
		file_dialog.current_dir = last.get_base_dir()
	file_dialog.popup_centered()


func _open_pack(path: String, want_theme: String) -> void:
	if Oubliette.load_pack(path) != OK:
		_log("[color=#f77]cannot open %s: %s[/color]" % [path, Oubliette.pack.error])
		_refresh_pack()
		return
	cfg.set_value("previewer", "pack", path)
	cfg.save(CFG)
	_log("opened %s" % path)
	_refresh_pack()
	var names := Oubliette.pack.theme_names()
	_select_theme(want_theme if want_theme in names else names[0])
	_play()


func _refresh_pack() -> void:
	var ok := Oubliette.pack != null and Oubliette.pack.is_valid()
	empty_note.visible = not ok
	theme_pick.clear()
	if not ok:
		pack_label.text = "no pack"
		return
	var m: Dictionary = Oubliette.pack.manifest
	pack_label.text = "%s  —  %s   (%s, %d Hz)" % [m.pack.get("title", m.pack.get("name", "")), Oubliette.pack.path,
		m.get("generator", ""), int(m.sampleRate)]
	for n in Oubliette.pack.theme_names():
		theme_pick.add_item(n)


func _select_theme(name: String) -> void:
	theme_name = name
	for i in theme_pick.item_count:
		if theme_pick.get_item_text(i) == name:
			theme_pick.select(i)
	cfg.set_value("previewer", "theme", name)
	cfg.save(CFG)
	_build_theme_controls()
	if Oubliette.is_playing():
		_play()


func _play() -> void:
	if theme_name == "":
		return
	timeline.reset()
	Oubliette.play(theme_name, 0.5 if Oubliette.is_playing() else 0.0)
	_log("[b]play %s[/b]" % theme_name)


func _toggle_pause() -> void:
	if Oubliette.is_paused():
		Oubliette.resume(0.3)
	elif Oubliette.is_playing():
		Oubliette.pause(0.3)
	elif theme_name != "":
		_play()


func _run_scenario() -> void:
	var sel := scen_list.get_selected_items()
	if sel.is_empty():
		return
	var sc: Dictionary = scen_list.get_item_metadata(sel[0])
	timeline.reset()
	Oubliette.run_scenario(sc.name, theme_name)
	_log("[b]scenario %s[/b] (%s s): %s" % [sc.name, sc.duration, sc.get("description", "")])


func _request(state: String) -> void:
	if Oubliette.get_status().get("scenario", "") != "":
		_log("[color=#e0a030]a scenario is playing; requests are ignored until it ends (Enter plays the theme)[/color]")
		return
	var force := force_box.button_pressed or Input.is_key_pressed(KEY_SHIFT)
	if force:
		Oubliette.force(state)
	else:
		Oubliette.request(state)
	_log("game: %s %s" % ["force" if force else "request", state])


func _fire(cue: String) -> void:
	Oubliette.fire(cue)
	_log("game: fire %s" % cue)


func _build_theme_controls() -> void:
	for box in [states_box, cues_box, layers_box]:
		for c in box.get_children():
			c.queue_free()
	state_buttons.clear()
	layer_rows.clear()
	scen_list.clear()
	scen_desc.text = ""
	var t := Oubliette.pack.theme(theme_name)
	if t.is_empty():
		return
	var i := 0
	for s in t.states:
		var key := STATE_KEYS[i] if i < STATE_KEYS.length() else ""
		var b := _button("[%s] %s%s" % [key, s.name, "" if s.loop else " (one-shot)"], _request.bind(s.name))
		b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		b.add_theme_color_override("font_color", PALETTE[i % PALETTE.size()].lightened(0.3))
		states_box.add_child(b)
		state_buttons[s.name] = b
		i += 1
	i = 0
	for c in t.get("cues", []):
		if c.kind != "stinger":
			continue
		var key := CUE_KEYS[i] if i < CUE_KEYS.length() else ""
		cues_box.add_child(_button("[%s] %s" % [key, c.name], _fire.bind(c.name)))
		i += 1
	var layer_names: Array = t.get("layers", [])
	for ln in layer_names + ["cues"]:
		var name_l := _label(ln)
		name_l.custom_minimum_size.x = 70
		var on_l := _label("·")
		on_l.add_theme_font_override("font", mono)
		var lvl := _bar(C_OK)
		lvl.custom_minimum_size.x = 110
		var mute := _check("M", func(on): Oubliette.set_layer_mute(ln, on))
		var solo := _check("S", func(on): Oubliette.set_layer_solo(ln, on))
		# a planned switch waiting for its boundary: "→ on  bar 1.25 s  lift 0.62 s"
		var next_l := _label("", C_WARN)
		next_l.custom_minimum_size.x = 190
		next_l.add_theme_font_override("font", mono)
		for w in [name_l, on_l, lvl, mute, solo, next_l]:
			layers_box.add_child(w)
		layer_rows[ln] = {"on": on_l, "level": lvl, "next": next_l}
	for sc in t.get("scenarios", []):
		var idx := scen_list.add_item("%s%s  (%ss)" % [sc.name, "" if sc.get("builtIn", false) else "  [theme]", sc.duration])
		scen_list.set_item_metadata(idx, sc)
	if scen_list.item_count > 0:
		scen_list.select(0)
		scen_desc.text = str(scen_list.get_item_metadata(0).get("description", ""))
	_build_settings()


# =================================================================== settings

func _build_settings() -> void:
	for c in settings_box.get_children():
		c.queue_free()
	_setting_widgets.clear()
	var pack_t := Oubliette.pack.theme(theme_name)
	if pack_t.is_empty():
		return
	settings_box.add_child(_heading("Theme"))
	var g := GridContainer.new()
	g.columns = 2
	settings_box.add_child(g)
	var states: Array = []
	for s in pack_t.states:
		states.append(s.name)
	_setting(g, "start", "director", "", "start", states, false)
	_setting(g, "intensityRise /s", "director", "", "intensityRise", [0.0, 10.0, 0.01])
	_setting(g, "intensityFall /s", "director", "", "intensityFall", [0.0, 10.0, 0.01])
	_setting(g, "hysteresis", "director", "", "hysteresis", [0.0, 0.5, 0.005])
	_setting(g, "stingerCooldown s", "director", "", "stingerCooldown", [0.0, 300.0, 0.5])
	for s in pack_t.states:
		settings_box.add_child(_heading("State  %s%s" % [s.name, "" if s.loop else "  (one-shot)"]))
		var sg := GridContainer.new()
		sg.columns = 2
		settings_box.add_child(sg)
		_setting(sg, "priority", "state", s.name, "priority", [-10.0, 100.0, 1.0])
		_setting(sg, "minBars", "state", s.name, "minBars", [0.0, 256.0, 1.0])
		_setting(sg, "linger s", "state", s.name, "linger", [0.0, 300.0, 0.1])
		_setting(sg, "fallTo", "state", s.name, "fallTo", ["—"] + states.filter(func(n): return n != s.name), true)
		_setting(sg, "enterDelay s", "state", s.name, "enterDelay", [0.0, 60.0, 0.05])
	if not pack_t.get("cues", []).is_empty():
		settings_box.add_child(_heading("Cue cooldowns (s)"))
		var cg := GridContainer.new()
		cg.columns = 2
		settings_box.add_child(cg)
		for c in pack_t.cues:
			_setting(cg, "%s (%s)" % [c.name, c.kind], "cue", c.name, "cooldown", [0.0, 300.0, 0.5])
	_refresh_settings()


## One editable value. `spec` is [min, max, step] for numbers or a list of choices.
func _setting(grid: GridContainer, label: String, scope: String, owner: String, field: String, spec: Array, optional := false) -> void:
	var l := _label(label, C_DIM)
	l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	grid.add_child(l)
	var w: Control
	var entry := {"scope": scope, "owner": owner, "field": field, "label": l}
	if typeof(spec[0]) == TYPE_STRING:
		var o := OptionButton.new()
		o.focus_mode = Control.FOCUS_NONE
		for c in spec:
			o.add_item(c)
		o.item_selected.connect(func(i): _set_value(entry, null if optional and i == 0 else o.get_item_text(i)))
		w = o
	else:
		var sb := SpinBox.new()
		sb.min_value = spec[0]
		sb.max_value = spec[1]
		sb.step = spec[2]
		sb.allow_greater = true
		sb.custom_minimum_size.x = 110
		sb.get_line_edit().add_theme_font_override("font", mono)
		sb.value_changed.connect(func(v): _set_value(entry, v))
		w = sb
	entry.widget = w
	entry.optional = optional
	grid.add_child(w)
	_setting_widgets.append(entry)


func _pack_value(e: Dictionary):
	var t := Oubliette.pack.theme(theme_name)
	match e.scope:
		"director":
			return t.director.get(e.field)
		"state":
			for s in t.states:
				if s.name == e.owner:
					return s.director.get(e.field)
		"cue":
			for c in t.cues:
				if c.name == e.owner:
					return c.get("cooldown", 0.0)
	return null


func _effective_value(e: Dictionary):
	var t := Oubliette.effective_theme(theme_name)
	match e.scope:
		"director":
			return t.director.get(e.field)
		"state":
			for s in t.states:
				if s.name == e.owner:
					return s.director.get(e.field)
		"cue":
			for c in t.cues:
				if c.name == e.owner:
					return c.get("cooldown", 0.0)
	return null


func _set_value(e: Dictionary, v) -> void:
	if e.get("updating", false):
		return
	var pv = _pack_value(e)
	var same: bool = (v == null and pv == null) or (v != null and pv != null and str(v) == str(pv)) \
		or (typeof(v) == TYPE_FLOAT and pv != null and typeof(pv) in [TYPE_FLOAT, TYPE_INT] and is_equal_approx(v, float(pv)))
	var value = null if same else v
	if e.scope == "state" and e.field == "fallTo" and v == null and pv != null:
		value = null  # cannot express "remove fallTo" through the API's null; keep the pack's
	match e.scope:
		"director":
			Oubliette.set_director_value(e.field, value, theme_name)
		"state":
			Oubliette.set_state_value(e.owner, e.field, int(value) if e.field in ["priority"] and value != null else value, theme_name)
		"cue":
			Oubliette.set_cue_cooldown(e.owner, value, theme_name)
	_log("setting %s%s = %s%s" % ["" if e.owner == "" else e.owner + ".", e.field, v, "  (pack value)" if same else ""])
	_refresh_settings()


func _refresh_settings() -> void:
	for e in _setting_widgets:
		var ev = _effective_value(e)
		var pv = _pack_value(e)
		e.updating = true
		if e.widget is SpinBox:
			e.widget.value = float(ev) if ev != null else 0.0
		else:
			var o: OptionButton = e.widget
			o.select(0)
			for i in o.item_count:
				if ev != null and o.get_item_text(i) == str(ev):
					o.select(i)
		e.updating = false
		var changed := str(ev) != str(pv) and not (ev != null and pv != null and typeof(ev) in [TYPE_FLOAT, TYPE_INT] and is_equal_approx(float(ev), float(pv)))
		e.label.add_theme_color_override("font_color", C_WARN if changed else C_DIM)


func _reset_settings() -> void:
	Oubliette.clear_overrides(theme_name)
	_refresh_settings()
	_log("director settings reset to the pack's values")


# ====================================================================== input

## The UI is laid out for a 1440 x 900 window at 13 px. On a larger window or
## a high-density screen it is scaled up to match, in quarter steps, and the
## user's zoom (Ctrl + and Ctrl -) multiplies that.
const DESIGN := Vector2(1440, 900)
var _zoom := 1.0


func _open_window() -> void:
	var w := get_window()
	if DisplayServer.get_name() == "headless":
		return
	w.min_size = Vector2i(960, 600)
	# a high-density screen reports pixels: open at the designed size in points
	var dpi := DisplayServer.screen_get_scale(w.current_screen)
	if dpi > 1.0 and w.mode == Window.MODE_WINDOWED:
		var area := DisplayServer.screen_get_usable_rect(w.current_screen)
		var want := Vector2i(DESIGN * dpi)
		want = Vector2i(mini(want.x, int(area.size.x * 0.92)), mini(want.y, int(area.size.y * 0.9)))
		w.size = want
		w.position = area.position + (area.size - want) / 2
	w.size_changed.connect(_fit_scale)
	_fit_scale()


func _fit_scale() -> void:
	var w := get_window()
	var fit: float = minf(w.size.x / DESIGN.x, w.size.y / DESIGN.y)
	var dpi := DisplayServer.screen_get_scale(w.current_screen)
	# never below the screen's own density, however small the window gets
	var f := snappedf(maxf(fit, minf(dpi, fit * 1.5)), 0.25)
	w.content_scale_factor = clampf(maxf(f, 1.0) * _zoom, 0.75, 6.0)


func _set_zoom(z: float) -> void:
	_zoom = clampf(snappedf(z, 0.1), 0.6, 2.5)
	cfg.set_value("previewer", "zoom", _zoom)
	cfg.save(CFG)
	_fit_scale()
	_log("[color=#89a]zoom %d%%[/color]" % roundi(_zoom * 100))


func _input(event: InputEvent) -> void:
	if not (event is InputEventKey and event.pressed and not event.echo):
		if event is InputEventKey and event.pressed and event.echo and event.keycode in [KEY_UP, KEY_DOWN]:
			pass
		else:
			return
	if get_viewport().gui_get_focus_owner() is LineEdit:
		if event.keycode in [KEY_ESCAPE, KEY_ENTER, KEY_KP_ENTER]:
			get_viewport().gui_get_focus_owner().release_focus()
		return
	var k: Key = event.keycode
	var shift: bool = event.shift_pressed
	var ctrl: bool = event.ctrl_pressed or event.meta_pressed
	var handled := true
	var t := Oubliette.pack.theme(theme_name) if Oubliette.pack != null and Oubliette.pack.is_valid() else {}
	if ctrl and k == KEY_O:
		_ask_pack()
	elif ctrl and k == KEY_R:
		_reset_settings()
	elif ctrl and k in [KEY_EQUAL, KEY_PLUS, KEY_KP_ADD]:
		_set_zoom(_zoom + 0.1)
	elif ctrl and k in [KEY_MINUS, KEY_KP_SUBTRACT]:
		_set_zoom(_zoom - 0.1)
	elif ctrl and k == KEY_0:
		_set_zoom(1.0)
	elif k >= KEY_1 and k <= KEY_9 and not t.is_empty():
		var i := int(k - KEY_1)
		if i < t.states.size():
			_request(t.states[i].name)
	elif k == KEY_0:
		intensity_slider.value = 0.0
	elif k == KEY_UP or k == KEY_DOWN:
		intensity_slider.value += (0.25 if shift else 0.05) * (1 if k == KEY_UP else -1)
	elif CUE_KEYS.find(OS.get_keycode_string(k)) >= 0 and OS.get_keycode_string(k).length() == 1 and not t.is_empty():
		var stingers: Array = t.get("cues", []).filter(func(c): return c.kind == "stinger")
		var i := CUE_KEYS.find(OS.get_keycode_string(k))
		if i < stingers.size():
			_fire(stingers[i].name)
	elif k == KEY_SPACE:
		_toggle_pause()
	elif k == KEY_ENTER or k == KEY_KP_ENTER:
		_play()
	elif k == KEY_ESCAPE:
		if help.visible:
			help.visible = false
		else:
			Oubliette.stop(1.0)
	elif k == KEY_B:
		bypass_box.button_pressed = not bypass_box.button_pressed
	elif k == KEY_F5:
		_run_scenario()
	elif k == KEY_F9:
		_toggle_record()
	elif k == KEY_L:
		log_view.clear()
	elif k == KEY_F1:
		help.visible = not help.visible
	elif k == KEY_BRACKETLEFT or k == KEY_BRACKETRIGHT:
		var n := theme_pick.item_count
		if n > 0:
			var i := (theme_pick.selected + (1 if k == KEY_BRACKETRIGHT else -1) + n) % n
			_select_theme(theme_pick.get_item_text(i))
	else:
		handled = false
	if handled:
		get_viewport().set_input_as_handled()


# ===================================================================== status

func _process(delta: float) -> void:
	_flash = maxf(0.0, _flash - delta * 4.0)
	var st := Oubliette.get_status()
	intensity_label.text = "%.2f" % Oubliette.intensity
	if not is_equal_approx(intensity_slider.value, Oubliette.intensity):
		intensity_slider.set_value_no_signal(Oubliette.intensity)
	pause_btn.text = "Resume [Space]" if st.get("paused", false) else "Pause [Space]"
	if not st.get("playing", false):
		now_label.text = "[color=#999]stopped[/color]"
		pos_label.text = ""
		pending_label.text = ""
		rules_label.text = ""
		for b in state_buttons.values():
			b.modulate = Color.WHITE
		return
	var tempo: Dictionary = st.tempo
	var cur: String = st.current
	var tgt: String = st.target
	var col := _state_color(st.state)
	now_label.text = "[font_size=24][color=#%s]%s[/color][/font_size]   %s   %s%s%s" % [col.to_html(false), st.state,
		"→ wants [b]%s[/b]" % tgt if tgt != st.state else "[color=#888]holding[/color]",
		"  [color=#e0a030]FORCED[/color]" if st.forced else "",
		"  [color=#d9534f]BYPASS[/color]" if st.bypass else "",
		"  [color=#8f9]scenario %s[/color]" % st.scenario if st.scenario != "" else ""]
	var p: Dictionary = st.position
	if not p.is_empty():
		pos_label.text = "[code]bar %d/%d  beat %d/%d  phrase bar %d/%d  pass %d  in state %.1f s   %.0f bpm   t=%.2f s[/code]" % [
			p.bar + 1, p.bars, p.beat + 1, tempo.beats_per_bar, p.phrase_bar + 1, tempo.phrase_bars, p.pass + 1, p.since,
			tempo.bpm, st.seconds]
		pass_bar.value = p.pass_progress
		_beats(int(tempo.beats_per_bar), int(p.beat))
	var pd = st.pending
	if pd == null:
		pending_label.text = "[color=#888]none[/color]"
	else:
		pending_label.text = "[code]%s → %s  (%s)  leave %s  boundary in %.2f s  arrive in %.2f s%s%s  %s[/code]" % [
			pd.from, pd.to, pd.why, pd.leave, maxf(0.0, pd.boundary_in), maxf(0.0, pd.dest_in),
			"  bridge " + pd.bridge if pd.bridge != "" else "", "  stinger " + pd.stinger if pd.stinger != "" else "",
			"[color=#e0a030]COMMITTED[/color]" if pd.committed else "[color=#8cf]cancellable[/color]"]
	var fall: Dictionary = st.fall
	var lines := []
	if fall.is_empty():
		fall_bar.value = 0.0
		lines.append("fall clock: idle (the game does not want anything lower)")
	else:
		var lg := float(fall.linger)
		fall_bar.value = 1.0 if lg <= 0.0 else clampf(fall.wanting_lower_for / lg, 0.0, 1.0)
		lines.append("fall clock: wanting lower for %.1f s of linger %.1f s" % [fall.wanting_lower_for, lg])
	var mb := float(st.min_bars_left)
	var cdir: Dictionary = Oubliette.get_director().state_model(cur).get("director", {})
	var mbt := float(cdir.get("minBars", 0))
	minbars_bar.value = 0.0 if mbt <= 0.0 else clampf(mb / mbt, 0.0, 1.0)
	lines.append("minBars: %.1f of %d bars still to play before a fall may leave" % [mb, int(mbt)] if mb > 0 else "minBars: satisfied")
	rules_label.text = "[code]" + "\n".join(lines) + "[/code]"
	xs_bar.value = st.intensity
	xt_bar.value = st.intensity_target
	for n in state_buttons:
		var b: Button = state_buttons[n]
		b.modulate = Color(1.4, 1.4, 1.4) if n == st.state else (Color(1.15, 1.05, 0.7) if n == tgt else Color(0.8, 0.8, 0.8))
	var lit := {}
	for l in st.layers:
		lit[l.name] = l
	for ln in layer_rows:
		var row: Dictionary = layer_rows[ln]
		row.next.text = ""
		if lit.has(ln):
			row.on.text = "ON " if lit[ln].on else "off"
			row.on.add_theme_color_override("font_color", C_OK if lit[ln].on else C_DIM)
			row.level.value = lit[ln].level
			var lpd = lit[ln].get("pending")
			if lpd != null:
				row.next.text = "→ %s  %s %.2f s%s" % ["on " if lpd.on else "off", lpd.at, maxf(0.0, lpd.boundary_in),
					"  %s %.2f s" % [lpd.cue, lpd.cue_in] if lpd.cue != "" and lpd.cue_in > 0.0 else ("  %s ▶" % lpd.cue if lpd.cue != "" else "")]
		elif ln != "cues":
			row.on.text = " — "
			row.level.value = 0.0
	timeline.push(st.seconds, st.state, _state_color(st.state), st.intensity, st.intensity_target)


func _beats(n: int, b: int) -> void:
	while beat_dots.get_child_count() < n:
		var d := ColorRect.new()
		d.custom_minimum_size = Vector2(14, 14)
		beat_dots.add_child(d)
	for i in beat_dots.get_child_count():
		var d: ColorRect = beat_dots.get_child(i)
		d.visible = i < n
		d.color = Color("#5b8def").lerp(Color.WHITE, _flash) if i == b else Color("#2a2e37")


func _state_color(name: String) -> Color:
	var t := Oubliette.pack.theme(theme_name) if Oubliette.pack != null else {}
	var i := 0
	for s in t.get("states", []):
		if s.name == name:
			return PALETTE[i % PALETTE.size()]
		i += 1
	return C_DIM


func _on_action(a: Dictionary) -> void:
	var t := "[color=#888]%7.2f[/color] " % a.time
	var line := ""
	match a.type:
		"enter":
			line = "[color=#%s]enter %s[/color]  layers %s%s" % [_state_color(a.state).to_html(false), a.state, ", ".join(a.layers),
				"  offset %d" % a.offset if int(a.offset) != 0 else ""]
		"schedule":
			var p: Dictionary = a.plan
			line = "[color=#8cf]schedule #%d %s → %s (%s)[/color]  leave %s at %.2f s, arrive %.2f s%s%s" % [a.id, a.from, a.to, a.why,
				p.leave, p.boundary / 48000.0 if false else float(p.boundary) / float(Oubliette.pack.sample_rate()),
				float(p.destStart) / float(Oubliette.pack.sample_rate()),
				"  bridge " + p.bridge.cue if p.has("bridge") else "", "  stinger " + p.stinger.cue if p.has("stinger") else ""]
			for s in a.skipped:
				line += "  [color=#e0a030](%s skipped: %s)[/color]" % [s.cue, s.reason]
		"cancel":
			line = "[color=#f77]cancel #%d %s → %s[/color]  %s" % [a.id, a.from, a.to, a.reason]
		"commit":
			line = "[color=#e0a030]commit #%d %s → %s[/color]" % [a.id, a.from, a.to]
		"cue":
			line = "cue %s (%s, %s)" % [a.cue, a.kind, a.via]
		"skip":
			line = "[color=#e0a030]skip %s: %s (%s)[/color]" % [a.cue, a.reason, a.via]
		"layer":
			line = "[color=#999]layer %s.%s %s[/color]%s" % [a.state, a.layer, "on" if a.on else "off", "  (switch #%d)" % a.id if a.has("id") else ""]
		"layer-plan":
			var sr := float(Oubliette.pack.sample_rate())
			line = "[color=#c9a0ff]plan switch #%d %s.%s %s[/color]  at %s %.2f s%s" % [a.id, a.state, a.layer, "on" if a.on else "off",
				a.at, float(a.boundary) / sr, "  with %s from %.2f s" % [a.cue.cue, float(a.cue.start) / sr] if a.has("cue") else ""]
			for s in a.skipped:
				line += "  [color=#e0a030](%s skipped: %s)[/color]" % [s.cue, s.reason]
		"layer-cancel":
			line = "[color=#f77]drop switch #%d %s.%s %s[/color]  %s" % [a.id, a.state, a.layer, "on" if a.on else "off", a.reason]
	_rec_note(line)
	log_view.append_text(t + line + "\n")
	timeline.mark(float(a.time), a.type)


# ================================================================== recording
## F9 records the master bus, exactly what goes to the speakers, so a glitch
## heard here can be sent to someone else as a file. The log lines written
## while recording are saved next to it, with their times in the recording.
var rec_button: Button
var _rec: AudioEffectRecord
var _rec_started := 0
var _rec_log := PackedStringArray()


func _toggle_record() -> void:
	if _rec == null:
		_rec = AudioEffectRecord.new()
		_rec.format = AudioStreamWAV.FORMAT_16_BITS
		AudioServer.add_bus_effect(0, _rec)
		_rec.set_recording_active(true)
		_rec_started = Time.get_ticks_msec()
		_rec_log.clear()
		rec_button.text = "● Stop recording [F9]"
		_log("[color=#f66]recording…[/color] press F9 again to save")
		return
	_rec.set_recording_active(false)
	var wav := _rec.get_recording()
	for i in AudioServer.get_bus_effect_count(0):
		if AudioServer.get_bus_effect(0, i) == _rec:
			AudioServer.remove_bus_effect(0, i)
			break
	_rec = null
	rec_button.text = "Record [F9]"
	var dir := ProjectSettings.globalize_path("res://").path_join("../out/recordings").simplify_path()
	if DirAccess.make_dir_recursive_absolute(dir) != OK:
		dir = ProjectSettings.globalize_path("user://recordings")
		DirAccess.make_dir_recursive_absolute(dir)
	var base := dir.path_join("rec-" + Time.get_datetime_string_from_system().replace(":", "").replace("T", "-"))
	if wav == null or wav.save_to_wav(base + ".wav") != OK:
		_log("[color=#f66]could not save the recording[/color]")
		return
	var f := FileAccess.open(base + ".txt", FileAccess.WRITE)
	if f != null:
		f.store_string("pack %s\nmix rate %d  driver %s  output latency %.1f ms\n\n" % [Oubliette.pack.path if Oubliette.pack != null else "", AudioServer.get_mix_rate(), AudioServer.get_driver_name(), AudioServer.get_output_latency() * 1000.0] + "\n".join(_rec_log) + "\n")
	_log("[color=#8f9]saved[/color] " + base + ".wav")


func _log(text: String) -> void:
	_rec_note(text)
	log_view.append_text("[color=#666]   ----[/color] " + text + "\n")


func _rec_note(text: String) -> void:
	if _rec != null:
		var plain := RegEx.create_from_string("\\[[^\\]]*\\]").sub(text, "", true)
		_rec_log.append("%8.2f  %s" % [(Time.get_ticks_msec() - _rec_started) / 1000.0, plain])


# =================================================================== timeline

## The last 40 seconds: the audible state as a band, smoothed (line) and asked
## (dots) intensity, and the director's decisions as ticks.
class Timeline:
	extends Control

	const SPAN := 40.0
	var font: Font
	var samples: Array = []
	var marks: Array = []

	func reset() -> void:
		samples.clear()
		marks.clear()
		queue_redraw()

	func push(t: float, state: String, color: Color, x: float, xt: float) -> void:
		if not samples.is_empty() and t < samples[-1][0] - 0.5:
			samples.clear()
			marks.clear()
		samples.append([t, state, color, x, xt])
		while samples.size() > 2 and samples[1][0] < t - SPAN:
			samples.pop_front()
		while not marks.is_empty() and marks[0][0] < t - SPAN:
			marks.pop_front()
		queue_redraw()

	func mark(t: float, type: String) -> void:
		marks.append([t, type])

	func _draw() -> void:
		var w := size.x
		var h := size.y
		draw_rect(Rect2(Vector2.ZERO, size), Color("#12141a"))
		if samples.is_empty():
			return
		var now: float = samples[-1][0]
		var x_of := func(t: float) -> float: return w - (now - t) / SPAN * w
		for s in range(int(now) - int(SPAN), int(now) + 1):
			var gx: float = x_of.call(float(s))
			draw_line(Vector2(gx, 0), Vector2(gx, h), Color(1, 1, 1, 0.08 if s % 5 else 0.18))
		var band := 18.0
		for i in samples.size() - 1:
			var a: Array = samples[i]
			var b: Array = samples[i + 1]
			var xa: float = x_of.call(a[0])
			var xb: float = x_of.call(b[0])
			draw_rect(Rect2(xa, 0, maxf(1.0, xb - xa), band), a[2])
			var top := band + 4
			var ih := h - top - 4
			draw_line(Vector2(xa, top + ih * (1.0 - a[3])), Vector2(xb, top + ih * (1.0 - b[3])), Color("#3fb58a"), 2.0)
			draw_line(Vector2(xa, top + ih * (1.0 - a[4])), Vector2(xb, top + ih * (1.0 - b[4])), Color(0.56, 0.42, 0.84, 0.7), 1.0)
		var last_state := ""
		for s in samples:
			if s[1] != last_state:
				last_state = s[1]
				draw_string(font, Vector2(x_of.call(s[0]) + 3, 13), last_state, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color.BLACK)
		var colors := {"schedule": Color("#8cf"), "commit": Color("#e0a030"), "cancel": Color("#f77"), "cue": Color.WHITE, "skip": Color("#e0a030"),
			"layer-plan": Color("#c9a0ff"), "layer-cancel": Color("#f77")}
		for m in marks:
			if colors.has(m[1]) and m[0] <= now:
				var mx: float = x_of.call(m[0])
				draw_line(Vector2(mx, band), Vector2(mx, h), colors[m[1]], 1.0 if m[1] != "commit" else 2.0)
		draw_string(font, Vector2(4, h - 4), "−%ds" % int(SPAN), HORIZONTAL_ALIGNMENT_LEFT, -1, 10, C_DIM)
