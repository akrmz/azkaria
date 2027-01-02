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
| `win/text_win.c` | Ink above the line box is shown, up to the height of a letter, so Quranic pause marks (ۚ ۖ ۗ) are visible. |
| `window/shell.blood` | Wrapped text is split into the exact lines that layout measured. |
| `win/dwrite_c.h`, `win/d3d12_win.c`, `win/d3d*.h`, `win/dxgi*.h` | Newer DirectX headers and one missing identifier, so it builds with Windows SDK 19041. |

| `routing/scrollbar.blood` (new), `routing/routes.blood`, `routing/ephemera.blood`, `slab/slab.blood`, `step.blood`, `win/shell_win.c` | Scrolling without a wheel: a bar to drag or click, arrow, Page, Home and End keys, and touch panning. `View.reveal` keeps a chosen row in sight, in two places at once. |

| `routing/scrollbar.blood`, `routing/ephemera.blood`, `step.blood` | Scrolling on past the end, by PageDown and PageUp or by the wheel after a short rest there, sends the message bound to that key with `opt`. The reader turns its page with it. |

Text sizes must be whole or half points: others are measured at one size and drawn at another. The fit check looks for them.

Four tools guard the text. All need `blood build azkar.shots.main --dev -o build/shots.exe`.

- `build/shots.exe words` splits every zikr, ayah and Name at 6 sizes, 2 line heights and 6 widths, and fails if a word is lost. 23,256 cases pass; without the fix 1,138 fail.
- `build/shots.exe leaves 0 3` (then `1 3`, `2 3`) and `build/shots.exe tafsir 0 1` do the same for all 604 pages of the mushaf and all 6,236 entries of the tafsir. No word is lost.
- `build/shots.exe fit 0 4` (then `1 4` to `3 4`) lays out 122 scenes at 4 window sizes and fails for any text that is cut with an ellipsis, stands outside its box, covers another, or has contrast under 4.5. Results are in `build/fit*.txt`. It was checked with a planted fault. **Add a scene to `stage` in `app/tight.blood` for each new page.**
- `build/shots.exe lines` with `tools/compare_text.py` compares each line with a browser's drawing. All 795 lines matched Edge.

`build/shots.exe` alone draws every page into `build/shots`.

## Windows adapter

`app/platform/win32.c` is the only Windows-specific code of the app: tray icon and menu, notifications, full-screen detection, sound (MCI), start with Windows, single instance, the `Ctrl+Alt+Z` key, file picker, and dragging the pill. It runs on the UI thread, queues commands that Blood collects, and never calls back. `app/platform/host.blood` wraps it in services, so tests replace all of it.

