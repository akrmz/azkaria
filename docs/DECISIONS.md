# Decisions

## Phase 0: native `pkg/ui`, not WebView2

A probe drew fully vowelled Arabic right to left with `pkg/ui`. Blood 0.0.25 shapes left to right only on Windows, so this needed patches to the vendored text code; everything else (windows, layout, animation, GPU drawing) worked. WebView2 was the fallback and was not needed. The result is one 7.5 MB program with no browser engine, which keeps start-up and memory low.

## What is patched in the vendored UI (`pkg/ui`, from Blood 0.0.25)

Every change is marked `AZKAR PATCH`. When upgrading Blood, carry these over:

| File | Change |
|---|---|
| `win/text_win.c` | Bidirectional text: embedding levels, right-to-left shaping, visual reordering, ellipsis at the left end. |
| `win/text_win.c` | Right-to-left glyph offsets: DirectWrite measures them from the designed right edge, so a kerned letter was drawn away from the one it joins (كُفُوًا). |
| `win/text_win.c` | A line with any Arabic letter is laid out right to left, even when a Latin name has wrapped to its start. |
| `win/text_win.c`, `host/text.blood` | A line that fits is never wrapped again. Rounding used to drop its last word. |
| `win/text_win.c` | Ink above the line box is shown, so Quranic pause marks (ۚ ۖ ۗ) are visible. |
| `window/shell.blood` | Wrapped text is split into the exact lines that layout measured. |
| `win/dwrite_c.h`, `win/d3d12_win.c`, `win/d3d*.h`, `win/dxgi*.h` | Newer DirectX headers and one missing identifier, so it builds with Windows SDK 19041. |

| `routing/scrollbar.blood` (new), `routing/routes.blood`, `routing/ephemera.blood`, `slab/slab.blood`, `step.blood`, `win/shell_win.c` | Scrolling without a wheel: a bar to drag or click, arrow, Page, Home and End keys, and touch panning. `View.reveal` keeps a chosen row in sight, in two places at once. |

Text sizes must be whole or half points: others are measured at one size and drawn at another. The fit check looks for them.

Four tools guard the text. All need `blood build azkar.shots.main --dev -o build/shots.exe`.

- `build/shots.exe words` splits every zikr, ayah and Name at 6 sizes, 2 line heights and 6 widths, and fails if a word is lost. 23,256 cases pass; without the fix 1,138 fail.
- `build/shots.exe leaves 0 3` (then `1 3`, `2 3`) and `build/shots.exe tafsir 0 1` do the same for all 604 pages of the mushaf and all 6,236 entries of the tafsir. No word is lost.
- `build/shots.exe fit 0 4` (then `1 4` to `3 4`) lays out 85 scenes at 4 window sizes and fails for any text that is cut with an ellipsis, stands outside its box, covers another, or has contrast under 4.5. Results are in `build/fit*.txt`. It was checked with a planted fault. **Add a scene to `stage` in `app/tight.blood` for each new page.**
- `build/shots.exe lines` with `tools/compare_text.py` compares each line with a browser's drawing. All 795 lines matched Edge.

`build/shots.exe` alone draws every page into `build/shots`.

## Windows adapter

`app/platform/win32.c` is the only Windows-specific code of the app: tray icon and menu, notifications, full-screen detection, sound (MCI), start with Windows, single instance, the `Ctrl+Alt+Z` key, file picker, and dragging the pill. It runs on the UI thread, queues commands that Blood collects, and never calls back. `app/platform/host.blood` wraps it in services, so tests replace all of it.

