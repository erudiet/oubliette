## Ships every Oubliette pack manifest under res:// with an exported game.
##
## With the default filter ("Export all resources") Godot 4.7 ships both the
## imported audio and manifest.json; with a filter that exports only selected
## scenes or resources it would leave the manifest behind (nothing depends on
## it), so this adds every pack manifest itself. Pack audio is loaded by path,
## so under such a filter it must be selected too; this warns when it may not be.
@tool
extends EditorExportPlugin

var _manifests := PackedStringArray()


func _get_name() -> String:
	return "Oubliette"


func _export_begin(_features: PackedStringArray, _is_debug: bool, _path: String, _flags: int) -> void:
	_manifests = find_manifests("res://")
	for m in _manifests:
		add_file(m, FileAccess.get_file_as_bytes(m), false)
	if _manifests.size() > 0 and has_method("get_export_preset"):
		var preset = call("get_export_preset")
		if preset != null and preset.has_method("get_export_filter") and int(preset.call("get_export_filter")) != 0:
			push_warning("Oubliette: this preset exports selected files only. Select the pack folders (%s) too, or their audio will be missing." \
				% ", ".join(Array(_manifests).map(func(m): return m.get_base_dir())))


func _export_file(path: String, _type: String, _features: PackedStringArray) -> void:
	# added above; skip it here in case an export filter also includes it
	if path in _manifests:
		skip()


## Every manifest.json under `dir` that belongs to an Oubliette pack.
static func find_manifests(dir: String) -> PackedStringArray:
	var out := PackedStringArray()
	var d := DirAccess.open(dir)
	if d == null:
		return out
	if FileAccess.file_exists(dir.path_join(".gdignore")):
		return out
	for f in d.get_files():
		if f == "manifest.json":
			var p := dir.path_join(f)
			var j = JSON.parse_string(FileAccess.get_file_as_string(p))
			if typeof(j) == TYPE_DICTIONARY and j.get("format") == "oubliette-pack":
				out.append(p)
	for sub in d.get_directories():
		if sub.begins_with(".") or (dir == "res://" and sub == "addons"):
			continue
		out.append_array(find_manifests(dir.path_join(sub)))
	return out
