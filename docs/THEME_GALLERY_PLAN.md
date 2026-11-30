# GILB theme gallery: guideline and build plan

Version 3, 2026-11-29. Revised with the user's final answers (section 1). A plan to build on in later
sessions. Nothing here is built yet.

**The name:** the site is **GILB's Land**. GitHub repo names can't hold an apostrophe or a space, so
the repo is **AlanRSV/gilbs-land**, with "GILB's Land" as the site title.

**Where this file lives:** for now in Echo Library (`musicorganizer/docs/`). It moves to
`gilbs-land/docs/PLAN.md` once that repo exists (phase 1), and this copy is deleted then.

The goal: a site where people share GILB themes and layouts, and install them on their player in one
click. A tester asked for something "like flameocean" (ocean-flame-nu.vercel.app). That site patches
stock firmware images. GILB needs none of that: its themes and layouts are small text files on the
player's internal storage. The gallery lists files, previews them, takes uploads and copies files into
the right folder.

## 1. The user's decisions (2026-11-29)

| # | The user | What the plan does |
|---|---|---|
| 1 | "A separate one, so we'd remove themes from Echo Library." | A new repo and site, GILB's Land. The theme and layout editors, previews and writers move there. Echo Library keeps a link (section 4). |
| 2 | "Themes should be free, but uploading more than 2 should require credit in the discord." Confirmed: a cap. | CC0 only, no CC BY. Each person may have 2 uploads; the "Theme maker" role in GILB Testers lifts the cap (section 7.1). |
| 3 | A channel in the Discord should get a post when a theme is uploaded. | Uploads are core. A backend on Railway; each approved upload is posted to #theme-gallery by a webhook (section 7.4). |
| 4 | "The base ones we have on the player right now for reference should be the starters." | The firmware's built-in themes and layouts are exported by a script and shown as starters (section 5). |
| 5 | Fix the 23-byte theme name bug: yes. | Firmware item F1 (section 9). |
| 6 | Select the theme on install "if it doesn't cause any problems with the player". | **Not safe today** for themes; needs firmware item F2. Layouts can be selected safely now (section 8). |
| 7 | The name: "GILB's Land". | Repo AlanRSV/gilbs-land, site title GILB's Land. |
| 8 | Moderation: the user approves every upload before it goes live. | A pending queue with Approve and Reject, on an admin page only the user's Discord id can use, and later as buttons in a private Discord channel (section 7.3). |
| 9 | Layouts move too: "makes more sense for what a theme maker is". | The gallery and uploads cover themes and layouts (section 4.1). |
| 10 | Uploaders must be GILB Testers members. | Sign-in checks membership; non-members get the invite and sign in again (section 7.2). |
| 11 | The cap is 2 uploads in total. | Settled (section 7.1). |
| 12 | Each upload is a bundle: a colour theme plus the layout its maker chose ("Pinkie Pie"). One editor edits both with one live preview; the output is still two files. | Section 5: the bundle, its names, the combined editor, the starters as pairs; install writes both files (6.4). A bundle counts as one upload. |

## 2. Facts from the code (checked 2026-11-29)

### 2.1 Theme files (firmware/theme/theme_store.c, theme_file.c, theme.h)

