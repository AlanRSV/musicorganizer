# Playlist Import: a Nicotine+ plugin (3.3.0 or newer) that downloads the songs listed in a CSV file.
# Part of the Echo Library project: https://github.com/AlanRSV/musicorganizer
# SPDX-License-Identifier: GPL-3.0-or-later

import os
import time

from pynicotine.events import events
from pynicotine.pluginsystem import BasePlugin

from playlist_import_matching import already_have, pick_best, read_playlist, safe_folder_name, search_query

ATTR_BITRATE, ATTR_DURATION, ATTR_SAMPLE_RATE, ATTR_BIT_DEPTH = 0, 1, 4, 5
REPORT_NAME = "playlist-import-report.txt"


class Job:
    def __init__(self, name, tracks, folder):
        self.name = name
        self.tracks = tracks
        self.folder = folder
        self.index = 0
        self.lines = []
        self.queued = 0
        self.missing = 0
        self.skipped = 0
        self.started = time.time()


class Plugin(BasePlugin):

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)

        self.settings = {
            "watch_folder": "",
            "formats": ["flac", "mp3", "wav"],
            "min_mp3_bitrate": 256,
            "duration_tolerance": 5,
            "require_artist": True,
            "search_wait": 12,
            "search_gap": 3,
            "playlist_subfolder": True,
        }
        self.metasettings = {
            "watch_folder": {
                "description": "Watch folder: CSV files saved here are imported automatically (leave empty to turn off)",
                "type": "file", "chooser": "folder",
            },
            "formats": {
                "description": "File formats to download, most preferred first (the Echo Mini plays flac, mp3, wav)",
                "type": "list string",
            },
            "min_mp3_bitrate": {
                "description": "Lowest MP3 bitrate to accept (kbps)",
                "type": "int", "minimum": 0, "maximum": 320,
            },
            "duration_tolerance": {
                "description": "Allowed difference in song length (seconds)",
                "type": "int", "minimum": 1, "maximum": 60,
            },
            "require_artist": {
                "description": "Only accept results whose folder or file name contains the artist",
                "type": "bool",
            },
            "search_wait": {
                "description": "Seconds to collect results for each song",
                "type": "int", "minimum": 5, "maximum": 60,
            },
            "search_gap": {
                "description": "Pause between songs (seconds). Keep searches slow so the server doesn't flag them",
                "type": "int", "minimum": 0, "maximum": 60,
            },
            "playlist_subfolder": {
                "description": "Save each playlist into its own folder inside the download folder",
                "type": "bool",
            },
        }
        self.commands = {
            "playlist-import": {
                "description": "Download the songs in a playlist CSV or text file",
                "parameters": ["<file path..>"],
                "callback": self.import_command,
            },
            "playlist-status": {
                "description": "Show playlist import progress",
                "callback": self.status_command,
            },
            "playlist-stop": {
                "description": "Stop the playlist import (already queued downloads continue)",
                "callback": self.stop_command,
            },
        }

        self.jobs = []
        self.job = None
        self.searches = {}  # token -> (track, results list)
        self.timer = None
        self.watch_timer = None

    # ---------- lifecycle ----------

    def loaded_notification(self):
        events.connect("file-search-response", self._on_search_response)
        self.watch_timer = events.schedule(delay=30, callback=self._check_watch_folder, repeat=True)

    def disable(self):
        events.disconnect("file-search-response", self._on_search_response)
        for timer in (self.timer, self.watch_timer):
            if timer is not None:
                events.cancel_scheduled(timer)
        if self.job:
            self._finish_job(stopped=True)

    # ---------- commands ----------

    def import_command(self, args, **_unused):
        path = os.path.expanduser(args.strip().strip('"').strip("'"))
        try:
            self._add_file(path)
        except Exception as error:  # show any problem in the chat where the command was typed
            self.output(f"Playlist Import: {error}")

    def status_command(self, _args, **_unused):
        if not self.job:
            self.output("Playlist Import: nothing running." + (f" {len(self.jobs)} waiting." if self.jobs else ""))
            return
        job = self.job
        self.output(f"Playlist Import: “{job.name}” song {min(job.index + 1, len(job.tracks))} of {len(job.tracks)}. "
                    f"Queued {job.queued}, not found {job.missing}, already had {job.skipped}."
                    + (f" {len(self.jobs)} more playlist(s) waiting." if self.jobs else ""))

    def stop_command(self, _args, **_unused):
        if not self.job:
            self.output("Playlist Import: nothing to stop.")
            return
        self.jobs.clear()
        self._finish_job(stopped=True)
        self.output("Playlist Import: stopped. Downloads already queued will continue.")

    # ---------- jobs ----------

    def _download_root(self):
        return os.path.normpath(os.path.expandvars(self.config.sections["transfers"]["downloaddir"]))

    def _add_file(self, path):
        if not os.path.isfile(path):
            raise ValueError(f"file not found: {path}")
        with open(path, encoding="utf-8-sig", errors="replace") as file_handle:
            tracks = read_playlist(file_handle.read())
        if not tracks:
            raise ValueError("no songs found in that file")

        name = os.path.splitext(os.path.basename(path))[0].replace("_", " ")
        folder = os.path.join(self._download_root(), safe_folder_name(name)) if self.settings["playlist_subfolder"] \
            else self._download_root()
        self.jobs.append(Job(name, tracks, folder))
        self.log("Playlist Import: added “%s” (%s songs) → %s", (name, len(tracks), folder))
        if self.job is None:
            self._next_job()

    def _next_job(self):
        if not self.jobs:
            self.job = None
            return
        self.job = self.jobs.pop(0)
        try:
            self.job.existing = os.listdir(self.job.folder) if os.path.isdir(self.job.folder) else []
        except OSError:
            self.job.existing = []
        self._search_next()

    def _search_next(self):
        job = self.job
        if job is None:
            return
        while job.index < len(job.tracks) and already_have(job.tracks[job.index], job.existing):
            track = job.tracks[job.index]
            job.skipped += 1
            job.lines.append(f"HAVE       {self._label(track)}")
            job.index += 1
        if job.index >= len(job.tracks):
            self._finish_job()
            return

        track = job.tracks[job.index]
        query = search_query(track)
        if not query:
            self._record_missing(track, "empty search")
            job.index += 1
            self._schedule(0, self._search_next)
            return

        search = self.core.search
        before = set(search.searches)
        search.do_search(query, "global", switch_page=False)
        new_tokens = set(search.searches) - before
        if not new_tokens:
            # Search was blocked (offline, or an excluded phrase). Try the next song later.
            self._record_missing(track, "search not sent (offline?)")
            job.index += 1
            self._schedule(self.settings["search_gap"] + 5, self._search_next)
            return
        token = new_tokens.pop()
        self.searches[token] = (track, [])
        self._schedule(self.settings["search_wait"], self._pick, token)

    def _schedule(self, delay, callback, *args):
        # Newer Nicotine+ ignores delays of 0, so always wait at least a moment.
        self.timer = events.schedule(delay=max(0.2, delay), callback=callback, callback_args=args or None)

    def _on_search_response(self, msg):
        token = getattr(msg, "token", None)
        entry = self.searches.get(token)
        if entry is None or not getattr(msg, "list", None):
            return
        free_slot = getattr(msg, "freeulslots", getattr(msg, "slot_available", False))
        speed = getattr(msg, "ulspeed", getattr(msg, "upload_speed", 0)) or 0
        queue = getattr(msg, "inqueue", getattr(msg, "num_queued_uploads", 0)) or 0
        results = entry[1]
        for item in msg.list:
            try:
                _code, path, size, _ext, attrs = item[:5]
            except ValueError:
                continue
            if not isinstance(attrs, dict):
                attrs = dict(attrs or [])
            results.append({
                "user": msg.username, "path": path, "size": size, "attrs": attrs,
                "bitrate": attrs.get(ATTR_BITRATE), "duration": attrs.get(ATTR_DURATION),
                "sample_rate": attrs.get(ATTR_SAMPLE_RATE), "bit_depth": attrs.get(ATTR_BIT_DEPTH),
                "free_slot": bool(free_slot), "speed": speed, "queue": queue,
            })

    def _pick(self, token):
        entry = self.searches.pop(token, None)
        try:
            self.core.search.remove_search(token)  # close the search tab
        except Exception:
            pass
        job = self.job
        if entry is None or job is None:
            return
        track, results = entry
        options = {
            "formats": [f.lower().strip(". ") for f in self.settings["formats"] if f.strip()] or ["flac", "mp3", "wav"],
            "min_mp3_bitrate": self.settings["min_mp3_bitrate"],
            "duration_tolerance": self.settings["duration_tolerance"],
            "require_artist": self.settings["require_artist"],
        }
        best = pick_best(track, results, options)
        if best is None:
            self._record_missing(track, f"no match in {len(results)} results")
        else:
            self.core.downloads.enqueue_download(best["user"], best["path"], folder_path=job.folder,
                                                 size=best["size"], file_attributes=best["attrs"])
            job.queued += 1
            job.existing.append(best["path"].replace("\\", "/").split("/")[-1])
            job.lines.append(f"QUEUED     {self._label(track)}  ←  {best['user']}: {best['path']}")
            self.log("Playlist Import: queued %s from %s", (self._label(track), best["user"]))
        job.index += 1
        self._schedule(self.settings["search_gap"], self._search_next)

    def _record_missing(self, track, reason):
        self.job.missing += 1
        self.job.lines.append(f"NOT FOUND  {self._label(track)}  ({reason})")

    @staticmethod
    def _label(track):
        return f"{', '.join(track['artists'])} - {track['title']}" if track["artists"] else track["title"]

    def _finish_job(self, stopped=False):
        job = self.job
        if self.timer is not None:
            events.cancel_scheduled(self.timer)
            self.timer = None
        for token in list(self.searches):
            try:
                self.core.search.remove_search(token)
            except Exception:
                pass
        self.searches.clear()
        if job is None:
            return
        summary = (f"{'Stopped' if stopped else 'Finished'} “{job.name}”: queued {job.queued}, "
                   f"not found {job.missing}, already had {job.skipped} of {len(job.tracks)} songs.")
        try:
            os.makedirs(job.folder, exist_ok=True)
            with open(os.path.join(job.folder, REPORT_NAME), "w", encoding="utf-8") as report:
                report.write(summary + "\n\n" + "\n".join(job.lines) + "\n")
        except OSError as error:
            self.log("Playlist Import: couldn't write report: %s", error)
        self.log("Playlist Import: %s Report: %s", (summary, os.path.join(job.folder, REPORT_NAME)))
        self.job = None
        if not stopped:
            self._next_job()

    # ---------- watch folder ----------

    def _check_watch_folder(self):
        folder = os.path.expanduser(self.settings["watch_folder"] or "")
        if not folder or not os.path.isdir(folder):
            return
        done_folder = os.path.join(folder, "imported")
        for name in sorted(os.listdir(folder)):
            path = os.path.join(folder, name)
            if not os.path.isfile(path) or not name.lower().endswith((".csv", ".txt")):
                continue
            if time.time() - os.path.getmtime(path) < 5:
                continue  # still being written
            try:
                self._add_file(path)
                os.makedirs(done_folder, exist_ok=True)
                os.replace(path, os.path.join(done_folder, name))
            except Exception as error:
                self.log("Playlist Import: skipped %s: %s", (name, error))
                os.makedirs(done_folder, exist_ok=True)
                os.replace(path, os.path.join(done_folder, name + ".failed"))
