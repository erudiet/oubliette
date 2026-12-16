## An exported Oubliette pack: its manifest and its audio files.
##
## Opens a pack folder (the one holding manifest.json) from anywhere:
## - `res://...`: a pack inside the project. Files are loaded through Godot's
##   importer, so this works in an exported game, where only the imported
##   audio ships. The addon's export plugin ships manifest.json.
## - an absolute path or `user://...`: a pack on disk, read at runtime.
##
## A missing file is a warning and plays as silence; it never stops the music.
class_name OubliettePack
extends RefCounted

## The manifest versions this addon can play. Version 1 files have no first
## pass (`introFrames` reads as 0); before version 3 no stem has ring-outs
## (`exits`), and a move with no fade leaves at the loop's end only.
const MAX_VERSION := 3

var path := ""
var manifest: Dictionary = {}
## Why `open` failed, or "".
var error := ""
var warnings: PackedStringArray = []
var _streams := {}
## path -> {stream, origin}: the exit of a looping stem (see tail()).
var _tails := {}

## Frames of the loop's end that a tail stream starts with: room for the
## player that takes over from a looping one to start, mix a silent step and
## crossfade before the loop end (170 ms at 48 kHz).
const TAIL_LEAD := 8192


## Opens the pack folder at `folder`. Check `error` on the result.
static func open(folder: String) -> OubliettePack:
	var p := OubliettePack.new()
	p.path = folder.trim_suffix("/").trim_suffix("/manifest.json")
	var file := p.path.path_join("manifest.json")
	if not FileAccess.file_exists(file):
		p.error = "no manifest.json in %s" % p.path
		if p.path.begins_with("res://"):
			p.error += " (in an exported game, enable the Oubliette plugin so it ships with the export)"
		return p
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(file))
	if typeof(parsed) != TYPE_DICTIONARY:
		p.error = "%s is not valid JSON" % file
		return p
	if parsed.get("format") != "oubliette-pack":
		p.error = "%s is not an Oubliette pack manifest" % file
		return p
	if int(parsed.get("version", 0)) > MAX_VERSION:
		p.error = "%s is pack format version %d; this addon plays up to version %d" % [file, int(parsed.version), MAX_VERSION]
		return p
	p.manifest = parsed
	return p


func is_valid() -> bool:
	return error == ""


func sample_rate() -> float:
	return float(manifest.get("sampleRate", 48000))


func pre_roll() -> int:
	return int(manifest.get("preRoll", 9375))


func theme_names() -> PackedStringArray:
	var out := PackedStringArray()
	for t in manifest.get("themes", []):
		out.append(t.name)
	return out


func theme(name: String) -> Dictionary:
	for t in manifest.get("themes", []):
		if t.name == name:
			return t
	return {}


## The stream for a file entry ({path, ...}) of the manifest, or null when it
## is missing. Streams are cached and shared by every player of the file:
## nothing is copied per voice. Loads from disk on first use; the player only
## calls it through preload_theme, never while it holds the audio lock.
func stream(file_entry: Dictionary) -> AudioStreamWAV:
	var rel := str(file_entry.get("path", ""))
	if _streams.has(rel):
		return _streams[rel]
	var full := path.path_join(rel)
	var s: AudioStreamWAV = null
	if full.begins_with("res://"):
		if ResourceLoader.exists(full):
			s = ResourceLoader.load(full) as AudioStreamWAV
	elif FileAccess.file_exists(full):
		s = AudioStreamWAV.load_from_file(full)
	if s == null:
		warnings.append("missing %s: it plays as silence" % full)
		push_warning("Oubliette: missing %s; it plays as silence" % full)
	elif s.mix_rate != int(sample_rate()):
		warnings.append("%s is at %d Hz, the pack at %d Hz; check its import settings (force/max_rate)" % [full, s.mix_rate, int(sample_rate())])
		push_warning("Oubliette: " + warnings[-1])
	_streams[rel] = s
	return s


