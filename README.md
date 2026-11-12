# Echo Library

A web app for browsing and organizing the music on a **Snowsky Echo Mini** running the
[RECHO](https://recho.atzkey.workers.dev/) firmware, or any music folder on your computer.

Everything runs in your browser using the File System Access API. Music files are read and
changed on your own computer and are never uploaded.

## What it does

- **Albums:** grid of albums built from tags (title, artist, album, track #), with embedded cover art when files have it, search and format filters.
- **Library health:** flags files RECHO can't play (AAC, ALAC, APE, Opus, over 192 kHz or 24-bit), missing tags, duplicates, and folders whose file names sort differently from track numbers.
- **Tag editor:** edit a single track's tags, or album-wide fields for every track at once (including auto-numbering).
- **Player preview:** a 170×320 stand-in for the Echo Mini screen that browses the folder the way RECHO does (logical name order, folders and files), with the main menu, file browser, now playing, spectrum waterfall and settings. The six buttons work with press and hold, plus keyboard shortcuts, and it plays the real audio. It approximates RECHO's behaviour from its documentation; it doesn't run the firmware.
- **Organize folders:** rename and move files into a pattern such as `{albumartist}/{album}/{track:02} - {title}`, with a full before/after preview, a downloadable change list, and FAT32/exFAT-safe names.
- **Playlists:** import a Spotify playlist (CSV from [exportify.app](https://exportify.app/)) or a pasted `Artist - Title` list, see which songs are already in the folder, download a list of the missing ones, and save an `.m3u` playlist file. Saved playlist files are rewritten automatically after organizing.
- **Player settings:** view and edit `RECHO.CFG` when the player's root is opened.

## Browser support

Chrome or Edge on a desktop computer. Brave needs `brave://flags/#file-system-access-api`
turned on. Firefox and Safari don't support opening folders.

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
- With RECHO, only the internal storage shows up over USB. Use a card reader to organize the microSD card.
- Moving files can reset RECHO's resume position.
