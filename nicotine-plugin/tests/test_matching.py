import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "playlist_import"))

from playlist_import_matching import already_have, pick_best, read_playlist, score_result, search_query  # noqa: E402

OPTS = {"formats": ["flac", "mp3", "wav"], "min_mp3_bitrate": 256, "duration_tolerance": 5, "require_artist": True}


def res(path, **kw):
    base = {"path": path, "size": 1, "bitrate": None, "duration": None, "sample_rate": None, "bit_depth": None,
            "free_slot": True, "speed": 1_000_000, "queue": 0}
    base.update(kw)
    return base


class ReadPlaylist(unittest.TestCase):
    def test_exportify_csv(self):
        csv_text = ('﻿"Track URI","Track Name","Album Name","Artist Name(s)","Duration (ms)"\n'
                    '"spotify:track:1","Harbor (feat. Guest)","Blue Hour","Sample Artist;Guest","201000"\n')
        rows = read_playlist(csv_text)
        self.assertEqual(rows, [{"title": "Harbor (feat. Guest)", "artists": ["Sample Artist", "Guest"],
                                 "album": "Blue Hour", "duration": 201.0}])
        self.assertEqual(search_query(rows[0]), "sample artist harbor")

    def test_song_column_csv(self):
        # Playlist exports with "#,Song,Artist,..." columns, "mm:ss" lengths and a space after some commas.
        csv_text = ('#,Song,Artist,BPM,Duration,Album\n'
                    '1,"Low Tide","Sample Artist C",96,05:26,"Low Tide"\n'
                    '2, "Harbor, Pts. 1-5 - 2011 Remaster","Sample Artist I",136,13:30,"Blue Hour"\n')
        rows = read_playlist(csv_text)
        self.assertEqual(rows, [
            {"title": "Low Tide", "artists": ["Sample Artist C"], "album": "Low Tide", "duration": 326},
            {"title": "Harbor, Pts. 1-5 - 2011 Remaster", "artists": ["Sample Artist I"], "album": "Blue Hour",
             "duration": 810},
        ])
        self.assertEqual(search_query(rows[0]), "sample artist c low tide")

    def test_plain_list(self):
        rows = read_playlist("Artist One - Song A\nJust Title\n")
        self.assertEqual([(r["artists"], r["title"]) for r in rows], [(["Artist One"], "Song A"), ([], "Just Title")])


class Scoring(unittest.TestCase):
    track = {"title": "Harbor - 2011 Remaster", "artists": ["The Sample Artist"], "album": "Blue Hour", "duration": 200}

    def test_prefers_flac_with_free_slot(self):
        results = [
            res("@@a\\Music\\Sample Artist\\Blue Hour\\03 - Harbor.mp3", bitrate=320, duration=200),
            res("@@b\\Music\\Sample Artist\\Blue Hour\\03 - Harbor.flac", duration=201, free_slot=False),
            res("@@c\\Sample Artist - Blue Hour (2011) [FLAC]\\03. Harbor.flac", duration=200),
        ]
        self.assertEqual(pick_best(self.track, results, OPTS)["path"], results[2]["path"])

    def test_rejects_wrong_versions_lengths_and_formats(self):
        bad = [
            res("@@a\\Sample Artist\\Harbor (Live).flac", duration=200),
            res("@@a\\Sample Artist\\Harbor.flac", duration=260),
            res("@@a\\Sample Artist\\Harbor.m4a", duration=200),
            res("@@a\\Sample Artist\\Harbor.mp3", bitrate=128, duration=200),
            res("@@a\\Sample Artist\\Harbor.flac", sample_rate=384000),
            res("@@a\\Other Band\\Harbor.flac", duration=200),
            res("@@a\\Sample Artist\\Harbour Lights.flac", duration=200),
        ]
        for r in bad:
            self.assertIsNone(score_result(self.track, r, OPTS), r["path"])

    def test_live_allowed_when_asked_for(self):
        track = {"title": "Harbor (Live)", "artists": ["Sample Artist"], "album": "", "duration": None}
        self.assertIsNotNone(score_result(track, res("@@a\\Sample Artist\\Harbor (Live).flac"), OPTS))

    def test_already_have(self):
        self.assertTrue(already_have(self.track, ["03 - Harbor.flac", "notes.txt"]))
        self.assertFalse(already_have(self.track, ["Harbor.txt"]))


class OtherScripts(unittest.TestCase):
    def test_japanese_title_matches_and_searches(self):
        track = {"title": "ゆめうつつ", "artists": ["Lamp"], "album": "ランプ幻想", "duration": 316}
        self.assertEqual(search_query(track), "lamp ゆめうつつ")
        best = pick_best(track, [res("@@a\\Lamp\\ランプ幻想\\05 - ゆめうつつ.flac", duration=316),
                                 res("@@a\\Lamp\\ランプ幻想\\04 - 恋人へ.flac", duration=316)], OPTS)
        self.assertEqual(best["path"], "@@a\\Lamp\\ランプ幻想\\05 - ゆめうつつ.flac")

    def test_full_width_and_accents(self):
        track = {"title": "Ｃａｆé Ｓｏｎｇ", "artists": ["Beyoncé"], "album": "", "duration": None}
        self.assertEqual(search_query(track), "beyonce cafe song")
        self.assertIsNotNone(score_result(track, res("@@a\\Beyonce\\Cafe Song.flac"), OPTS))


if __name__ == "__main__":
    unittest.main()
