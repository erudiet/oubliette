## Optional: turns game events into a threat value, and the threat into music
## requests and intensity. The director knows nothing about it; it only calls
## `request()` and sets `intensity` on the music player, as game code would.
##
##     $Threat.notify("enemy_spotted")   # adds events["enemy_spotted"]
##     $Threat.add(0.3)
##     $Threat.minimum = 0.8              # e.g. while a boss lives
##
## Threat decays by `decay` per second, after `hold` seconds without events.
## The highest level whose `above` the threat exceeds is requested; within a
## level, intensity runs from its `low` to its `high` (default 0..1) as threat
## crosses it.
class_name OublietteThreat
extends Node

signal threat_changed(value: float)
signal level_changed(state: String)

## Threat added per event name, e.g. {"enemy_spotted": 0.4, "player_hit": 0.15}.
@export var events: Dictionary = {}
## Threat levels, lowest first: [{"above": 0.0, "state": "explore"},
## {"above": 0.4, "state": "tension"}, {"above": 0.7, "state": "combat", "low": 0.3, "high": 1.0}].
@export var levels: Array[Dictionary] = []
## Threat lost per second.
@export_range(0, 5, 0.01) var decay := 0.1
## Seconds after an event before threat starts to decay.
@export_range(0, 30, 0.1) var hold := 2.0
## Threat never exceeds this.
@export var max_threat := 1.0
## Set intensity from the threat (otherwise only states are requested).
@export var drive_intensity := true
## The music player to drive. Empty uses the `Oubliette` autoload.
@export var music_path: NodePath

## Threat never decays below this (e.g. while a boss lives).
var minimum := 0.0:
	set(v):
		minimum = v
		_set_threat(maxf(threat, minimum))
var threat := 0.0
var level := ""
var _since_event := 1e9


func _ready() -> void:
	_set_threat(threat, true)


func _process(delta: float) -> void:
	_since_event += delta
	if _since_event > hold and threat > minimum:
		_set_threat(maxf(minimum, threat - decay * delta))


## Adds the threat configured for `event`, times `scale`.
func notify(event: String, scale := 1.0) -> void:
	if not events.has(event):
		push_warning("OublietteThreat: no threat configured for event \"%s\"" % event)
		return
	add(float(events[event]) * scale)


func add(amount: float) -> void:
	_since_event = 0.0
	_set_threat(threat + amount)


func reset() -> void:
	_set_threat(minimum)


func _music() -> Node:
	if music_path != NodePath():
		return get_node(music_path)
	return get_node_or_null("/root/Oubliette")


func _set_threat(v: float, force := false) -> void:
	v = clampf(v, minimum, max_threat)
	if v == threat and not force:
		return
	threat = v
	threat_changed.emit(threat)
	var i := -1
	for k in levels.size():
		if threat >= float(levels[k].get("above", 0.0)):
			i = k
	var m := _music()
	if i < 0 or m == null:
		return
	var lv: Dictionary = levels[i]
	if lv.get("state", "") != level:
		level = lv.get("state", "")
		m.request(level)
		level_changed.emit(level)
	if drive_intensity:
		var lo := float(lv.get("above", 0.0))
		var hi := float(levels[i + 1].above) if i + 1 < levels.size() else max_threat
		var x := clampf((threat - lo) / maxf(1e-6, hi - lo), 0.0, 1.0)
		m.intensity = lerpf(float(lv.get("low", 0.0)), float(lv.get("high", 1.0)), x)