Windows gives paths with `\`, but `std.path` only splits on `/`. Every path from Windows must go through `azkar.store.slashes`.

## Network: only what the user asked for

Up to 1.x the app had no network code at all. Version 2 added recitations and updates, and with them `app/platform/net.c`: one worker thread over Windows' own WinHTTP. Blood's TLS and crypto are still not used.

- HTTPS only, and only to `everyayah.com`, `github.com` and `api.github.com`; any other address is refused in C. Redirects are followed by WinHTTP (GitHub serves release files from another host). No cookies, no identifiers, user agent `Azkaria`.
- A file is written beside its place and takes its name only when all of it has arrived.
- Security software may hold back the first connection of a program it does not know, for many seconds or until the user allows it. Hence the 30 second limit.
- Everything else works offline. Tests run against `Net.Silent` or a pretended internet, never the real one.

**Recitations.** 19 reciters from EveryAyah.com, one file per verse. The site states no licence, so nothing of it is in the repository or the setup program: the user downloads from there, a surah at a time or all of it, to `recitations` in the data folder. The first verse plays as soon as it is there. The adhan always stops a recitation, and it goes on only when the user says so.

**Updates.** `latest.json` in the newest GitHub release names the version and the SHA-256 of the setup program. The app looks once a day, downloads, checks the digest, and runs the setup program with `--update` when the window is closed, nothing is playing and no prayer is within 15 minutes; or at once when the user presses the button. A version that failed is not tried again by itself. The digest protects against damage; trust rests on HTTPS and the GitHub account, since the program is not signed.

**Setup.** `tools/setup/setup.c`, with nothing but Windows' libraries: the files are one LZMS block inside it. It installs for the user alone in `%LOCALAPPDATA%\Programs\Azkaria`. New files are written beside the old ones, which step aside and come back if anything fails, also after a power cut. `files.txt` lists what belongs to the program, and nothing else in the folder is touched. The portable copy is the same folder with `portable.txt`, and is updated by the same program.

## Data

SQLite through `bsqlite` for progress, `write_atomic` for settings and the list of announced prayers, in `%APPDATA%\Azkaria`, or in `data` beside a portable copy. `AZKARIA_DATA` points a test run elsewhere and lets it run beside the user's copy. On its first start the app copies the data of its old name (`%APPDATA%\HaqibatAlMuslim`, before 2.0.0) and leaves the original alone.

## Content

- Quran: Tanzil "simple" text. Adhkar: Hisn al-Muslim. `tools/build_content.py` records the source of each and every spelling correction made to it. The checks are automatic; no scholar has reviewed the result.
- Names and cities: `tools/build_places.py` from `names.txt` and `cities.txt`.
- **No music, bells or tones.** The only sounds are people calling the adhan, Quran recitations, and files the user adds; notifications are silent. A test fails if `assets/sounds` holds anything but the listed adhans.
- Six muezzins and one Fajr adhan, all CC0 or public domain by their pages (`assets/sounds/CREDITS.txt`). Each was trimmed, made mono and brought to -18 LUFS; the `_short` files are the opening takbirs. A CC BY-SA recording was left out to keep the terms simple. Fajr uses its own recording unless the user chooses otherwise.
- The mushaf is Tanzil "simple", paged like the 604-page Madinah mushaf. The tafsir is al-Muyassar from QuranEnc.com, V1.0.1. `tools/build_quran.py` writes both files and the page, juz and sajda tables. They are read only when the reader is first opened, and a file with a missing or misplaced verse is refused whole.
- Raise `CONTENT` in `app/store/store.blood` when a built-in text changes, or existing installations keep the old one.

### Texts

- All 142 adhkar were compared word by word with three other digital copies of Hisn al-Muslim: 120 matched entries in two of them and 62 in the third. Every word difference was spelling, morning or evening wording, or a known variant. One missing vowel mark was found and corrected.
- The 22 Quranic duas are in none of those copies, so Tanzil is their only source.
- The 82 daily verses have the same letters as quran.com's text. In 52 of them the marks differ, because Tanzil "simple" leaves out some recitation marks.
- Tanzil forbids changing its text. The app stores the daily verses unchanged; drawing drops the hizb sign and joins the pause marks to their word. Verses quoted inside adhkar have those two changes in the stored text.
- `docs/review.html` (from `tools/review_sheet.py`) lists every text with its source and room for corrections, for a knowledgeable reader. Nobody has done that review yet.
- Every text was read once, and rulings for the doubtful ones were looked up on public hadith sites. This changed sources (15–18, 21, 22, 29, 30, 33, 34, 40, 46, 47), notes (40, 43, 44, 46, 47, 81), two counts with no basis (141, 142) and three passages cut short (zikr 64, now to the end of Al Imran; at-Talaq 3; al-Asr 3). Rulings for the remaining hadiths were then looked up too, and 54 more sources now carry one. This is not a scholar's review. Every disputed zikr stays, with the rulings shown under it.

## Prayer times

- Solar position and five published methods, with the Standard or Hanafi Asr. Tests compare with published tables to within a minute.
- For Asr the published service strays up to 3 minutes from the definition, so the reference is a separate simulation of the definition itself.
- Above 48° Fajr and Isha are limited to a share of the night by angle. Where the sun does not rise or set, the nearest latitude where it does is used.
- Times are shown in the chosen city's own zone, with a notice when it differs from the computer's. A switch returns to the computer's zone, and typed coordinates always use it.
- Zones come from Windows, so its updates carry new summer-time rules. Morocco is read from Windows' ICU data, because the classic data cannot express Ramadan there; everything else is read from the classic data, because ICU missed Egypt's summer time. All 155 cities on 210 dates agreed with .NET, and its 71 zones with Node's.

## Tests

`blood test` runs 66 tests: a model check of the adhan state machine (with planted bugs that it must catch), random days with sleep and clock changes, a simulated 24 hours of the whole app, a day on a failing disk with crashes, every Hijri day from 1882 to 2094, prayer times across the globe, the mushaf (all verses, pages, juz, search, and damaged files), and recitation and updates against a pretended internet.

## Measured (release build)

| | |
|---|---|
| Window visible | 140–205 ms, up to about 0.5 s the first time ever |
| Window open, home page animating | 7–9% of one core, 130 MB |
| Reading the Quran with the tafsir | under 1% of one core, 147 MB |
| In the tray after closing the window | 0.0–0.2% of one core, 21 MB private |
| Started hidden | 0.0%, 8 MB private |

## Checked on the real desktop

The Windows notification (this found a bug: Windows refused every one, because a large icon was asked for and a small one given), dragging the pill with the mouse pointer, and quiet mode under a full-screen window, with the card following once it closed. Waking and shutting down were sent to the app as messages: nothing was lost.

A surah was downloaded from EveryAyah.com and recited through to its last verse. An older build (1.9.9) found the first release on GitHub, downloaded it, checked it and replaced itself: the installed copy by its button, the portable one unattended in the tray. The setup program was tried on a fresh folder, over a running copy, with a locked file, after a cut-off change, and removed again. All of it ran in folders and a registry key of its own.

## Not verified

- A review of the texts by a knowledgeable person.
- The recitations by ear: they were played at volume zero.
- Touch panning, for want of a touch screen.
- A real sleep or shutdown, a real full-screen game, and the file picker windows.
- Any computer other than the development one.

The program is not code-signed, so SmartScreen may warn about it.
