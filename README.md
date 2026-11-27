# Echo Library

A web app for browsing and organizing the music on a **Snowsky Echo Mini** running the
[GILB](https://github.com/AlanRSV/GILB) (a fork of ReChord) or [RECHO](https://recho.atzkey.workers.dev/) firmware,
or any music folder on your computer.

Pick the firmware under **Player firmware** in the sidebar. It's chosen for you when the folder shows
which one it's for (a `GILB` folder or `GILB.CFG` for GILB, or their names from before the rename, `RECHORD` and `RECHORD.CFG`; `RECHO.CFG` for RECHO). It decides
which formats count as playable, where playlists are saved and which settings file is edited.

Everything runs in your browser using the File System Access API. Music files are read and
changed on your own computer and are never uploaded.

## What it does

- **Albums:** grid of albums built from tags (title, artist, album, track #), with cover art from the files' tags or a `cover.jpg` / `folder.jpg` beside them, search and format filters.
- **Album covers:** on an album's page, **Set cover…** finds the cover online or takes an image you drop, paste or pick.
  - Online, it searches by artist and album on [MusicBrainz](https://musicbrainz.org) and shows the [Cover Art Archive](https://coverartarchive.org)'s covers; click one to use it. Only the names you search for are sent, and only when you press Search.
  - **Find missing covers** (Albums page) does this for every album without a cover at once: it searches each one (about a second apiece, MusicBrainz's limit), ticks the sure matches (same album name and artist), lets you check or swap the rest, and saves only the ones you tick.
  - The image is scaled to 1000 px at most and saved as JPEG: embedded in every FLAC, WAV and MP3 track (replacing their pictures; the audio isn't touched) and/or saved as `cover.jpg` in the album's folder. For GILB the Now Playing cover is remade too.
- **Find lyrics:** on the Albums page (every song) or an album's page, looks up lyrics on [LRCLIB](https://lrclib.net), a free lyrics database, matched by title, artist, album and length. Timed lyrics are preferred (they follow the song in Navidrome and apps like Arpeggi), plain text otherwise. You preview and untick before saving; lyrics are embedded in the FLAC, WAV and MP3 tags (LRC text in `LYRICS` / `USLT`). Songs that already have lyrics are skipped unless you choose to replace them. Only each song's title, artist, album and length are sent.
- **Missing songs:** on the Albums page (every album) or an album's page, compares albums with their tracklists on MusicBrainz (the edition most of your tracks match; on a tie the shorter one, so bonus tracks don't count) and lists the songs you don't have. **Send to Nicotine+** saves them as a CSV in the [Playlist Import](nicotine-plugin/) plugin's watch folder, which it downloads while Nicotine+ runs (or **Download CSV**). Then **Add downloads** finds the finished files in Nicotine+'s download folder (by title, artist and length; FLAC first, other versions skipped), and copies each into its album, tagged and named like the rest. Both folders are remembered; the download folder isn't changed.
- **Library health:** flags files the player can't play (on RECHO: AAC, ALAC, APE, Opus, over 192 kHz or 24-bit; GILB plays all of those), missing tags, duplicates, and folders whose file names sort differently from track numbers.
  - **Naming:** one album split under two names ("X" and "X (Deluxe Edition)"), album names with edition notes, single songs tagged with the Various Artists compilation they came from, albums whose tracks are tagged with different MusicBrainz releases (Navidrome shows each as its own album), albums not in the folder Organize would use, and folders with no music left. Each has a fix: rename the album, check its tags online, open Organize, or delete the folder (after asking).
- **Check tags online:** on an album's page, compares the tags with the matching release on MusicBrainz, found by album name or, for a song from a compilation, by the song (its original album or single). It picks the edition most of the tracks match, shows only what differs (album, album artist, year, track titles, artists, numbers, track and disc counts, and the MusicBrainz release ID, which servers like Navidrome use to keep an album's tracks together), and writes only what you tick. Organize then renames the folders to match. Live, remix and other versions of a song aren't taken as where it first came out.
  - **Check tags online** on the Library health page does this for every album it flagged (or, if you choose, every album), about 4 seconds each: sure matches (same album and artist, nearly every track found) are ticked, the rest are left for you to check or switch to another edition, and each row opens to untick single changes.
- **ReplayGain:** on the Library health page (every album that needs it, or every album again) or an album's page, plays each song through in the browser to measure how loud it sounds (ReplayGain 2.0: EBU R128, -18 LUFS reference, sample peak) and writes `REPLAYGAIN_TRACK_GAIN`, `_TRACK_PEAK`, `_ALBUM_GAIN` and `_ALBUM_PEAK` into the FLAC, WAV and MP3 tags. An album's songs are measured together, so the album gain keeps the levels the artist set; an album with any song missing its tags is measured again whole. GILB uses them (Settings > Playback > ReplayGain), and so do Navidrome and most players. Nothing is sent anywhere; formats the browser can't decode (APE, WavPack, DSD, WMA) are skipped.
- **Tag editor:** edit a single track's tags, or album-wide fields for every track at once (including auto-numbering).
- **Player preview:** a recreation of RECHO’s 320×170 interface, based on the screenshots on the RECHO site: header with volume and battery, on-screen labels for the five buttons, main menu, file browser, now playing, settings, a working 10-band equalizer and a stereo spectrum waterfall. It browses the folder the way RECHO does and plays the real audio. It doesn’t run the firmware, so small details may differ.
- **Organize folders:** rename and move files into a pattern such as `{albumartist}/{album}/{track:02} - {title}`, with a full before/after preview, a downloadable change list, and FAT32/exFAT-safe names. On albums with several discs `{track}` gets the disc in front (`2-01`) so disc 2 plays after disc 1. Afterwards every playlist (beside the music, and GILB's `GILB/` folder, including lists made on the player) is pointed at the new paths; nothing else in those files changes.
- **Playlists:** build playlists by hand: search your music on the left, then drag songs or whole albums into the list on the right (or click **+**). Drag to reorder, Shift or Ctrl-click to move or remove several at once, and undo or redo any change (Ctrl+Z, Ctrl+Y). The playlists already on the player open in the same editor, including the ones made on the player. Lines the app can't follow, such as songs on the SD card, are kept as they are. A bar shows live how close the list is to GILB's limits (2,048 songs, 20 lists including favourites, 299-byte lines, file names under 32 bytes). **Save to player** writes it in one click. RECHO: saved beside the music. GILB: saved in `GILB/` with paths from there (`../Artist/Album/...`); a list from the player keeps its file name. New lists are drafts in the browser until saved. You can also import a Spotify playlist (CSV from [exportify.app](https://exportify.app/)) or paste an `Artist - Title` list: songs that aren't in the folder show as missing, you can download them as a CSV (ready for the Nicotine+ plugin), and they stay in the draft so a later **Rescan** finds them.
- **Now Playing covers (GILB):** GILB shows an album's cover from a 56×56 `cover56.rgb` file in its folder. Organize → **Make missing covers** makes them from the folder's cover image (`cover`/`folder`/`front`/`album` `.jpg`/`.png`) or the tracks' embedded art, in the browser. When Organize moves an album, its cover goes with it; albums that are split up get new ones.
- **Player settings:** view and edit `RECHO.CFG` or `GILB.CFG` when the player's root is opened.
- **Boot splash (GILB):** on Player settings, drop, paste or pick a picture; it's shown as the player will show it (320 × 170, its 16-bit colour), filled (cropped to the screen) or fitted (black bars), and saved as `GILB/SPLASH.RGB`. GILB shows it while it starts; **Remove splash** goes back to its text splash.
- **Themes (GILB):** make a colour theme and see it on three sketches of GILB's screens (a list, Now Playing, a menu with the key bar) in the player's 16-bit colour. **Simple** takes four colours (background, text, accent, selected row) and works out the other 21; **All colours** sets each of the 25. It warns when text would be hard to read. Start from a built-in theme (Classic, Paper, Night, Contrast, Pink, LCD) or one already on the player. **Save to player** writes `GILB/THEMES/<name>.txt`; on the player, Settings › Display › **Refresh themes**, then pick it under Theme. No player? The connect page's **Make a GILB theme** opens the editor alone, and **Download the file** saves it to copy over later.

## Nicotine+ plugin

The [`nicotine-plugin`](nicotine-plugin/) folder has **Playlist Import**, a Nicotine+ plugin that downloads the songs in a playlist CSV. It reads Exportify files and the **Missing songs (CSV)** file from the Playlists page, and only picks formats the Echo Mini can play. See [its README](nicotine-plugin/README.md) to install it.

## Browser support

Chrome or Edge on a desktop computer. Brave needs `brave://flags/#file-system-access-api`
turned on. Firefox and Safari don't support opening folders.

Phones and tablets: the pages fit the screen. Chrome on Android can open folders too, including
the Echo Mini plugged in with a USB-C cable or adapter (untested so far, and slow folders with many
files have been reported). iPhone and iPad browsers can't open folders: there only the theme and
layout maker works (it needs no player: download the file and copy it over later).

## Run locally

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # logic tests
```

## Deploy on Railway

1. Push this repo to GitHub.
2. In Railway: **New → GitHub Repository** and pick it.
3. Railway runs `npm run build`, then `npm start`, which serves `dist/` on `$PORT`.
4. **Settings → Networking → Generate Domain.** HTTPS is required for folder access, and Railway domains provide it.

## Notes

- Test on a **copy** of a music folder first.
- With RECHO, only the internal storage shows up over USB. Use a card reader to organize the microSD card. GILB shows both.
- The Player preview imitates RECHO's screens. For GILB, use its simulator, which runs the real firmware code.
- Moving files can reset RECHO's resume position.

## Credits

- **Firmware:** [RECHO](https://recho.atzkey.workers.dev), the first custom firmware for the Echo
  Mini, by its creator **miauk** (closed source; the Player preview imitates its screens, from the
  screenshots on its site; please support them: <https://ko-fi.com/miauk>), and
  [GILB](https://github.com/AlanRSV/GILB), a fork of ReChord, which learned from RECHO:
  ReChord was started by Bruno Moraga ([brnomt/ReChord](https://github.com/brnomt/ReChord)) and
  written by dragarok ([dragarok/ReChord](https://github.com/dragarok/ReChord)); the 8 GB port, the
  later features and the GILB name are in [AlanRSV/GILB](https://github.com/AlanRSV/GILB).
- **Code:** [music-metadata](https://github.com/Borewit/music-metadata) by Borewit (MIT) reads and
  writes the tags; [Vite](https://vite.dev) (MIT) builds the app; [serve](https://github.com/vercel/serve)
  (MIT) serves it on Railway.
- **Data, fetched only when you ask:** [MusicBrainz](https://musicbrainz.org) (releases, tracklists,
  release IDs), the [Cover Art Archive](https://coverartarchive.org) (covers), [LRCLIB](https://lrclib.net)
  (lyrics). [exportify.app](https://exportify.app/) makes the Spotify playlist CSVs it imports;
  [Nicotine+](https://nicotine-plus.org) downloads the missing songs through the plugin here.
- ReplayGain follows the ReplayGain 2.0 specification and ITU-R BS.1770 / EBU R128 loudness.
- Written with Claude (Anthropic), as the commits' co-author lines say.

## License

MIT: see [LICENSE](LICENSE). The Nicotine+ plugin in [nicotine-plugin/](nicotine-plugin/) is GPL-3.0-or-later
(it runs inside Nicotine+, which is GPL), as its files say. The libraries keep their own licenses
(MIT, listed under Credits).
