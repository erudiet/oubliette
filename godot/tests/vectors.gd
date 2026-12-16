## Runs the director against every shared test vector in test/director/vectors.
##   godot --headless --path godot --script res://tests/vectors.gd [-- vectors=/abs/dir]
## Exits 0 when every vector matches exactly, 1 otherwise.
extends SceneTree


func _init() -> void:
	var dir := ProjectSettings.globalize_path("res://").path_join("../test/director/vectors").simplify_path()
	for a in OS.get_cmdline_user_args():
		if a.begins_with("vectors="):
			dir = a.substr(8)
	var files := Array(DirAccess.get_files_at(dir)).filter(func(f): return f.ends_with(".json"))
	files.sort()
	var failed := 0
	for f in files:
		var v: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join(f)))
		var got := OublietteDirector.run(v.theme, v.input)
		var diff := first_difference(got, v.expected)
		if diff == "":
			print("ok   %s (%d actions)" % [v.name, got.size()])
		else:
			failed += 1
			print("FAIL %s: %s" % [v.name, diff])
	print("%d/%d vectors pass" % [files.size() - failed, files.size()])
	quit(1 if failed > 0 or files.is_empty() else 0)


## "" when equal; numbers compare by value, so JSON floats match GDScript ints.
static func first_difference(a, b, path := "") -> String:
	var na := typeof(a) in [TYPE_INT, TYPE_FLOAT]
	var nb := typeof(b) in [TYPE_INT, TYPE_FLOAT]
	if na and nb:
		return "" if float(a) == float(b) else "%s: got %s, expected %s" % [path, a, b]
	if typeof(a) == TYPE_DICTIONARY and typeof(b) == TYPE_DICTIONARY:
		for k in b:
			if not a.has(k):
				return "%s.%s missing" % [path, k]
		for k in a:
			if not b.has(k):
				return "%s.%s unexpected (%s)" % [path, k, a[k]]
			var d := first_difference(a[k], b[k], "%s.%s" % [path, k])
			if d != "":
				return d
		return ""
	if typeof(a) == TYPE_ARRAY and typeof(b) == TYPE_ARRAY:
		for i in mini(a.size(), b.size()):
			var d := first_difference(a[i], b[i], "%s[%d]" % [path, i])
			if d != "":
				return d
		if a.size() != b.size():
			return "%s: %d items, expected %d" % [path, a.size(), b.size()]
		return ""
	if typeof(a) == TYPE_STRING_NAME or typeof(b) == TYPE_STRING_NAME:
		return "" if str(a) == str(b) else "%s: got %s, expected %s" % [path, a, b]
	return "" if typeof(a) == typeof(b) and a == b else "%s: got %s, expected %s" % [path, a, b]
