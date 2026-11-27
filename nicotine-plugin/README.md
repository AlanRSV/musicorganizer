# Playlist Import for Nicotine+

A Nicotine+ plugin (version 3.3.0 or newer) that downloads the songs in a playlist file. You can use a CSV exported from Spotify with [Exportify](https://exportify.app/) (or another export with Song or Title and Artist columns), the **Missing songs (CSV)** file from Echo Library's Playlists page, or a text file with one `Artist - Title` per line.

For each song it:

1. Searches the network, one song at a time and slowly on purpose, so the server doesn't treat it as flooding.
2. Picks the best result:
   - the title and artist match
   - the length is within a few seconds
   - the format is one the Echo Mini plays with RECHO (FLAC, MP3 or WAV, up to 192 kHz / 24-bit)
   - it skips live, remix, cover and other different versions unless the playlist asks for them
   - it prefers FLAC, users with free upload slots and short queues
3. Queues the download into a folder named after the playlist, inside your Nicotine+ download folder.

Songs already in that folder are skipped. When a playlist finishes, `playlist-import-report.txt` in the folder lists what was queued and what wasn't found.

## Install

1. Copy the `playlist_import` folder into your Nicotine+ plugins folder:
   - **Windows:** `%APPDATA%\nicotine\plugins\`
   - **Linux / macOS:** `~/.local/share/nicotine/plugins/`

   You can also open that folder from **Preferences → Plugins → Add Plugins** in Nicotine+.
2. In **Preferences → Plugins**, turn on **Playlist Import**. Click **Settings** if you want to change the defaults.

## Use

Type the commands in any chat room or private chat box:

| Command | What it does |
| --- | --- |
| `/playlist-import C:\Users\you\Downloads\Road Trip.csv` | Start importing a file. The file name becomes the folder name. |
| `/playlist-status` | Show progress. |
| `/playlist-stop` | Stop. Downloads that are already queued keep going. |

You can also set a **watch folder** in the plugin settings. Any `.csv` or `.txt` saved there is imported automatically and then moved into an `imported` subfolder.

## Settings

| Setting | Default |
| --- | --- |
| Watch folder | off |
| Formats, most preferred first | flac, mp3, wav |
| Lowest MP3 bitrate | 256 kbps |
| Allowed length difference | 5 s |
| Require the artist in the folder or file name | on |
| Seconds to collect results per song | 12 |
| Pause between songs | 3 s |
| Separate folder per playlist | on |

At the defaults, a 100-song playlist takes about 25 minutes to search. The downloads run alongside.

## Echo Library workflow

**Albums with missing songs:**

1. Set a **watch folder** in the plugin settings.
2. In Echo Library, click **Missing songs** (Albums page, or an album's page), tick the songs you want and click **Send to Nicotine+**. The first time, pick the same watch folder. The plugin picks the list up within 30 seconds while Nicotine+ runs, or when it next starts.
3. When the downloads finish, click **Add downloads** in Echo Library and pick Nicotine+'s download folder (the first time). It copies each song into its album, tagged and named like the rest.

**A Spotify playlist:**

1. On the Playlists page, import the Spotify CSV and click **Missing songs (CSV)**.
2. Run `/playlist-import` on that file, or drop it in the watch folder.
3. When the downloads finish, move them into your music folder, then use **Rescan** and **Organize folders** in Echo Library.

## Tests

```bash
python3 -m unittest discover -s tests                      # matching logic
PYTHONPATH=/path/to/nicotine-plus python3 tests/integration_nicotine.py   # inside real Nicotine+
```

The integration test loads the plugin in a real Nicotine+ core (tested with 3.3.10 and the November 2026 development version), injects fake search results and checks what gets queued.
