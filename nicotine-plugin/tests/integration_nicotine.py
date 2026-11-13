"""Load the plugin inside a real Nicotine+ core (no GUI, no network) and run a fake import.

Usage: PYTHONPATH=/path/to/nicotine-plus-source python3 tests/integration_nicotine.py
Search results are injected as if they came from the network; downloads are recorded instead of sent.
"""

import os
import shutil
import sys
import tempfile
import time

from pynicotine import slskmessages
from pynicotine.config import config
from pynicotine.core import core
from pynicotine.events import events

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN_SRC = os.path.join(HERE, "..", "playlist_import")

tmp = tempfile.mkdtemp(prefix="plimport-")
config.set_data_folder(tmp)
config.set_config_file(os.path.join(tmp, "config"))
core.init_components(enabled_components={"pluginhandler", "search", "downloads", "shares", "network_filter", "users",
                                         "chatrooms", "privatechat", "buddies"})
config.sections["transfers"]["downloaddir"] = os.path.join(tmp, "downloads")
events.enable()
if hasattr(events, "_start"):
    events._start()  # newer Nicotine+ starts its scheduler thread on the "start" event

# Nicotine+ sets these when the app emits "start"; do the same without starting the network.
from pynicotine.pluginsystem import BasePlugin  # noqa: E402
BasePlugin.parent, BasePlugin.config, BasePlugin.core = core.pluginhandler, config, core

plugin_dir = os.path.join(config.data_folder_path, "plugins", "playlist_import")
shutil.copytree(PLUGIN_SRC, plugin_dir, ignore=shutil.ignore_patterns("__pycache__"))
assert core.pluginhandler.enable_plugin("playlist_import") is not False, "plugin failed to load"
plugins = getattr(core.pluginhandler, "enabled_plugins", None) or getattr(core.pluginhandler, "loaded_plugins")
plugin = plugins["playlist_import"]
plugin.settings.update(search_wait=1, search_gap=0)


# Pretend we already have track 4 in the playlist folder.
os.makedirs(os.path.join(tmp, "downloads", "Road Trip"), exist_ok=True)
open(os.path.join(tmp, "downloads", "Road Trip", "04 - Already Here.flac"), "w").close()

csv_path = os.path.join(tmp, "Road_Trip.csv")
with open(csv_path, "w", encoding="utf-8") as f:
    f.write('"Track URI","Track Name","Album Name","Artist Name(s)","Duration (ms)"\n'
            '"s:1","Harbor","Blue Hour","Sample Artist","200000"\n'
            '"s:2","Low Tide","Low Tide","Other Artist","180000"\n'
            '"s:3","Nowhere Song","X","Nobody","100000"\n'
            '"s:4","Already Here","Y","Sample Artist","100000"\n')

FAKE = {
    "sample artist harbor": [
        ("alice", True, [(1, "@@a\\Music\\Sample Artist\\Blue Hour\\01 - Harbor.mp3", 8_000_000, "mp3", {0: 320, 1: 200})]),
        ("bob", True, [(1, "@@b\\Sample Artist - Blue Hour [FLAC]\\01 Harbor.flac", 30_000_000, "flac", {1: 201, 4: 44100, 5: 16})]),
    ],
    "other artist low tide": [
        ("carol", True, [(1, "@@c\\Other Artist\\Low Tide (Live).flac", 30_000_000, "flac", {1: 180})]),
    ],
}

core.pluginhandler.trigger_cli_command_event("playlist-import", csv_path)

answered = set()
deadline = time.time() + 30
while time.time() < deadline:
    events.process_thread_events()
    for token, (track, _results) in list(plugin.searches.items()):
        if token in answered:
            continue
        answered.add(token)
        term = core.search.searches[token].term
        for user, slot, files in FAKE.get(term, []):
            msg = slskmessages.FileSearchResponse()
            msg.username = user
            msg.token = token
            msg.list = files
            msg.addr = ("127.0.0.1", 2234)
            for attr, value in (("freeulslots", slot), ("slot_available", slot), ("ulspeed", 900_000),
                                ("upload_speed", 900_000), ("inqueue", 0), ("num_queued_uploads", 0)):
                try:
                    setattr(msg, attr, value)
                except AttributeError:
                    pass
            events.emit("file-search-response", msg)
    if plugin.job is None and answered:
        break
    time.sleep(0.05)

report_path = os.path.join(tmp, "downloads", "Road Trip", "playlist-import-report.txt")
report = open(report_path, encoding="utf-8").read()
queued = [(t.username, t.virtual_path, t.folder_path) for t in core.downloads.transfers.values()]
print("queued:", queued)
print(report)
assert queued == [("bob", "@@b\\Sample Artist - Blue Hour [FLAC]\\01 Harbor.flac", os.path.join(tmp, "downloads", "Road Trip"))], queued
assert "queued 1, not found 2, already had 1 of 4" in report
assert "NOT FOUND  Other Artist - Low Tide" in report and "HAVE       Sample Artist - Already Here" in report
assert not core.search.searches, "search tabs should be closed"
# Watch folder: a dropped CSV is picked up, moved to imported/, and can be stopped.
watch = os.path.join(tmp, "watch")
os.makedirs(watch)
dropped = os.path.join(watch, "Chill.csv")
with open(dropped, "w", encoding="utf-8") as f:
    f.write("Sample Artist - Harbor\nSomeone - Something\n")
os.utime(dropped, (time.time() - 60, time.time() - 60))
plugin.settings["watch_folder"] = watch
plugin._check_watch_folder()
assert os.path.exists(os.path.join(watch, "imported", "Chill.csv")) and not os.path.exists(dropped)
assert plugin.job is not None and plugin.job.name == "Chill"
core.pluginhandler.trigger_cli_command_event("playlist-stop", "")
assert plugin.job is None and not core.search.searches
assert "Stopped “Chill”" in open(os.path.join(tmp, "downloads", "Chill", "playlist-import-report.txt"), encoding="utf-8").read()
print("WATCH FOLDER OK")

core.pluginhandler.disable_plugin("playlist_import")
core.quit()
shutil.rmtree(tmp, ignore_errors=True)
print("INTEGRATION OK")
sys.exit(0)
