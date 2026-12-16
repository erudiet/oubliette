## Director overrides for a theme, editable in the inspector.
##
## Every value falls back to the pack's manifest when left at -1 (or empty),
## so a settings resource only holds what you changed. Assign it with
## `Oubliette.director_settings = preload("res://music/director.tres")`; change
## single values at runtime with `Oubliette.set_state_value()` and
## `Oubliette.set_director_value()`. docs/director.md describes every value.
@tool
class_name OublietteDirectorSettings
extends Resource

## The theme these settings apply to. Empty applies them to every theme.
@export var theme := ""
## The state the theme starts in. Empty keeps the pack's value.
@export var start := ""
## How fast the smoothed intensity follows a rise, units per second. -1 keeps the pack's value.
@export_range(-1, 10, 0.01, "or_greater") var intensity_rise := -1.0
## How fast it follows a fall, units per second. -1 keeps the pack's value.
@export_range(-1, 10, 0.01, "or_greater") var intensity_fall := -1.0
## How far outside its range intensity must go before a layer switches off. -1 keeps the pack's value.
@export_range(-1, 0.5, 0.005) var hysteresis := -1.0
## Seconds before a stinger may play again; applies to every stinger without
## its own entry in cue_cooldowns. -1 keeps the pack's values.
@export_range(-1, 120, 0.5, "or_greater", "suffix:s") var stinger_cooldown := -1.0
## Per-cue cooldowns in seconds: {"hit": 10.0}.
@export var cue_cooldowns: Dictionary = {}
## Per-state overrides.
@export var states: Array[OublietteStateSettings] = []


## Theme-level overrides as manifest fields.
func director_overrides() -> Dictionary:
	var o := {}
	if start != "":
		o.start = start
	if intensity_rise >= 0:
		o.intensityRise = intensity_rise
	if intensity_fall >= 0:
		o.intensityFall = intensity_fall
	if hysteresis >= 0:
		o.hysteresis = hysteresis
	if stinger_cooldown >= 0:
		o.stingerCooldown = stinger_cooldown
	return o


## {state: {field: value}}
func state_overrides() -> Dictionary:
	var o := {}
	for s in states:
		if s != null and s.state != "":
			o[s.state] = s.overrides()
	return o


func applies_to(theme_name: String) -> bool:
	return theme == "" or theme == theme_name