## The stream for a file entry if it is already loaded, without touching the
## disk: [stream or null, loaded?].
func cached(file_entry: Dictionary) -> Array:
	var rel := str(file_entry.get("path", ""))
	return [_streams.get(rel), _streams.has(rel)]


## The exit of a looping stem: the file from TAIL_LEAD frames before the loop
## end to its end, without a loop, as {stream, origin} where `origin` is the
## file frame its frame 0 holds. A looping player cannot leave its loop on its
## own without changing the shared stream for every other player, so a second
## player takes over on this one (docs/conductor.md). Built by preload_theme
## for the states a move leaves on "loop" (the only moves that play a looping
## stem's tail); empty for the others and for a missing stem. A cut of the
## PCM data for a file on disk; a whole copy for a compressed (imported) one.
func tail(file_entry: Dictionary) -> Dictionary:
	return _tails.get(str(file_entry.get("path", "")), {})


## Loads every file a theme uses and prepares it for playing, so starting the
## theme does not hitch and the player never copies or loads audio while it
## holds the audio lock. Slow for a large pack (it reads every stem): call it
## from a loading screen. Loop modes are set on the shared streams: a looping
## state's stems loop over their loop region, one-shots and cues do not.
func preload_theme(name: String) -> void:
	var t := theme(name)
	# only a move that leaves on "loop", or that rings out (no fade, on a
	# boundary that may be the loop's end), plays a looping stem's tail
	var exits := {}
	var moves: Dictionary = t.get("transitions", {}).get("moves", {})
	for from in moves:
		for to in moves[from]:
			var mv: Dictionary = moves[from][to]
			var leave := str(mv.get("leave", ""))
			if leave == "loop" or (float(mv.get("fadeOut", 1)) == 0.0 and leave != "now"):
				exits[from] = true
	for s in t.get("states", []):
		for l in s.layers:
			var st := stream(l.file)
			if st == null:
				continue
			if s.loop:
				st.loop_mode = AudioStreamWAV.LOOP_FORWARD
				st.loop_begin = int(l.file.loopStart)
				st.loop_end = int(l.file.loopEnd)
				if exits.has(s.name):
					_build_tail(l.file, st)
				# the ring-outs of the boundaries inside the loop: one file, never looped
				if l.has("exits"):
					var ex := stream(l.exits)
					if ex != null:
						ex.loop_mode = AudioStreamWAV.LOOP_DISABLED
						if int(l.exits.get("lead", 0)) < TAIL_LEAD:
							warnings.append("%s: its ring-outs have a lead of %d frames, this player needs %d" % [l.exits.path, int(l.exits.get("lead", 0)), TAIL_LEAD])
			else:
				st.loop_mode = AudioStreamWAV.LOOP_DISABLED
	for c in t.get("cues", []):
		var st := stream(c.file)
		if st != null:
			st.loop_mode = AudioStreamWAV.LOOP_DISABLED


func _build_tail(file_entry: Dictionary, st: AudioStreamWAV) -> void:
	var rel := str(file_entry.path)
	if _tails.has(rel):
		return
	var origin := maxi(0, int(file_entry.loopEnd) - TAIL_LEAD)
	var t := AudioStreamWAV.new()
	t.mix_rate = st.mix_rate
	t.stereo = st.stereo
	t.format = st.format
	t.loop_mode = AudioStreamWAV.LOOP_DISABLED
	if st.format == AudioStreamWAV.FORMAT_16_BITS or st.format == AudioStreamWAV.FORMAT_8_BITS:
		var bpf := (2 if st.format == AudioStreamWAV.FORMAT_16_BITS else 1) * (2 if st.stereo else 1)
		t.data = st.data.slice(origin * bpf)
	else:
		# compressed (QOA, IMA ADPCM) cannot be cut at a frame: keep a whole
		# copy that does not loop
		origin = 0
		t = st.duplicate() as AudioStreamWAV
		t.loop_mode = AudioStreamWAV.LOOP_DISABLED
	_tails[rel] = {"stream": t, "origin": origin}
