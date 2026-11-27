# Pure helpers for the Playlist Import plugin: reading playlists and choosing the best search result.
# No Nicotine+ imports here, so this file can be tested on its own (see tests/test_matching.py).

import csv
import io
import re
import unicodedata

# Formats the Echo Mini can play with RECHO.
PLAYABLE = ("flac", "mp3", "wav")

# Words that usually mean a different version of the song. Results containing them are skipped
# unless the playlist entry itself mentions the word.
VERSION_WORDS = ("live", "remix", "instrumental", "karaoke", "acapella", "a cappella", "cover", "demo",
                 "edit", "remaster", "sped up", "slowed", "8d", "nightcore", "reprise", "acoustic")


def strip_accents(text):
    """Fold full-width characters and drop Latin accents (é -> e), keeping marks other scripts need (゛)."""
    text = unicodedata.normalize("NFKD", str(text))
    text = "".join(c for c in text if not 0x300 <= ord(c) <= 0x36F)
    return unicodedata.normalize("NFC", text)


def norm_title(text):
    """Lower-case title without accents, 'feat.' credits, remaster/version notes or punctuation."""
    text = strip_accents(str(text or "")).lower()
    text = re.sub(r"[(\[](?:feat|ft|with|featuring)\.?\s[^)\]]*[)\]]", " ", text)
    text = re.sub(r"\s(?:feat|ft|featuring)\.?\s.*$", " ", text)
    text = re.sub(r"\s[-–—]\s.*(?:remaster|version|edit|mix|live|mono|stereo|bonus|demo|acoustic|radio).*$", " ", text)
    text = re.sub(r"[(\[][^)\]]*(?:remaster|version|edit|mono|stereo|bonus|deluxe)[^)\]]*[)\]]", " ", text)
    text = text.replace("&", " and ")
    return re.sub(r"[\W_]+", " ", text).strip()


def norm_artist(text):
    text = strip_accents(str(text or "")).lower()
    text = re.sub(r"^the\s+", "", text)
    text = text.replace("&", " and ")
    return re.sub(r"[\W_]+", " ", text).strip()


def words(text):
    return set(text.split())


TITLE_COLUMNS = ("Track Name", "Song", "Song Name", "Track", "Title", "Name")


def parse_duration(value, in_ms):
    """Seconds from '3:25', '1:02:03', milliseconds (in_ms, or a large number) or seconds; None if unknown."""
    value = value.strip()
    if not value:
        return None
    try:
        if ":" in value:
            seconds = 0
            for part in value.split(":"):
                seconds = seconds * 60 + int(part)
            return seconds or None
        number = float(value)
    except ValueError:
        return None
    if in_ms or number > 36000:
        number /= 1000
    return number or None


def read_playlist(text):
    """A playlist CSV (Exportify, or any export with a Song/Title column and an Artist column),
    or plain text with one 'Artist - Title' per line.

    Returns a list of dicts: title, artists (list), album, duration (seconds or None).
    """
    text = text.lstrip("﻿").strip()
    if not text:
        return []
    first = text.splitlines()[0]
    first_cells = [h.strip().lower() for h in next(csv.reader([first]), [])]
    if len(first_cells) > 1 and any(name.lower() in first_cells for name in TITLE_COLUMNS):
        rows = list(csv.reader(io.StringIO(text), skipinitialspace=True))
        header = [h.strip().lower() for h in rows[0]]

        def col(*names):
            for name in names:
                if name.lower() in header:
                    return header.index(name.lower())
            return -1

        ti = col(*TITLE_COLUMNS)
        ai = col("Artist Name(s)", "Artist Name", "Artist Names", "Artists", "Artist")
        bi = col("Album Name", "Album")
        di = col("Duration (ms)", "Track Duration (ms)", "Duration")
        in_ms = di >= 0 and "ms" in header[di]
        out = []
        for row in rows[1:]:
            get = lambda i: row[i].strip() if 0 <= i < len(row) else ""  # noqa: E731
            title = get(ti)
            if not title:
                continue
            duration = parse_duration(get(di), in_ms)
            out.append({
                "title": title,
                "artists": [a.strip() for a in re.split(r"\s*[;,]\s*", get(ai)) if a.strip()],
                "album": get(bi),
                "duration": duration,
            })
        return out

    out = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        m = re.match(r"^(.+?)\s+[-–—]\s+(.+)$", line)
        if m:
            out.append({"title": m.group(2).strip(), "artists": [m.group(1).strip()], "album": "", "duration": None})
        else:
            out.append({"title": line, "artists": [], "album": "", "duration": None})
    return out


