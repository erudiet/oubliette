## Registers the `Oubliette` autoload and the export plugin that ships pack
## manifests with an exported game.
@tool
extends EditorPlugin

const AUTOLOAD := "Oubliette"

var _export: EditorExportPlugin


func _enable_plugin() -> void:
	if not ProjectSettings.has_setting("autoload/" + AUTOLOAD):
		add_autoload_singleton(AUTOLOAD, "res://addons/oubliette/music.gd")


func _disable_plugin() -> void:
	if ProjectSettings.has_setting("autoload/" + AUTOLOAD):
		remove_autoload_singleton(AUTOLOAD)


func _enter_tree() -> void:
	_export = preload("res://addons/oubliette/export_plugin.gd").new()
	add_export_plugin(_export)


func _exit_tree() -> void:
	remove_export_plugin(_export)
	_export = null
