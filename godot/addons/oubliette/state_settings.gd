## Director overrides for one state. A value of -1 (or an empty fall_to)
## keeps the pack's value. See docs/director.md for what each one does.
@tool
class_name OublietteStateSettings
extends Resource

## The state these values apply to.
@export var state := ""
## Whole number; higher is more urgent. -1 keeps the pack's value.
@export_range(-1, 100) var priority := -1
## Bars the state must play before a fall may leave it. -1 keeps the pack's value.
@export_range(-1, 64, 1, "or_greater") var min_bars := -1.0
## Seconds the game must want something lower before a fall starts. -1 keeps the pack's value.
@export_range(-1, 120, 0.1, "or_greater", "suffix:s") var linger := -1.0
## The state to fall to first. Empty keeps the pack's value; "none" removes it.
@export var fall_to := ""
## Seconds a rise toward this state must persist. -1 keeps the pack's value.
@export_range(-1, 30, 0.05, "or_greater", "suffix:s") var enter_delay := -1.0


## The manifest fields this resource overrides, as {field: value}.
func overrides() -> Dictionary:
	var o := {}
	if priority >= 0:
		o.priority = priority
	if min_bars >= 0:
		o.minBars = min_bars
	if linger >= 0:
		o.linger = linger
	if fall_to == "none":
		o.fallTo = null
	elif fall_to != "":
		o.fallTo = fall_to
	if enter_delay >= 0:
		o.enterDelay = enter_delay
	return o