- **Folders** on the internal storage: `GILB/THEMES/` (Modern) and `GILB/THEMES/RETRO/` (Retro).
- **Extension** `.txt`, any case. Names starting with `.` are skipped (a Mac's `._x.txt`).
- **The name is the file name** without `.txt`. A `name=` line is parsed, then overwritten by it.
- **Name length:** `THEME_NAME_MAX` is 24, so 23 bytes. A longer file name is listed, cut to 23 bytes,
  and then **fails to load**, because the player builds the path from the cut name (F1 fixes this).
- **Built-in names** (case-insensitive) are skipped: Modern Classic, Paper, Night, Contrast, Pink;
  Retro LCD, Amber, Green LCD, Mono. A second file of the same name (case-insensitive) is skipped.
- **How many:** `THEME_MAX` 16 in all for Modern, so **11 files**. `THEME_RETRO_MAX` 10 for Retro, so
  **6 files**. When the list is full the player stops reading the folder; which files are left out
  depends on their order on disk, not on their names.
- **Size:** the player reads the first **1023 bytes**.
- **Lines:** `key=value`. A line starting with `#` or `;` is a comment. `\r` is ignored. Keys are
  case-insensitive. An unknown key or a bad value skips that line only. The last of two same keys wins.
- **Values:** `#RRGGBB` (exactly 7 characters), `0x` hex up to `0xFFFF`, or decimal up to 65535
  (RGB565). `#RRGGBB` is cut to RGB565 by truncation (`r>>3, g>>2, b>>3`).
- **No comments after a value.** `background=#121218 ; dark` is a bad value: the line is skipped.
  (theme_file.c's own header comment shows such comments. That example is wrong.)
- **Modern keys:** the 25 colours `background surface text text_dim accent danger success header_bg
  divider text_off on_accent sel_bg sel_text value keybar_bg key_text key_hold key_press bar_track
  bar_fill badge_bg badge_text hires warn scroll`. Aliases `bg`, `ok`, and also `glass`, `ink`,
  `highlight` (background, text, sel_bg). Also `spacing`, `radius`, `font_id`, unused by today's UI.
  A Modern file starts from Classic.
- **Retro files:** `glass`, `ink`, `highlight` (aliases `background`/`bg`, `text`, `sel_bg`). The player
  works out all 25 colours (`theme_retro_derive`), then applies any other key in the file on top.
  `glass` or `ink` left out: LCD's. `highlight` left out: the ink. A `highlight` that cuts to RGB565
  `0x0001` (about `#000008` to `#07030F`) reads as "not named".
- **The store is in the viz overlay** (`firmware_ap.ld` places `themes_builtin.o`, `theme_store.o`,
  `theme_file.o` in `.ovl_viz`). `theme.c` (the name lists and the current theme) is resident.
- **When the player reads the folders:** both lists at start (`theme_list_both`, before `GILB.CFG`),
  and the current Look's list at Settings › Display › **Refresh themes**. Not after a USB disk session.

### 2.2 Layout files (docs/LAYOUTS.md, firmware/ui/layout.c, layout.h)

- **Folder:** `GILB/LAYOUTS/`, one for both Looks. Each Look picks its own (`layout=`, `retro_layout=`).
- **Extension** exactly `.txt` or `.TXT`. Names starting with `.` are skipped.
- **Name length:** 24 bytes or more (without `.txt`): skipped. So 23 at most.
- **How many:** `LAY_FILES` 8. Sorted case-sensitively.
- **Size:** first 4095 bytes; lines over 159 bytes are cut (`line[160]`).
- **Per section:** `[np]` 32 elements, `[list]` 12, `[header]` 10, other screens 16. Own words
  (`text="..."`): 160 bytes in `[np]`, 48 per other screen. Over the limit: dropped silently.
- **Comments:** `#` at the start, or after a space, not after a `"`.
- **When the player reads them:** the Layout picker reads the folder each time it opens. The file in
  use is parsed again after Refresh themes and after `theme_apply()`.

### 2.3 GILB.CFG and the theme setting (firmware/services/config.c, startup/ap_ui.c)

- Themes are stored **by name**: `theme=<name>` and `retro_theme=<name>`, written only when not the
  first theme (Classic, LCD). Layouts by name: `layout=`, `retro_layout=` (24-byte field), written only
  when not Built-in. The Look: `look=modern|retro`.
- Reading a theme name looks it up in the **name list in memory** (`theme_index_look`). Not found:
  the setting stays at the first theme (Classic or LCD), and the next save writes no `theme=` line, so
  the name is forgotten.
- A layout name is copied as is, with no lookup. A missing file just draws the built-in layout.
- **The player saves GILB.CFG before a USB disk session** (`save_state("usb")`), so the file on the PC
  is current.
- **After the session it reads the file again if it changed** (`config_reload_if_changed`: "the PC's
  edit wins"), then `theme_apply()`. So a PC edit survives.
- **But the theme name lists are not read again after the session.** A theme file copied in that same
  session is not in the list yet. A `theme=` naming it would not be found: the player switches to
  Classic and drops the line at the next save. This is why auto-select needs F2.
- The file is read up to 1023 bytes. Saves are skipped when the text is unchanged (hash).

### 2.4 Firmware compatibility

- Every theme and layout feature above is in release **v2026.11.25** (checked with
  `git merge-base`). Today every entry has `minFirmware: "v2026.11.25"`.
- The player writes no version file the PC could read. F2 adds a marker (section 9).

### 2.5 Echo Library today (what moves)

- Only `src/main.js` imports `src/themes.js`, `src/themepreview.js` and `src/layouts.js`. None of the
  three touch the DOM at load, so Node (the tests, a server) can import them.
- In `src/main.js` the theme part is one block, about lines 2583 to 3700 (`themeEd`,
  `pictureBlock`, `setupPicture`, `themeLookChips`, `renderLayouts`, `setupLayouts`, `renderThemes`,
  `renderRetroThemes`, `setupRetroThemes`, `setupThemes`), plus the `render()` special case for
  `state.view === 'themes'` and the start screen's "Make a GILB theme" button.
- Writing to the player: `showDirectoryPicker`, `ensureWritePermission`, `getDir(root, dir, true)`,
  `writeFileData` (`src/fsops.js`). Offered when a GILB player is open (`state.fw.id === 'rechord'`,
  found by `GILB.CFG` or a `GILB/` folder). Otherwise `downloadText()` (an `<a download>`).
- **Browsers:** Chrome, Edge, Opera on a computer can write. Brave only with
  `brave://flags/#file-system-access-api`. Chrome on Android can open folders (untested with the
  player). Firefox, Safari and every iPhone or iPad browser: download only.
- Tests: `test/themes.test.js` (13) and `test/layouts.test.js` (12) move. The other tests stay.
  `test/layouts.test.js` reads `../../ReChord/firmware/ui/layout_text.c` from the sibling checkout.

### 2.6 Where Echo Library and the player disagree (fixed during the move)

| # | What | Player | Echo Library today |
|---|---|---|---|
| 1 | Comment after a value | line skipped | comment stripped, value used |
| 2 | `glass`, `ink`, `highlight` in a Modern file | applied | ignored |
| 3 | Other keys in a Retro file | applied on top | ignored |
| 4 | Retro `highlight` that cuts to `0x0001` | read as the ink | used as given |
| 5 | 1023-byte limit | bytes | characters |
| 6 | Over-limit layout elements | dropped | dropped (the lint must reject instead) |

## 3. The new repo and site

- **Repo:** a new public repo, **AlanRSV/gilbs-land**. Site title "GILB's Land".
- **Hosting:** one Railway service, like the other two. It serves the built site and the upload API.
  A Railway volume holds the uploads. Railway gives it a `*.up.railway.app` address.
- **Made 2026-11-30:** the repo https://github.com/AlanRSV/gilbs-land (public, MIT, a README only), and
  the Railway project `gilbs-land` (id f77314c4-ea98-4f19-ab60-4f8894ca74a7) with an empty service
  `gilbs-land` (id 812bf596-7b39-4e8c-8338-a4aa82d69428) at https://gilbs-land-production.up.railway.app.
  The repo is not connected to the service yet: connect it once phase 1 has a site to serve. The
  volume is added in phase 5.
- **Stack:** Vite for the browser side (as Echo Library), and a dependency-free Node server (as
  `ReChord/site/server.js`): `node:http`, `node:crypto`, `fetch`. No framework, no database server.

```
gilbs-land/
  index.html, vite.config.js, package.json
  src/
    themes.js         colours, RGB565, derive, parse (player-matching), file text        (moved)
    layouts.js        layout parse, draw, file text                                       (moved)
    themepreview.js   Modern and Retro preview screens                                    (moved)
    builtins.gen.js   generated: the firmware's built-in themes and layouts               (new)
    gallerylint.js    the strict checks, used by browser, server and tests                (new)
    gallery.js        entries, filters, installPlan(), cfgEdit()                          (new)
    player.js         open the player, list, write, delete; download fallback             (moved from fsops/main)
    editor.js         the Modern, Retro and Layout editors                                (moved from main.js)
    main.js, style.css
  server/server.js    static files, Discord sign-in, upload API, webhook posts            (new)
  gallery/starters/   generated starter files and starters.json                           (new)
  scripts/export-builtins.mjs                                                             (new)
  test/               themes, layouts (moved), lint, gallery, server, builtins (new)
  docs/PLAN.md        this file, moved
```

## 4. Moving themes out of Echo Library

### 4.1 What moves, what stays

Moves to the new repo:

- `src/themes.js`, `src/themepreview.js`, `src/layouts.js` and their tests.
- The Modern, Retro and Layout editors, colours from a picture, and their save, download and delete
  code (the main.js block in 2.5).
- The small helpers they use: `getDir`, `writeFileData`, `ensureWritePermission`, `downloadText`,
  the GILB-player check. Copied, since Echo Library keeps using its own for music.

Stays in Echo Library: everything else (library, covers, tags, playlists, Nicotine+, the player
clock, the boot picture). Plus:

- a card on the start screen and a nav entry: "Themes and layouts are now at GILB's Land", linking
  the new site;
- the GILB download site (`ReChord/site`) links the new site too.

**Layouts move too (the user agreed).** Why:

- The layout editor draws with theme colours (`drawLayout(canvas, els, colors)`) and offers the theme
  picker; split apart, one app would need the other's code.
- Layouts are shared and installed the same way, into the same kind of folder, with the same limits.
- Users look for "how my player looks" in one place.
- Echo Library becomes only about music, which is what its name says.

The boot picture (`splash.js`) stays in Echo Library: it is a player setting, not a shareable theme.

### 4.2 One copy of the shared code

- After the move the theme modules exist **only in the new repo**. Echo Library deletes its copies,
  so nothing is kept in two places.
- Inside the new repo, the browser, the server and the tests import the same files. The upload check
  on the server is `gallerylint.js`, the same module the editor runs before upload.
- The built-in themes are generated from the firmware (`builtins.gen.js`, section 5), so the hand-made
  copy in `themes.js` (`BUILTINS`, `RETRO_BUILTINS`) goes away.
- The firmware checks stay as today: tests read the sibling `../ReChord` checkout and skip when it is
  missing (Railway has none).
- While the move is in progress (phases 1 and 2) Echo Library's theme code is **frozen**: bug fixes
  only, made in the new repo first.
- Optional: keep the files' history with `git filter-repo --path src/themes.js --path ...` into the new
  repo. Not needed; a note in the first commit naming Echo Library's last commit is enough.

### 4.3 The order

1. New repo, with the files moved and the 2.6 mismatches fixed. Echo Library untouched.
2. The new site deployed and at **parity**: every feature of Echo Library's Themes page works there
   (checklist in phase 1).
3. The user tries it on the player and says it works.
4. Only then, Echo Library: the Themes page becomes the link card, the code and two tests are removed.
5. Docs that name Echo Library for themes or layouts are updated (GILB README, `docs/LAYOUTS.md`,
   `handoff.md`; the firmware's comments can wait).

At no step does Echo Library lose a feature before the new site has it.

## 5. Bundles: a theme and its layout

The user (2026-11-29): each upload is **a bundle**, a colour theme plus the layout its maker chose. For
example "Pinkie Pie" holds the Pinkie Pie colours and the layout that goes with them. On the player
they stay two files, as the firmware expects.

### 5.1 What the firmware allows (checked)

- **A Look has one theme list and one layout setting each.** Modern: `GILB/THEMES/` and `layout=`.
  Retro: `GILB/THEMES/RETRO/` and `retro_layout=` (`g_cfg.layout[2]`, `config.c`). So layouts do apply
  to Retro, and each Look remembers its own.
- **Layouts share one folder** (`GILB/LAYOUTS/`) for both Looks. Any layout file can be picked under
  either Look; a layout made for Retro (pixel font, `panel` colour) looks wrong under Modern.
- **So a bundle has one Look:** `modern` or `retro`. Its theme goes to that Look's theme folder; its
  layout goes to `GILB/LAYOUTS/` and is selected as that Look's layout.

### 5.2 Names

- **One name per bundle**, used for both files: `<Name>.txt` in the theme folder and `<Name>.txt` in
  `GILB/LAYOUTS/`. The two folders are apart, so the same file name is fine, and a maker sees the
  same name in Settings › Display › Theme and › Layout.
- The name: letters, digits, space, `-`, `_`; 23 bytes at most (both `THEME_NAME_MAX - 1` and
  `LAY_NAME - 1`); ASCII; trimmed.
- **Unique across all bundles, Modern and Retro together** (case-insensitive), because layouts of both
  Looks share one folder. A Modern "Dusk" and a Retro "Dusk" would overwrite each other's layout.
- Not a built-in theme name of either Look (Classic, Paper, Night, Contrast, Pink, LCD, Amber,
  Green LCD, Mono), and not `Built-in` (the Layout picker's first entry). Case-insensitive.
- Checked by `gallerylint` (`lintBundle`) in the editor and on the server, against starters, built-ins,
  pending and live bundles.

### 5.3 May a bundle leave out its layout? Yes

Recommended: **a bundle always has a theme; its layout may be "Built-in"** (the Look's own layout, no
file). Why:

- Many makers change only colours. Forcing a layout file would make them copy the built-in one.
- The player lists only **8 layout files**. Copies of the built-in would fill that fast for nothing.
- "The layout its creator chose" can be the built-in one; the bundle still names it.
- Installing such a bundle can still switch the Look back to Built-in (6.4), so the maker's choice is
  kept.

The other way round (a layout with a built-in theme) is allowed too, for layout makers: the theme part
may name a built-in theme of the bundle's Look (`"builtin": "Classic"`), no file. A bundle needs at
least one file of its own. Not left to the user: it follows from the folder limits and the user's
definition.

### 5.4 Starters: the firmware's built-ins, paired

- `scripts/export-builtins.mjs [--firmware ../ReChord]` reads:
  - `firmware/theme/themes_builtin.c`: the five Modern tables (each field's RGB565 value and its
    `/* RRGGBB */` comment) and the four Retro rows (`{ "LCD", 0xC69C, 0x218F, 0x218F }` and comment);
  - `firmware/ui/layout_text.c`: the Modern and Retro built-in layouts (as `test/layouts.test.js` does).
- It checks each `#RRGGBB` comment cuts to its RGB565 value (`to565`). A mismatch stops the script.
  Where a Retro comment has no highlight, the highlight is the ink's.
- It writes `src/builtins.gen.js` (`BUILTINS`, `RETRO_BUILTINS`, `BUILTIN_LAYOUTS`, for the editor and
  previews), the starter files in `gallery/starters/`, and `gallery/starters/starters.json`.
- **Pairing:** each built-in theme with its Look's built-in layout, as the player shows them. Nine
  starter bundles:
  - Modern: Classic, Paper, Night, Contrast, Pink, each with the Modern built-in layout;
  - Retro: LCD, Amber, Green LCD, Mono, each with the Retro built-in layout.
- Both parts are built-ins, so a starter installs nothing (the player has them already, and a file
  with a built-in name is skipped). A starter card has **Remix** (opens the editor with both parts,
  named "Classic copy") and **View files**.
- `test/builtins.test.js`: when `../ReChord` exists, runs the export in memory and fails if the
  committed files differ. Run `npm test` after a firmware theme or layout change.

### 5.5 The combined editor

One screen replaces the Modern, Retro and Layouts editors (phase 3; until then the three moved editors
stay as they are, for parity).

- **Top:** the bundle's name (with the 5.2 checks live), the Look (Modern or Retro), "Start from"
  (a starter, a gallery bundle, or a bundle on the player: a theme file and a layout file of the same
  name).
- **Left, one live preview:** the layout drawn in the theme's colours, using `layouts.js`'s drawers
  (`drawLayout`, `drawList`, `drawScreen`), which already take a colour set. Retro colours come from
  `retroDerive`. Screen tabs: Now Playing, Lists, Header, Question, Slider, Info, Lyrics, Up Next,
  Spectrum, EQ, Name entry. Elements are dragged and resized on this canvas, as in today's layout
  editor.
- **Right, two tabs:**
  - **Colours:** today's theme editor for the Look (Modern: Simple / All colours, 25 swatches; Retro:
    glass, ink, highlight), colours from a picture, the readability notes. Each change redraws the
    preview.
  - **Layout:** "Built-in" or "Own layout"; today's layout editor's element list and settings for the
    screen shown, Add element, limits shown per section.
- `themepreview.js`'s screens stay as a "Colour check" view (they show every colour role, including
  ones the layout may not use).
- **State:** one object, `{ name, look, theme: { colors | base | builtin }, layout: { sections |
  builtin } }`, kept in `localStorage` as a draft.
- **Output:** two texts, from today's functions: `themeFileText` or `retroFileText`, and
  `layoutFileText`. Buttons: Save to player (both files, 6.4), Download (two files), Upload (section 7).

## 6. The gallery

### 6.1 Where bundles come from

- Starters: bundled into the site at build time (`import.meta.glob('../gallery/starters/**/*.txt', {
  query: '?raw', import: 'default', eager: true })` and `starters.json`).
- Uploads: `GET /api/bundles` from the site's own server. Same origin, so no CORS. No GitHub at run
  time, so a GitHub outage (the account was hidden for ten hours on 2026-11-28) does not touch it.

### 6.2 A bundle's manifest entry

```json
{
  "id": "k3x9q2",
  "name": "Pinkie Pie",
  "look": "modern",
  "theme": { "file": "k3x9q2.theme.txt", "sha256": "...", "size": 512 },
  "layout": { "file": "k3x9q2.layout.txt", "sha256": "...", "size": 1840 },
  "about": "Bright pink with a big cover and a bold title.",
  "author": { "discordId": "123456789012345678", "name": "Nya" },
  "license": "CC0-1.0",
  "version": 2,
  "added": "2026-12-01T10:00:00Z",
  "updated": "2026-12-03T18:20:00Z",
  "minFirmware": "v2026.11.25",
  "tags": ["pink"],
  "status": "live"
}
```

A theme-only bundle has `"layout": { "builtin": true }`; a layout bundle with a built-in theme has
`"theme": { "builtin": "Classic" }`.

| Field | Rule |
|---|---|
| `id` | made by the server, 6 to 10 characters, never changes |
| `name` | 5.2. Both files are installed as `<name>.txt` |
| `look` | `modern` or `retro`: the theme's folder and which Look's layout setting is set |
| `theme`, `layout` | a stored file (`file`, `sha256`, `size`), or a built-in. At least one is a file |
| `about` | 140 characters at most, plain text |
| `author` | Discord id and the display name at upload time |
| `license` | always `CC0-1.0` |
| `version` | +1 on each approved new version (either file or both) |
| `minFirmware` | a GILB release tag; today `v2026.11.25` |
| `status` | `pending` (waiting for the user's approval), `live`, `rejected` (with `reason`), `removed` (taken down after approval), `deleted` (by its owner). Only `live` bundles are listed. A new version of a live bundle waits as `pendingVersion` while the live one stays up |

Starters use the same shape with `starter: true`, author "GILB", both parts `builtin`.

### 6.3 The UI

- **List:** one card per bundle, previewed **with its own layout in its own colours** (the Now Playing
  screen through `drawLayout`, drawn when scrolled into view). Name, author, a Modern/Retro badge,
  "Own layout" or "Built-in layout", "Starter" for built-ins. Filters: Look, Light or Dark (from
  `isDark(background)`), Own layout, Starters or Uploads. Search over name, author, tags. Sort newest
  or by name.
- **Detail:** the same screen tabs as the editor's preview, the "Colour check" screens, readability
  notes, both file texts, author, version, date, minimum firmware. Buttons: Add to player, Download
  (both files), Remix (opens the combined editor), Report.
- "On your player" and "Update" badges when a player is open (both files there with the same or other
  bytes).
- Deep links `?b=<id>`, read once at start. The Discord posts use them.

### 6.4 Add to player

Shown when a GILB player is open and the browser can write. Otherwise Download, with the reason.

1. `ensureWritePermission`.
2. The folders: the theme's (`GILB/THEMES` or `GILB/THEMES/RETRO`) and `GILB/LAYOUTS`.
3. Decide for **both files before writing either** (`installPlan(bundle, filesOnPlayer)`, pure and
   tested):
   - same name, same bytes: nothing to write for that file;
   - same name, other bytes: one question, "Replace your copy of <name>?" (both files);
   - either folder full (11 Modern themes, 6 Retro, 8 layouts): say which, list its files with Delete
     buttons, write nothing until there is room. No half-installed bundles.
4. Write the theme file, then the layout file, unchanged.
5. **Select the layout now** (safe today, 8.1): set `layout=<name>` (Modern) or `retro_layout=<name>`
   (Retro) in `GILB.CFG`. A bundle with the built-in layout removes that line (the Look's Built-in).
   A checkbox "Use its layout" (on by default) lets the user keep their current layout.
6. **Select the theme once F2 is on the player** (8.2): `theme=` or `retro_theme=`. Before F2, show
   the steps (8.3).
7. Say what to do on the player.

Download fallback: two files, `<Name>.txt` each, with "copy the theme to `<theme folder>` and the
layout to `GILB/LAYOUTS`, eject, then <steps>" (the same name in two folders, so the page says which is
which; the downloads are named `<Name> (theme).txt` and `<Name> (layout).txt` and the steps say to
rename them). On a phone: "save them, then copy them to the player from a computer".

## 7. Uploads

### 7.1 Who can upload

- Uploading needs **Sign in with Discord** and **membership of GILB Testers**. Browsing, downloading
  and installing need nothing.
- Each person may have **2 uploads**. The **"Theme maker"** role in GILB Testers, given by the user by
  hand, lifts the cap.
- **2 uploads in total** (the user, settled). An upload is a bundle (section 5): its theme and its
  layout count as **one**.
- **Counted:** the owner's bundles that are `pending` or `live`. Rejected, removed and deleted ones
  don't count. A new version of a bundle (either file or both) doesn't count. Deleting one frees a slot.
- **When the role is removed later**, or the person leaves GILB Testers:
  - their live bundles stay up (they are CC0 and were approved);
  - they can't upload new ones while they have 2 or more counted bundles;
  - new versions of their own bundles: allowed while they are a member (each still needs approval);
    not allowed once they have left.
  - Roles are checked at each upload, never only at sign-in, so a change applies at once (7.2).
- Everything is CC0. The form has one required box: "I made this (or remixed a CC0 bundle) and give it
  away under CC0 1.0."

### 7.2 Sign-in, membership and the role check

**Sign-in: Discord OAuth2 on the site** (not a slash command: makers edit and preview on the site and
see the lint's messages before they upload; a `/upload` command stays a later option, phase 8).

- A new Discord application **"GILB's Land"** (not GILB Bot). Its client id and secret are Railway
  variables. Redirect: `https://<site>/auth/discord/callback`. OAuth `state` checked against a cookie.
- Scopes: **`identify`** (the user id and name) and **`guilds.members.read`**.
- `guilds.members.read` lets the server call **`GET /users/@me/guilds/{GUILD_ID}/member`** with the
  user's own access token. It returns that user's member object in GILB Testers, including `roles`
  (an array of role ids), or **404 when they are not a member**. The server compares `roles` with
  `THEME_MAKER_ROLE_ID`.
- The other way, **asking a bot**: the application gets a bot user, invited to GILB Testers with no
  permissions, and the server calls **`GET /guilds/{GUILD_ID}/members/{USER_ID}`** with the bot token.
  Same answer (roles, or 404). That call needs no gateway connection and no privileged intent; only
  listing all members would.

| | User token (`guilds.members.read`) | Bot token |
|---|---|---|
| Needs | nothing beyond the OAuth app | a bot user in GILB Testers, its token on the server |
| Checks later | only while the user's token is valid (7 days; the refresh token renews it) | at any time, for anyone |
| Also enables | nothing | the private channel's Approve and Reject buttons (7.3), posting as the app |

**Recommended:** start with the user token (phase 5: less to set up, no bot in the server). The
server keeps the access and refresh tokens in the session store on the volume, and calls the member
endpoint again **at each upload and each new version**, so a removed role or a member who left is
seen at once. When the private-channel buttons come (phase 5b), the bot is added anyway; then switch
the check to the bot token and stop storing user tokens.

**Not a member** (the member call answers 404):

- After sign-in the site shows: "Uploading is for members of GILB Testers, the GILB Discord. Join here:
  https://discord.gg/v25caFa5RT. Then come back and sign in again."
- A **Sign in again** button. (The membership is read at sign-in and at upload, so signing in again
  after joining is enough.)
- Browsing, downloading and installing keep working, signed in or not.
- Joining runs the server's onboarding question ("Which Echo Mini do you have?"), so new makers end
  up with a board role like everyone else.

### 7.3 The server and the approval queue

Endpoints (JSON, same origin):

| | |
|---|---|
| `GET /api/bundles` | live bundles (starters are built into the site) |
| `GET /api/bundles/:id/theme`, `/layout` | the live files, `text/plain` |
| `GET /auth/discord`, `/auth/discord/callback`, `POST /auth/logout` | sign-in |
| `GET /api/me` | the user, member or not, the role, their counted bundles, whether they may upload |
| `GET /api/my` | the user's own bundles with their status and any reject reason |
| `POST /api/uploads` | `{ look, name, about, tags, theme: { text } or { builtin }, layout: { text } or { builtin }, cc0: true, preview? }`: one bundle, becomes `pending` |
| `PUT /api/uploads/:id` | a new version (owner only): becomes `pendingVersion` |
| `DELETE /api/uploads/:id` | owner (any status), or the admin |
| `POST /api/report/:id` | anyone; a private notice to the user |
| `GET /admin`, `POST /admin/approve/:id`, `POST /admin/reject/:id`, `POST /admin/remove/:id` | the admin page and its actions |
| `POST /discord/interactions` | phase 5b: the private channel's buttons |

On upload, in order:

1. Signed in; Origin header is the site; body under 16 KB.
2. Rate limits (7.5).
3. Member of GILB Testers, and the cap (7.1): the member endpoint, called now (7.2).
4. `lintBundle`: `lintTheme` on the theme text (by look), `lintLayout` on the layout text, the name rules (5.2), at least one own file. Any error: refused, with the messages.
5. Name free across all bundles, Modern and Retro (built-ins, `Built-in`, starters, live and pending bundles, case-insensitive).
6. Words check on name and about (a short blocklist file in the repo).
7. Store as `pending`; send the private notice (7.4). The maker sees "Waiting for approval".

**The approval queue:**

- **Admin page** (`/admin`), phase 4: only the Discord id in `ADMIN_ID` (the user's) may open it or
  call its actions; anyone else gets 404. It lists pending uploads and new versions oldest first, each
  with every preview screen, the lint's warnings, both file texts, the preview with its own layout, the maker and their other bundles.
  Buttons: **Approve**, **Reject** (with a reason from a short list or typed), and for live bundles
  **Remove**.
- **Discord buttons** (phase 5b, optional): the private notice carries Approve and Reject buttons.
  This needs the application's bot user (posting with components) and an Interactions Endpoint URL
  (`/discord/interactions`, Ed25519 signature checked with `node:crypto`). A click is accepted only from
  `ADMIN_ID`. Reject opens a short text box (a modal) for the reason. No always-on process: Discord
  calls the server over HTTPS.
- **Approve:** status `live` (or the pending version replaces the live files, `version` +1), listed at
  once, posted to #theme-gallery (7.4).
- **Reject:** status `rejected` with the reason. The maker sees it on their page; the slot is free.
- **Remove** (after approval, for example after a report): status `removed`; the post in
  #theme-gallery is deleted through the webhook (`DELETE /webhooks/{id}/{token}/messages/{message_id}`;
  the server keeps the message id).
- Pending uploads wait without a time limit. The private notice says how many are waiting.
- Every action is logged to `/data/log.jsonl` (who, what, when).

**Storage:** a Railway volume mounted at `/data`.

- `/data/bundles/<id>.json` (the manifest entry), `/data/files/<id>.theme.txt` and `<id>.layout.txt` (the live files),
  `<id>.next.theme.txt` and `<id>.next.layout.txt` (a pending version), `/data/previews/<id>.png`. Each write goes to a
  temporary file, then a rename, so a crash never leaves half a file.
- `/data/sessions/` for sign-in sessions (with the user tokens, phase 5 only).
- The server loads every bundle into memory at start (each under 5 KB).
- Backups: Railway's volume backups if the plan has them, plus `GET /admin/export` (one JSON file of
  everything) that the user saves now and then.
- Privacy: only the Discord id and display name are kept (and the tokens, until the bot check). A short
  privacy note on the site. "Delete my uploads" on the user's page.

### 7.4 Posting to Discord

- **Public post, only after approval:** a webhook on **#theme-gallery** (`DISCORD_WEBHOOK_URL`). An
  embed with the name, "by <@discordId>", Modern/Retro, "own layout" or "built-in layout", the about line, a link
  `?b=<id>`, the embed colour from the theme's accent or glass, and the preview picture. Approved new
  versions post "updated". `?wait=true` returns the message id, kept for Remove.
- **Private notice when something is pending:** a second webhook on a private channel only the user can
  see, for example **#gallery-queue** (`DISCORD_QUEUE_WEBHOOK_URL`). "New upload waiting: <name> by
  <@id> (3 waiting)", with the preview and a link to `/admin`. Reports go there too. In phase 5b the
  bot posts it instead, with the Approve and Reject buttons.
- Preview picture: the browser renders the Now Playing canvas at upload (`toBlob`, PNG under 60 KB) and
  sends it with the upload. The server checks the PNG signature and size. No canvas on the server.
- **Why not GILB Bot:** it is driven by a Claude Code plugin session on the user's PC, so it is only
  online while that session runs. Posts would be lost or late, and an automatic job would depend on a
  chat session. Webhooks need no process and no hosting; the phase-4b buttons use HTTP interactions,
  so they don't need an always-on bot either.

### 7.5 Abuse limits

- Membership of GILB Testers and the cap (7.1): the main limits.
- Per account: 5 uploads or versions an hour; 20 a day.
- Per IP: 30 API writes an hour; 20 sign-ins an hour.
- Discord accounts younger than 7 days can't upload (the id's timestamp).
- Sizes: theme files 1023 bytes, layouts 4095, the body 16 KB, the preview PNG 60 KB.
- Text: name per the file rules; about 140 characters, no links; tags 5 at most, 20 characters each.
- Nothing goes public without the user's approval, so abuse can only fill the queue; the cap keeps it
  to 2 per member.
- All limits are environment variables, so they change without a deploy.

## 8. Installing also selects the theme

### 8.1 Is it safe?

- **Layouts: yes, today.** `layout=` (or `retro_layout=`) is a plain name. After the USB session the
  player reads the edited `GILB.CFG`, parses the named file, and draws it. A missing file draws the
  built-in layout.
- **Themes: not yet.** The edit survives (2.3), but the theme name lists are not read again after a
  USB session. So `theme=` naming a file copied in that session is not found: the player switches to
  Classic (or LCD) and forgets the line at its next save. Firmware item F2 fixes that.
- **Themes already on the player:** safe only if the file was there at the player's last start or
  Refresh themes, which the site can't know. So no.

### 8.2 How, once it is safe

The site edits `GILB.CFG` itself (`cfgEdit(text, key, value)`, pure and tested):

1. Only when the firmware has F2: `GILB.CFG`'s first line is F2's marker (section 9). Without it,
   use the fallback (8.3) for themes. Layouts don't need the marker.
2. Read `GILB.CFG`. Change or add only that one line: `theme=<name>` (Modern), `retro_theme=<name>`
   (Retro), `layout=<name>` or `retro_layout=<name>` (by the bundle's look). Keep every other line,
   its order and line ends.
3. Refuse if the result is over 1023 bytes (the player would cut it), or the name over 23 bytes.
4. Don't change `look=`. Installing a Retro theme sets `retro_theme=` and says "shows when Look is
   Retro". (An option "Switch the player to Retro" can come later.)
5. If the folder was full, don't select (the file may not be listed).
6. Write the bundle's files first, then `GILB.CFG` (one edit for both lines: the layout's and the
   theme's).
7. Tell the user: "Eject the player. It switches to <name> by itself."

### 8.3 The fallback (themes, until F2)

- Write the file only. Show the steps: "Eject. With Look on Modern (or Retro for a Retro theme):
  Settings › Display › Refresh themes, then Settings › Display › Theme, pick <name>." Or "restart the
  player, then Theme".
- Layouts are selected already, so their message is just "Eject. It shows <name>."

## 9. Firmware items (GILB repo)

| | F1: the 23-byte theme name | F2: theme lists after a USB session, and a marker |
|---|---|---|
| Change | `theme_store.c` `found()`: skip a file whose name (without `.txt`) is 24 bytes or more, as `layout.c` does, instead of cutting it | After a USB disk session that wrote something (`wr`), read both theme lists again before `config_reload_if_changed()` in `startup/ap_ui.c`; a small `theme_relist()` in `theme.c` (sets both counts to -1, calls `theme_list_both()`). Only if the scan works (the overlay could be had); else keep the old lists. Marker: `GILB.CFG`'s first line becomes `# GILB settings 2: key=value` |
| Where | the viz overlay (`theme_store.o` is in `.ovl_viz`; about 3.1 KB free). No resident cost | resident code (`theme.c`, `ap_ui.c`, `config.c`'s text): about 30 to 50 bytes |
| Core A | none | the 8 GB + Programs build has about 4 B above the 3072 B floor, so F2 **must wait for the core A cleanup batch** (about 2.1 KB, `build/reports/CORE_MEMORY_STUDY.md`). The 512 MB build has room |
| Risk | low. A long-named file never loaded; now it is not listed | low to medium: a directory scan at every session end with writes; the overlay window must be free then (it is: the session's own code is done). A failed scan must not empty the lists |
| Bonus | | Refresh themes is no longer needed after copying themes over USB |
| Test | simulator: `mcopy` a 24-character and a 23-character file into `GILB/THEMES/`; the first is not listed, the second loads. `make host-tests` theme test | simulator (`--script`): copy a theme in a USB session, set `theme=` in `GILB.CFG`, end the session: the theme shows, and `GILB.CFG` keeps the line after a save. Then on the player |
| Size | S | S (code), after the cleanup batch |

Also fix the misleading example in `theme_file.c`'s header comment (comment only, no code size).

## 10. Guideline for theme makers

This becomes the site's "How to share" page. The editor follows every rule; the rules matter for
hand-made files.

### 10.1 File rules

A bundle: one name, one Look, a theme and a layout (either may be a built-in, not both; section 5).

- The bundle's name is both files' name on the player: letters, digits, spaces, `-`, `_`; 23
  characters at most; each file `<Name>.txt`.
- Not a built-in theme name, in any capitals (Modern: Classic, Paper, Night, Contrast, Pink; Retro:
  LCD, Amber, Green LCD, Mono), not `Built-in`, and not a name another bundle has (Modern or Retro).
- Comments on their own line, starting with `#`. Never after a value.
- Plain text, UTF-8 without a byte-order mark, ASCII outside comments.

Modern themes: all 25 colour keys, each once, as `#RRGGBB`; no aliases, no `name=`, `spacing`,
`radius` or `font_id`; 1023 bytes at most; text and accent differ from the background, danger differs
from success (as RGB565).

Retro themes: `glass`, `ink`, `highlight`, each once, as `#RRGGBB`, nothing else (the preview can't show
more yet); glass and ink differ; highlight not `0x0001` in RGB565; 1023 bytes at most.

Layouts: only the sections in docs/LAYOUTS.md; every line inside a section understood by the player;
within the limits (2.2); made for the bundle's Look, and readable in the bundle's own colours.

### 10.2 Uploading

1. Join GILB Testers if you haven't: https://discord.gg/v25caFa5RT
2. Make or remix a bundle in the editor: its colours and its layout, side by side, in one preview.
   Keep the built-in layout if you only changed colours.
3. Press **Upload**, sign in with Discord, add one sentence and tags, tick the CC0 box.
4. Fix anything the check lists.
5. It waits for approval. Once approved it is listed and posted to #theme-gallery. If it is
   rejected, your page says why, and you can upload a fixed one.
6. Two uploads each (a bundle is one upload), waiting ones included. For more, ask for the Theme maker
   role in GILB Testers.

### 10.3 Licence

- **CC0 1.0 only.** Free for anyone to use, change and share, no credit needed. The gallery still
  shows the maker's name.
- Remixing a gallery entry is fine (it is CC0); saying so in the about line is polite.
- The site's code: MIT, like Echo Library.

### 10.4 Approval checklist (the user, for each pending upload)

1. The previews read well; nothing invisible or clashing.
2. Not a near-copy of a starter or another bundle (the lint warns on near-copies).
3. Name and about are decent, no brand names, no personal attacks.
4. Layouts: tried on the simulator or a player when in doubt.
5. Approve, or Reject with a short reason the maker can act on.

## 11. Validation

- `src/gallerylint.js`: `lintTheme(text, look, fileName)` and `lintLayout(text, fileName)` return
  `{ errors, warnings, colors }`. Errors are 10.1's rules, by bytes (`TextEncoder`), with line
  numbers. Warnings: readability (`readability`, `retroReadability`) and near-copies. Layout lines go
  through `parseLine`; a `null` inside a section is an error; element counts and own words checked.
  Strict on purpose: a file that passes reads the same on the player and in the previews, even where
  the two parsers differ.
- `lintBundle(bundle)`: the name rules (5.2, against a list of taken names), at least one own file,
  then `lintTheme` and `lintLayout` on its files. Warnings also for the layout's text in the bundle's
  own colours (`text` on `background`, `sel_text` on `sel_bg`, `panel` in Retro).
- Used by the editor (before Upload), the server (on upload) and the tests.
- `test/lint.test.js`: one failing file per rule (inline comment, 24-character name, missing key,
  duplicate key, alias, `0x0001` highlight, 1024 bytes, unknown layout line, 33 `[np]` elements,
  49 bytes of own words in `[lyrics]`), and every starter passes.
- `test/gallery.test.js`: `installPlan` and `cfgEdit` cases (same file, other file, full folder,
  CRLF config, line missing, line present, over 1023 bytes; a bundle with one folder full writes
  nothing; a built-in layout removes the `layout=` line; Modern sets `layout=`, Retro `retro_layout=`).
- `test/server.test.js`: the upload path with a fake Discord: not a member (404), the cap of 2 with
  pending counted, the role, the role removed, lint refusals, rate limits, `/admin` refused for other
  ids, approve (public webhook called), reject (slot freed), remove (post deleted).
- Optional parity with the C parser: `tools/theme_dump.c` in the GILB repo (links `theme_file.c`,
  `themes_builtin.c`, `theme_store.c`, with `services/fs_host.c` or stubs) prints the 25 RGB565 values
  for a file; a WSL script compares them with the JS reading on the starters and the lint's test files.
  Run by hand before releases.

## 12. Phases

S under half a day, M about a day, L two days or more. Phases 0 and 1 can run side by side; the rest
go in order, except 6, which waits on the firmware's core A cleanup batch.

### Phase 0: firmware F1 (S)

- F1 (section 9), in the next firmware fix batch (tested in the simulator first, the image built when
  the user says the batch is done).
- **Done when:** the simulator test in section 9 passes; `build/cfw/ap_size.txt` shows core A unchanged;
  the user confirms on the player with the next build.

### Phase 1: GILB's Land at parity (L)

- The user creates AlanRSV/gilbs-land and a Railway service (or says go). Move the files (4.1), fix
  2.6, split `main.js`'s block into `editor.js` and `player.js`, generate `builtins.gen.js` and the
  starters (section 5), move this plan to `docs/PLAN.md`. Site title "GILB's Land".
- **Done when**, on the new site in Chrome: Modern, Retro and Layout editors; colours from a picture;
  readability notes; save to the player, download, delete from the player, the "on the player" list;
  works without a player; fits a 375 px phone screen; Firefox offers download only. The moved tests and
  the new lint and builtins tests pass. The user tries a theme, a Retro theme and a layout on the player
  and says they work.

### Phase 2: Echo Library hands off (S)

- Only after phase 1's "done". Replace the Themes page and the start screen button with the link card
  to GILB's Land; delete `themes.js`, `themepreview.js`, `layouts.js`, the main.js block and the two
  tests; link from `ReChord/site`; update the docs that point to Echo Library for themes and layouts.
- **Done when:** Echo Library builds, its remaining tests pass, no import of the deleted files is left,
  the link opens GILB's Land, and nothing else in Echo Library changed.

### Phase 3: the combined bundle editor (L)

- 5.5: one screen with the name, the Look, Start from, one live preview (the layout in the theme's
  colours, every screen tab, drag and resize), the Colours and Layout tabs, the Colour check view, the
  draft in `localStorage`. `lintBundle` (11). Save to player and Download write both files (6.4 steps 1
  to 5: both files, then the layout selected). Then the three separate editors are removed.
- **Done when:** a bundle made from the Classic starter, with new colours and a moved title, previews
  on every screen as changes are made; a colours-only bundle saves one file and keeps Built-in; Save to
  player writes `<Name>.txt` to the theme folder and to `GILB/LAYOUTS`, and after eject the player
  shows the layout without touching it, and the theme after the stated steps; a Retro bundle does the
  same with `retro_layout=`; a taken or built-in name is refused; everything the separate editors did
  still works (colours from a picture, open from the player, delete from the player).

### Phase 4: the gallery with starter bundles (M)

- The nine starter bundles (5.4), the list with one card per bundle in its own layout, filters,
  detail, Remix into the combined editor, Download, Add to player with `installPlan` (6.4). The API
  answers an empty list of uploads.
- **Done when:** every starter previews with its Look's built-in layout and remixes; a remixed bundle
  installs on the player (both files, layout selected); a full layout or theme folder writes nothing
  and says which; Download gives two clearly named files.

### Phase 5: uploads with approval (L)

- The "GILB's Land" Discord application; sign-in with `identify` and `guilds.members.read`; the member
  check and the not-a-member path (7.2); the upload API for bundles with `lintBundle`, the cap of 2
  bundles (pending and live), the role, rate limits; storage on the volume; the admin page with
  Approve, Reject and Remove, open only to `ADMIN_ID`; the private notice to #gallery-queue and the
  public post to #theme-gallery after approval (webhooks); Report; "my uploads" with status, reasons,
  new versions and delete.
- The user makes #theme-gallery (public, read-only for members is fine: only the webhook posts),
  #gallery-queue (private), the "Theme maker" role, and pastes the webhook URLs, the role id, the guild
  id and their own Discord id into Railway.
- **Done when**, with a test account:
  - not a member: sees the invite; after joining and signing in again, can upload;
  - a bundle (theme and layout) waits as one pending upload, a notice appears in #gallery-queue,
    nothing in #theme-gallery and nothing listed yet;
  - Approve on the admin page: listed and posted in #theme-gallery with its preview in its own layout;
    Reject: the reason shows on the maker's page and the slot is free;
  - with 2 bundles pending or live, a third is refused; with the Theme maker role it goes through; with
    the role taken away, the next one is refused again and the live ones stay;
  - another account can't open `/admin` (404);
  - a bad file in either part is refused with the lint's messages; a name another bundle has (Modern or
    Retro) is refused;
  - Remove takes a bundle off the site and deletes its post;
  - after a Railway redeploy every bundle is still there; `GET /admin/export` returns them all.

### Phase 5b: Approve and Reject in Discord (M, optional)

- The application's bot user in GILB Testers (no permissions beyond posting in #gallery-queue), the
  Interactions Endpoint URL, the notice with buttons, the reject modal. Then the role check moves to
  the bot token and user tokens are no longer stored (7.2).
- **Done when:** a pending upload is approved and another rejected from Discord alone; a click by
  anyone but the user is refused; the admin page shows the same results.

### Phase 6: auto-select themes (S firmware, S site)

- After the core A cleanup batch: F2 (section 9). Then Add to player and Save to player also write
  `theme=` / `retro_theme=` when the marker is there (8.2, 6.4 step 6), in the same `GILB.CFG` edit as
  the layout's line.
- **Done when:** in the simulator, then on the player: install a bundle, eject, both its theme and its
  layout are on without Refresh; `GILB.CFG` still has both lines after the player's next save; a player
  without F2 gets the layout selected and the theme's fallback steps.

### Phase 7: guideline and polish (S)

- The "How to share" page (section 10), the privacy note, `?b=<id>` links checked from Discord, empty
  and error states.
- **Done when:** a tester who has never used it uploads a bundle from the page's steps alone.

### Phase 8: later, only if wanted

| Option | Cost | Risk |
|---|---|---|
| `/upload` slash command | the same server and bot; command registration | errors only seen in replies |
| Simulator screenshots for bundles | a script per bundle | stale when the UI changes |
| Likes or install counts | a counter per bundle | easy to game |
| More slots on the player (`THEME_MAX`, `LAY_FILES`) | 24 bytes of resident RAM per name; about 576 B RAM free | RAM is the tightest limit there is; 8 layout files is the first to fill |

## 13. Open questions

None left. Every decision is in section 1. New ones go here as the build raises them.