def search_query(track):
    """A short query Soulseek handles well: first artist + title, without punctuation or feat. credits."""
    artist = norm_artist(track["artists"][0]) if track["artists"] else ""
    return " ".join(part for part in (artist, norm_title(track["title"])) if part)


def split_path(virtual_path):
    parts = re.split(r"[\\/]", virtual_path)
    name = parts[-1]
    stem, _, ext = name.rpartition(".")
    return (stem or name), ext.lower(), parts


def score_result(track, result, options):
    """Score one search result for a playlist entry, or return None if it isn't a match.

    result: dict with path, size, bitrate, duration, sample_rate, bit_depth, free_slot, speed, queue
    options: formats (preferred order), min_mp3_bitrate, duration_tolerance, require_artist
    """
    stem, ext, parts = split_path(result["path"])
    formats = options.get("formats") or PLAYABLE
    if ext not in formats:
        return None

    # RECHO limits: 8–192 kHz, up to 24-bit
    sample_rate, bit_depth = result.get("sample_rate"), result.get("bit_depth")
    if sample_rate and not 8000 <= sample_rate <= 192000:
        return None
    if bit_depth and bit_depth > 24:
        return None
    bitrate = result.get("bitrate")
    if ext == "mp3" and bitrate and bitrate < options.get("min_mp3_bitrate", 0):
        return None

    title_words = words(norm_title(track["title"]))
    if not title_words:
        return None
    file_words = words(norm_title(stem))
    if not title_words <= file_words:
        return None

    path_text = " " + norm_artist(" ".join(parts)) + " "
    artist_ok = any(f" {norm_artist(a)} " in path_text for a in track["artists"] if norm_artist(a))
    if options.get("require_artist", True) and track["artists"] and not artist_ok:
        return None

    wanted = norm_title(track["title"] + " " + track.get("album", "")) + " " + strip_accents(track["title"].lower())
    stem_plain = strip_accents(stem.lower())
    for word in VERSION_WORDS:
        if re.search(rf"\b{re.escape(word)}\b", stem_plain) and word not in wanted:
            return None

    score = 0.0
    duration = result.get("duration")
    if track.get("duration") and duration:
        diff = abs(duration - track["duration"])
        if diff > options.get("duration_tolerance", 5):
            return None
        score += 100 - diff * 10
    score += (len(formats) - formats.index(ext)) * 1000
    if artist_ok:
        score += 150
    if result.get("free_slot"):
        score += 300
    score += min(100, (result.get("speed") or 0) / 100000)
    score -= min(50, result.get("queue") or 0) * 4
    if ext == "mp3" and bitrate:
        score += bitrate / 10
    # Prefer file names that are mostly just the title (fewer extra words)
    score -= max(0, len(file_words - title_words) - 4) * 5
    return score


def pick_best(track, results, options):
    best, best_score = None, None
    for result in results:
        score = score_result(track, result, options)
        if score is not None and (best_score is None or score > best_score):
            best, best_score = result, score
    return best


def safe_folder_name(name):
    name = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", name).strip().rstrip(". ")
    return name[:100] or "Playlist"


def already_have(track, file_names):
    """True if a file in the playlist folder already matches this title (avoids downloading twice)."""
    title_words = words(norm_title(track["title"]))
    if not title_words:
        return False
    for name in file_names:
        stem, ext, _parts = split_path(name)
        if ext in PLAYABLE and title_words <= words(norm_title(stem)):
            return True
    return False
