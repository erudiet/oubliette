## Prints what Godot's importer made of a pack's files: format, rate, loop.
##   godot --headless --path godot --script res://tests/import_check.gd -- pack=res://tests/click_pack
extends SceneTree

func _init() -> void:
	var pack_dir := "res://tests/click_pack"
	for a in OS.get_cmdline_user_args():
		if a.begins_with("pack="):
			pack_dir = a.substr(5)
	var p := OubliettePack.open(pack_dir)
	if not p.is_valid():
		print("error: ", p.error)
		quit(1)
		return
	var names := ["8-bit", "16-bit", "IMA-ADPCM", "QOA"]
	for t in p.manifest.themes:
		for s in t.states:
			for l in s.layers:
				var w := p.stream(l.file)
				print("%s/%s: %s %d Hz loop %d [%d, %d) manifest [%d, %d) length %d frames (manifest %d)" % [s.name, l.name,
					names[w.format], w.mix_rate, w.loop_mode, w.loop_begin, w.loop_end, l.file.loopStart, l.file.loopEnd,
					roundi(w.get_length() * w.mix_rate), l.file.frames])
	quit(0)