Windows gives paths with `\`, but `std.path` only splits on `/`. Every path from Windows must go through `azkar.store.slashes`.

## Network: only what the user asked for

Up to 1.x the app had no network code at all. Version 2 added recitations and updates, and with them `app/platform/net.c`: one worker thread over Windows' own WinHTTP. Blood's TLS and crypto are still not used.

- HTTPS only, and only to `everyayah.com`, `github.com`, `api.github.com` and `huggingface.co`; any other address is refused in C. Redirects are followed by WinHTTP (GitHub and Hugging Face serve files from another host). No cookies, no identifiers, user agent `Azkaria`.
- A file is written beside its place and takes its name only when all of it has arrived.
- Security software may hold back the first connection of a program it does not know, for many seconds or until the user allows it. Hence the 30 second limit.
- Everything else works offline. Tests run against `Net.Silent` or a pretended internet, never the real one.

**Recitations.** 19 reciters from EveryAyah.com, one file per verse. The site states no licence, so whole surahs of it are neither in the repository nor in the setup program (23 supplications of Al-Husary are, see the spoken adhkar): the user downloads from there, a surah at a time or all of it, to `recitations` in the data folder. The first verse plays as soon as it is there. The adhan always stops a recitation, and it goes on only when the user says so.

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
- «وملائكتَك» in «أصبحت أُشهدك» and «أمسيت أُشهدك» is written with a fatha, though digital copies of Hisn al-Muslim have a kasra: Abu Dawud, al-Tirmidhi, al-Adab al-Mufrad and Mishkat all have the fatha, like «وجميعَ خلقك» after it.
- The 22 Quranic duas are in none of those copies, so Tanzil is their only source.
- The 82 daily verses have the same letters as quran.com's text. In 52 of them the marks differ, because Tanzil "simple" leaves out some recitation marks.
- Tanzil forbids changing its text. The app stores the daily verses unchanged; drawing drops the hizb sign and joins the pause marks to their word. Verses quoted inside adhkar have those two changes in the stored text.
- `docs/review.html` (from `tools/review_sheet.py`) lists every text with its source and room for corrections, for a knowledgeable reader. Nobody has done that review yet.
- Every text was read once, and rulings for the doubtful ones were looked up on public hadith sites. This changed sources (15–18, 21, 22, 29, 30, 33, 34, 40, 46, 47), notes (40, 43, 44, 46, 47, 81), two counts with no basis (141, 142) and three passages cut short (zikr 64, now to the end of Al Imran; at-Talaq 3; al-Asr 3). Rulings for the remaining hadiths were then looked up too, and 54 more sources now carry one. This is not a scholar's review. Every disputed zikr stays, with the rulings shown under it.

## Listening to the user

- Tilawa 3.1.0 (MIT) follows a recitation of the Quran word by word, offline. Its engine is JavaScript over two ONNX models, so it runs in a helper of our own, `AzkariaEar.exe` (`tools/ear`): QuickJS, ONNX Runtime and the Windows microphone. The two talk in short lines of text through pipes that only they hold.
- The helper runs only while listening, about 300 MB and under half of one core, and ends with it; the app itself stays as light as it was. If the app goes, Windows ends the helper too.
- The voice models (62 MB) are not in the releases. They are downloaded when the user asks, and used only if their SHA-256 is the one in `app/ui/ear.blood`. Whoever has the first two from before is offered the third (23 MB) and reads without it until then. Sound is never written to the disk and the helper opens no connection.
- The reading stops at another word, one missing or added, a verse left out, another vowel, and a letter said like its neighbour (ق as ك, ش as س, ع as ء, ص as س). It is always a place to look at again and never a ruling.
- Vowels and letters come from Tilawa's second model, which hears each word again. A vowel it is sure of is told; one it only suspects is told when the sounds of the first model have it too. What it calls "consonant_other" is not used: it was mostly a sound that was lost.
- The vowels are then heard once more by a model made for the pronunciation, HisnLabs Tajweed v2 (`tools/ear/vowels.js`). Tilawa's model leans on the text it knows: a vowel changed in «الحمد لله رب العالمين» was heard as the known one. For each vowel of the last words the second model is asked which is likelier, the one that is written or another, with the sounds around it as they were heard. It is told when both models heard the same other vowel, or when the second is sure (4 nats) and has the letters of the word, or those beside the vowel. A suspicion of 2 nats is heard once more with the next word, since many are gone by then. 70 synthetic readings with one wrong vowel: 48 were caught before and 59 now. Of 1,330 words read right 3 were stopped at before and 6 now, 11 in the strictest way of judging; none in the five recordings of reciters. Recitations by synthetic voices, and few human ones: how it does with the voices of many people is not known.
- Read faster than 15 sounds in a second the vowels cannot be told, by either model. Then the user is asked, in the line that says what is being heard, to read a little slower, once a minute at most. Reciters read 3 to 8, a calm reader up to 14.
- Tilawa's notes on madd, ghunna, shadda, qalqalah and tafkhim are remarks: listed when the reading is over, a reason to stop only in the strictest way of judging, not kept for review, and they can be switched off. A quick reading without tajweed gets many of them.
- Whoever goes back to an earlier verse of the surah is followed there once the last sounds stand there far better than anywhere else in it, usually after three or four words. Going further on takes more: a wrong word may be the beginning of a verse to come.
- The engine turns the voice into sounds; `tools/ear/reader.js`, which is ours, says which word they are and whether it is the right one. Tilawa's own judge heard most wrong words and then withdrew them as uncertain. What was added, or left out, is told by the engine if it is not withdrawn after 1.2 to 2.4 seconds; words left out are also looked for by the reader.
- Words left out: what was heard around one to five words is laid against the text with each of them and without, once from the sounds the reader hears and once from those of the second model. A word is told as left out when neither finds more than a trace of it (together 0.6 of what would leave it undecided, 0.35 in the easy way; 0.96 where the words beside it are whole, since «إلا» shares sounds with «الذين»). It does not matter for this how well the words beside it came through, only that there is something of them; the way before it laid the second model's signs in the wrong place when a voice was fast, so it was sure of words that had been read and silent about others that had not. A word of one or two letters that begins as the one before it ends («هؤلاء إن») is never told, for the two are one sound. Nothing before the first word heard is looked at. Before a pause the last word is also held against the one after the next, so that «وهو الغفور» is «العزيز» left out and not said wrongly. Two verses may begin alike: from one verse to the next this is asked only after three words in a row were followed, or once a word was waited for and said. After a word was put right the engine starts anew, so nothing up to that word is told as left out until the reader goes back to an earlier verse. Tried on words cut out of 141 right readings: 129 were noticed (133 the way before, some of them by that mistake), of 59 longer gaps 57, and none was told in 37 readings where nothing was missing. In a real, very fast reading with words left out on purpose it found those that were silent, and no longer told four that had been read. Those still missed are mostly words of two or three letters.
- A word is called wrong when the words around it were heard right and its own sounds are far from every way it may be read, or are clearly another word of the Quran. The closer the two are, the clearer it must have been; a voice that comes through badly is judged more leniently. Vowels are judged apart from this.
- Words that stand in another surah too never take the reading there. When the voice no longer fits the open surah, `reader.js` looks for the last sounds in the whole Quran (an index of about 3 MB, made when first needed) and follows them once one place stands out: they fit it well, clearly better than any other, and nowhere in the open surah. How far a place stands out counts for more than how well it fits, since a real voice fits less well than a studio recording. Tilawa's own search needs a reading without slips and took 15 seconds where this takes 2 or 3. After a surah was read to its end 22 sounds may do, in the middle of one at least 34, and the basmala counts for nothing. A passage said by heart is not left.
- What counts as a voice is measured by the voice and the room, not by a fixed loudness: microphones differ.
- The engine begins again only when the voice pauses. In the middle of a word it would lose some of it.
- While reading, a slip stops the reading (or is only marked, or not looked for, as the user chooses). The right reading is shown beside what was heard, and it goes on by itself once the word is read right. The user can pass over it or say it was none. No sound marks a slip; the reciter reads the word, or the whole verse, if asked to.
- The word the reciter reads is cut out of his own recording of the verse, which is on the disk already: the helper unpacks it with Windows' decoder, hears it as it hears the user, lays the sounds along the words and cuts at the quietest moment between two of them. So it works for every reciter without anything more to download, in about a second; of a long verse only the 28 seconds around the word are heard. It is written to `ear/word.wav`, the only sound the helper ever writes. A word that was left out is heard with the one before it. When the word is not found the whole verse is read. Tried on 100 random words of one reciter: all were cut, and heard alone nearly all were the word that was wanted. Nine words of three other reciters were cut as well, and six of seven from very long verses.
- The word that is waited for may be said alone. A breath after it sounds like a ه, which is passed over. Any clear try that is not right is answered, and the reciter reads the word again if he is set to. Of 60 words of a reciter played alone 56 were taken at once and 4 were asked for again; of 30 that were another word none was taken, and 3 got no answer.
- Three ways to judge: words that are plainly others; vowels and clear letters too; or the tajweed as well, which then stops the reading. Of 103 synthetic readings with a slip the first told 33 of 40 words, 1 of 35 vowels and no letter, with 4 false notes; the second 38, 25 and 5 of 28, with 18; the third the same slips, with 24. Lower thresholds do not make the model hear more, so what the third has over the second is the tajweed. Whether a rule was put right cannot be told from a word said alone: the user hears it from the reciter, says it, and goes on. The thresholds are at the top of `tools/ear/ear.js`.
- At the last word of a page the page is turned as soon as the voice rests for 0.4 seconds, or after 2.8 seconds in a noisy room, so that whoever reads from it can go on. A slip in that word brings the page back.
- A reading is judged from the first verse heard, wherever in the surah that is, and never from the top of the page. Someone who opens another surah or page is heard there, and what lies between is not called left out.
- What was heard is spelled from the sounds and set in the interface's typeface, so that it is never taken for the text of the mushaf.
- Slips are kept with the word, the kind, what was heard and how often (400 at most), and go when the verse is said by heart without one.
- Words uncovered by hand do not count as remembered, a recitation that began further on is judged from there, and nothing is praised that was not heard to its end.
- Its words are numbered by Tanzil Uthmani and ours by Tanzil "simple". `tools/ear/check_words.py` compares all 6,236 verses, and a test keeps the numbers equal.

## Prayer times

- Solar position and five published methods, with the Standard or Hanafi Asr. Tests compare with published tables to within a minute.
- For Asr the published service strays up to 3 minutes from the definition, so the reference is a separate simulation of the definition itself.
- Above 48° Fajr and Isha are limited to a share of the night by angle. Where the sun does not rise or set, the nearest latitude where it does is used.
- Times are shown in the chosen city's own zone, with a notice when it differs from the computer's. A switch returns to the computer's zone, and typed coordinates always use it.
- Zones come from Windows, so its updates carry new summer-time rules. Morocco is read from Windows' ICU data, because the classic data cannot express Ramadan there; everything else is read from the classic data, because ICU missed Egypt's summer time. All 155 cities on 210 dates agreed with .NET, and its 71 zones with Node's.

## Tests

`blood test` runs 84 tests: a model check of the adhan state machine (with planted bugs that it must catch), random days with sleep and clock changes, a simulated 24 hours of the whole app, a day on a failing disk with crashes, every Hijri day from 1882 to 2094, prayer times across the globe, the mushaf (all verses, pages, juz, search, and damaged files), recitation and updates against a pretended internet, and listening against the lines its helper sends.

`tools/ear/reader_test.js` holds 26 tests of what is read and what is wrong, sound by sound, and `tools/ear/vowels_test.js` 7 of the second listener. `tools/ear/test.c` runs them.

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

## Azkar read aloud

Off until the user asks for it. `Engine` says when (`Zikr`, `Salawat`), `App.may_speak` whether: never over an adhan, a recitation, the microphone or another sound, nor when muted, in do not disturb or away. What is missed is dropped, not queued. When both are due together the reminder waits 20 seconds.

Cards read aloud are only those with a recording: the user's own of that zikr, or one in `SPOKEN`. The bundled files are in `assets/zikr`, from an archive.org collection its uploader marked Public Domain. The reading is also published by IslamHouse.com, which states no terms for passing it on, so the credits say that the recordings belong to their owners and are not under the MIT licence. They were left out of 2.0.5 and are in the releases since 2.0.6. To take them out, delete the folder and its two lines in `tools/release.ps1`: without it `App.bundled` is false, only the user's own recordings are heard, and the reminders are silent cards. Each file was heard back by the speech model and compared with its text.

A list is read by `readout.blood`: each zikr as often as it is said (or once, or up to ten times), counted as it is heard. One without a recording waits until the user has said it. The adhan, mute and leaving the list stop it. The reciter read «أصبحنا» only; his words are not cut and joined to make «أمسينا».

Since 2.0.8 his readings of the rest of the book are there too (`hisn-*.mp3`, and the verses `ayah-49` and `ayah-64`), and Al-Husary recites the 23 supplications from the Quran (`ayah-100` to `ayah-124`), cut from his verses at EveryAyah.com, at the beginning of the first letter where he runs on from the word before. EveryAyah states no licence; the credits say whose they are. A generated voice is left for five of the evening, the prayer of breaking the fast (his has another sound behind it), the Names and the reminders: `dhikr-*.mp3`, `names` and `say` in `assets/zikr`. The settings and the credits say so, and that the written text is the reference. It reads no verse of the Quran, and a test keeps it so. Each file was compared with its text by the speech model; no person has checked them all by ear. Spoken reminders are off until the user turns them on (`remind_voice`), and one that waits behind another card is not spoken.

## Night, forenoon, Friday, Ramadan

The last third is counted from Maghrib to Fajr. Duha is from 20 minutes after sunrise to 15 before Dhuhr, and its reminder in the middle. Friday's hour is the last before Maghrib, as in the hadith of Jabir (Abu Dawud, an-Nasa'i); there are other opinions, so it is worded «أرجى». Imsak is a precaution of the user's choice, ten minutes at first, and its card says that eating is allowed until Fajr. Qiyam and Duha are off until asked for.

## Not verified

- A review of the texts by a knowledgeable person.
- The recitations by ear: they were played at volume zero.
- Listening through a microphone, and to many real voices. It was tried on recordings:

| | Wrong words caught | False notes |
|---|---|---|
| Four reciters, without a slip | – | 0 |
| 146 readings by two synthetic voices, clear | 111 of 118 | 23, most of them words the voice does say with another vowel |
| The same with a room's echo and noise, a third of them | 23 of 40 | 31 |

  None of the 292 was taken to another surah. Read after another surah that was finished, 289 of them were found in the right place, half of them within 25 sounds (three were not: the test had put a phrase of another surah in them); read after one left in the middle, 278, and none in a wrong one. One recording of a reader at a laptop's microphone, with a surah finished, another begun and a word changed, was followed and corrected without a false note.

  Vowels: of 70 readings by the same voices with one vowel changed, about 48 were told, and in 10 more the voice had not said the change at all. Two right readings in 28 were stopped at a word that the voice says with another vowel; the reciters never were. Letters said like their neighbours: 6 of 38, so most of these are missed. Going back to an earlier verse was followed in all 146 clear readings, half of them within 18 sounds, and in 59 of 73 with a third of the sounds spoiled (16 before).

  So a quiet room matters. The thresholds were set with most of these recordings.
- Touch panning, for want of a touch screen.
- A real sleep or shutdown, a real full-screen game, and the file picker windows.
- Any computer other than the development one.

The program is not code-signed, so SmartScreen may warn about it.
