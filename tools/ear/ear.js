// Between the listening helper (ear.c) and Tilawa's engine: starts sessions and tells what was heard, a line each.
// `__say` prints a line; `__model`, `__run`, `__free` and `__text` are the engine's host; nothing here can reach the network.
//
//   read <surah> <from> <surah> <to>      follows a reading of these surahs, begun most likely in these verses, and judges it;
//                                         when something else is read, it is looked for in the whole Quran and followed there
//   find                                  looks for the place in the whole Quran, and no more
//   test <surah> <from> <surah> <to>      a passage said by heart
//   fix <surah> <ayah> <word> <surah> <to> read|test
//                                         waits for that word to be read right, then goes on as named
//   hold                                  hears nothing until the next of these
//   care 0|1|2                            how strictly it judges from now on: words only, vowels and clear letters too, or all of it
//   cut <surah> <ayah> <from> <to> <tab> <recording> <tab> <file>   writes those words of a reciter's recording to a file
//
// `fast` is said when the reading is too quick for the vowels to be told.
//
// The engine turns the voice into sounds. reader.js says which word they are, and whether it is the right one;
// the engine's own checker says what was left out or added, and how the words were pronounced.
"use strict";
globalThis.crypto = { randomUUID: __uuid };

const RATE = 16000, KEEP = 30 * RATE;
let tilawa = null, session = null, mode = "", number = 0;
let clock = 0, quiet = 0;   // samples heard in the session, and since the last sound in it
let total = 0, base = 0;    // samples heard in all; those before the session began
let known = 0;              // up to here the sounds have been given to the reader: each of them is given once
let kept = [], size = 0;    // the session's sound, at most the last KEEP samples
let loud = 0.08, still = 0.003;   // how loud the voice is here, and how loud it is without one
let mute = false;           // sound heard before is given again
let doubts = new Map();     // what the engine suspects and has not decided
let resumed = null;         // the word that was put right last, from which the reading went on: what is before it was read
let joined = null;          // the word at which the reading was found in another surah; what came before is not judged
let good = 0;               // up to here the voice was in the surah
let word = null;            // where the voice is
let engine = null;          // the verse the engine's checker began with, or null while it is not known what is read
let astray = 0;             // samples with sound in them that belong nowhere in what may be read
let away = false;           // and the app was told
let rested = false;         // the reader knows that the voice has paused
let want = null;            // `fix`: the word, how it is to go on, and since when something else is read
let wrongs = new Map();     // words told to be wrong, by their place: the id each was told with
let voiced = new Map();     // by its place and kind, when each note on the pronunciation was told
let fresh = 0;              // what was heard before is not judged by its pronunciation again
// How strictly it judges: words that are plainly others; the vowels and clear letters, too; or whatever may be a slip.
// `vowel`: how sure another vowel has to be when the engine only suspects it, `pause` when it is told by the reader alone,
// `more` for a vowel too many, `end` for the last one; `letter`: how sure a letter; `fog`: also when the voice is not clear.
const EASY = { words: { word: 16, wordShare: 0.4, least: 0.85, cost: 24, share: 0.6, clear: 0.8, stop: 20, near: false }, vowel: 9, pause: 9, more: 9, end: 9, letter: 9, fog: false, again: false, left: 0.35 };
const NORMAL = { words: { word: 10, wordShare: 0.18, least: 0.8, cost: 18, share: 0.5, clear: 0.7, stop: 15, near: true }, vowel: 0.8, pause: 0.93, more: 0.97, end: 9, letter: 0.75, fog: false, again: true, left: 0.6 };
const STRICT = { words: { word: 10, wordShare: 0.15, least: 0.7, cost: 16, share: 0.42, clear: 0.62, stop: 12, near: true }, vowel: 0.65, pause: 0.85, more: 0.9, end: 0.9, letter: 0.5, fog: true, again: true, left: 0.6 };
let how = NORMAL;
// The vowels are heard a second time, by another model, when its file is here.
let ears = null;
let past = [], pastSize = 0;   // the last seconds of the voice, whatever session of the engine they were in
let waiting = [];           // words that were read right and whose vowels are still to be heard again
let paces = [], slower = -1e9;   // how fast the last words were read; when the user was last told to read slower
const FAST = 15;            // sounds in a second: reciters read 3 to 8, a calm reader up to 14
let start = 0;              // when the engine's session began; before it, sound was given again

const at = (w) => `${w.surah} ${w.ayah} ${w.word}`;
const order = (w) => w.surah * 1e6 + w.ayah * 1e3 + w.word;
const why = (e) => String((e && e.message) || e).replace(/\s+/g, " ").slice(0, 300);
const guard = (p) => { p.catch((e) => __say("error " + why(e))); };

function care(line) {
  how = [EASY, NORMAL, STRICT][+line.split(" ")[1]] || NORMAL;
  if (reader) Object.assign(reader.T, how.words, { vowel: how.pause, last: how.end });
}

function load() {
  guard(Tilawa.create({ telemetry: false, recordEvidence: true }, {
    platform: "windows", app: "azkaria", backend: "onnxruntime",
    loadModel: (f) => __model(f.key),
    run: (m, feeds) => __run(m, feeds),
    release: (m) => __free(m),
    loadText: (f) => { reference = f.key; return __text(f.key); },
  }).then((t) => {
    return Promise.resolve(__text(reference)).then((all) => {
      const asset = JSON.parse(all);
      for (const e of asset.dict) for (const f of [e[1]].concat(e[7] || [])) if (!written.has(plain(f))) written.set(plain(f), e[0]);
      for (const v of asset.packedAyahs) if (!(verses[v[0]] >= v[1])) verses[v[0]] = v[1];
      sounds = asset.dict;
      for (const v of asset.packedAyahs) lines.set(v[0] * 1000 + v[1], v[2]);
      reader = makeReader(asset);
      Object.assign(reader.T, how.words, { vowel: how.pause, last: how.end });
      tilawa = t;
      try { const m = __model("vowels"); ears = makeVowels((f) => __run(m, f), (x) => __mel(x)); } catch (e) { ears = null; }
      __say("ready");
    });
  }));
}

// ---- What was said, in letters

let reference = "", reader = null, sounds = [];
const verses = [], lines = new Map();   // how many each surah has; the words of each, as numbers in `sounds`
const written = new Map();   // the words of the Quran by their sounds
const FOLD = { "ɫ": "ل", "ʀ": "ر", "ŋ": "ن", "ɱ": "م", Q: "ق", T: "ط", B: "ب", J: "ج", D: "د", "§": "" };
const VOWELS = { a: "\u064E", i: "\u0650", u: "\u064F", "ā": "\u064E\u0627", "ī": "\u0650\u064A", "ū": "\u064F\u0648" };
const plain = (s) => Array.from(s, (c) => (c in FOLD ? FOLD[c] : c)).join("").replace(/[aiu]$/, "");

// The word of the Quran that sounds so, as it is written there; else its sounds in letters.
function spell(sounds, expected) {
  const key = plain(sounds), known = written.get(key);
  if (known) return known.replace(/\u0671/g, "\u0627").replace(/[\u0640\u06D6-\u06ED]/g, "").replace(/[\u064B-\u0650\u0652]+$/, ""); // its ending may be another
  const article = expected && expected.startsWith("ل") && key.startsWith("ل") ? "ا" : "";
  return article + Array.from(key, (c) => VOWELS[c] || c).join("");
}

// ---- What is told

// `note <state> <class> <surah ayah word> <id> <what was heard, or ->`: suspected, standing (it was not taken
// back in a while), confirmed, or no longer so (resolved, uncertain).
function note(state, e, id) {
  const said = e.observed && (e.errorClass === "wrong_word" || e.errorClass === "added_word") ? spell(e.observed, e.expected).slice(0, 60) : "";
  __say(`note ${state} ${e.errorClass} ${at(e.location)} ${id} ${said || "-"}`);
}
const expected = (w) => { const k = (lines.get(w.surah * 1000 + w.ayah) || [])[w.word - 1]; return k === undefined ? "" : sounds[k][1]; };

// From the engine. Its places are told only while the whole Quran is searched:
// `at <state> <confidence of 1000> <surah ayah word>`, then the other places it may be.
function heard(e) {
  if (e.type === "position") {
    const best = e.observed[0];
    if (mode !== "find") return;
    if (!best) { __say(`at ${e.state} 0`); return; }
    const more = e.state === "ambiguous" ? (e.hypotheses || e.observed).slice(0, 5) : [best];
    __say(`at ${e.state} ${Math.round(more[0].confidence * 1000)} ${more.map((o) => at(o.word)).join(" ")}`);
  } else if (e.type === "checker" && /^v6-(pron|lex)/.test(e.id)) {
    pronounced(e);
  } else if (e.type === "checker") {
    // Which words are wrong is for the reader to say.
    if (!engine || e.errorClass === "wrong_word") return;
    const id = number + ":" + e.id.replace(/\s/g, "");
    if (want) {
      if (e.errorClass === "added_word" && at(e.location) === at(want.word) && !mute) want.added = e.state === "suspected" || e.state === "confirmed" ? { e, clock } : null;
      return;
    }
    const d = doubts.get(id);
    if (e.state === "suspected") { if (d) d.due = d.due || !!e.due; else doubts.set(id, { e, clock, due: !!e.due, told: false }); return; }
    if (e.state === "confirmed" && !(d && d.told) && early(e)) { doubts.set(id, { e, clock: d ? d.clock : clock, due: true, told: false }); return; }
    doubts.delete(id);
    if (e.state === "confirmed" ? !(d && d.told) && !passed(e) : d && d.told) note(e.state, e, id);
  }
}
// ---- The pronunciation

const SHORT = { "ā": "a", "ī": "i", "ū": "u" };
const bones = (s) => Array.from(plain(s + "§§").replace(/[aiuāīū]/g, "")).join("");
// The vowels before, between and after the letters.
const flesh = (s) => { const o = [""]; for (const c of s) if ("aiuāīū".includes(c)) o[o.length - 1] += SHORT[c] || c; else o.push(""); return o; };
// How the vowels heard differ, when the letters are the same: "other" for another vowel, "more" for one where there is none.
function vowels(right, heard) {
  if (!heard || bones(right) !== bones(heard)) return "";
  const a = flesh(right), b = flesh(heard);
  let k = "";
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { if (a[i].length === 1 && b[i].length === 1) k = k || "other"; else if (!a[i] && b[i].length === 1) k = "more"; else return ""; }
  return k;
}
const TAJWEED = { vowel_length: "madd", long_vowel: "madd", madd_natural: "madd", ghunna: "ghunna", missing_shadda: "shadda", qalqalah: "qalqalah", tafkheem: "tafkheem" };

// What a note of the engine on the pronunciation comes to here: a slip (another vowel, a letter for one like it, another word)
// or a remark on the tajweed; "" when it is not sure enough.
function sort(e) {
  const sure = e.state === "confirmed";
  if (!sure && e.state !== "uncertain") return "";
  if (e.errorClass === "short_vowel") {
    const k = vowels(e.expected, e.observed), t = reader.tone(e.location);
    if (k === "other") return how.vowel < 1 && (sure || (t && Math.max(t.mid, t.end) >= how.vowel)) ? "vowel" : "";
    return k === "more" && sure && t && t.more >= how.more ? "vowel" : "";
  }
  // It names a letter only when that letter was heard; what it calls "other" is often a sound that was lost.
  if (e.errorClass.startsWith("consonant_")) return e.errorClass !== "consonant_other" && e.confidence >= how.letter && (reader.clear || how.fog) ? "letter" : "";
  if (how === EASY) return "";
  if (e.errorClass === "wrong_word") return sure && e.confidence >= 0.9 && bones(e.expected).replace(/ء/g, "").length > 1 ? "word" : "";
  return sure && reader.clear ? TAJWEED[e.errorClass] || "" : "";
}
function pronounced(e) {
  if (!engine || (mode !== "read" && mode !== "test")) return;
  const w = e.location, when = base + (e.timeMs || 0) * RATE / 1000;
  // The first word after sound was given again may have lost its beginning.
  if (when < fresh || (when < start && w.word === 1 && w.ayah === engine.ayah && w.surah === engine.surah)) return;
  // The reader has told it already, or has not come to it. Where a vowel is another, the reader may not be sure of the word.
  const was = reader.was(w), slip = e.errorClass === "short_vowel" && e.state === "confirmed";
  if (was === "wrong" || (was !== "right" && !(slip && word && order(word) > order(w)))) return;
  const kind = sort(e), t = kind === "vowel" ? reader.tone(w) : null;
  // The engine names one vowel; the sounds may have more of them.
  if (kind) speak(kind, w, t && Math.max(t.mid, t.end) >= 0.8 && vowels(e.expected, t.heard) ? t.heard : e.observed, when);
}
function speak(kind, w, heard, when) {
  const slip = kind === "vowel" || kind === "letter" || kind === "word", key = at(w) + (slip ? "" : " " + kind);
  if (want) { if (slip && at(w) === at(want.word)) again(voice(heard, expected(w))); return; }
  if (voiced.has(key) && Math.abs(voiced.get(key) - when) < 2 * RATE) return;
  if (slip && wrongs.has(at(w))) return;
  voiced.set(key, when);
  const id = `${number}:${kind}${key.replace(/ /g, ":")}`;
  if (slip) wrongs.set(at(w), id);
  __say(`note standing ${kind === "word" ? "wrong_word" : kind} ${at(w)} ${id} ${slip ? voice(heard, expected(w)) || "-" : "-"}`);
}
// As it was said, with every vowel.
function voice(sounds, right) {
  if (!sounds) return "";
  const all = Array.from(sounds, (c) => (c in FOLD ? FOLD[c] : c)).join("");
  const text = (s) => Array.from(s, (c) => VOWELS[c] || c).join("");
  if (/^[وفبaiu]*لāه[aiu]?$/.test(all) && /ɫ/.test(right + sounds)) return text(all.replace("لāه", "\u0001")).replace("\u0001", "اللَّه");
  return ((right.startsWith("ل") && all.startsWith("ل") ? "ا" : "") + text(all)).slice(0, 60)
    .replace(/^(ال|[وفبل][\u064E\u0650])?ء\u064Eا/, "$1آ").replace(/^(ال|[وفبل][\u064E\u0650])?ء(?=[\u064E\u064F])/, "$1أ").replace(/^(ال|[وفبل][\u064E\u0650])?ء(?=\u0650)/, "$1إ");
}

// The reader has heard the word, right or not, or could not have: it is not said to be left out.
// Whoever has finished the surah has not skipped a passage.
const passed = (e) => (resumed && e.location.surah === resumed.surah && order(e.location) <= order(resumed)) || (mode === "read" && joined && e.location.surah === joined.surah && order(e.location) <= order(joined)) || (e.errorClass === "omitted_word" ? !!reader.was(e.location) || !reader.misses(e.location)
  : e.errorClass === "skipped_passage" && ((mode === "read" && reader.over) || (!!reader.was(e.location) && reader.was(e.location) !== "missing")));
// What the engine finds is told only once the reader has come to that word and is sure of its place, and for what was left
// out, once it is past it; until then the voice may be on its way to another surah.
const early = (e) => mode === "read" && (!reader.sure || !word || (e.errorClass === "added_word" ? order(word) < order(e.location) : order(word) <= order(e.location)));

// ---- The vowels, heard again

// What was heard between two moments.
function piece(from, to) {
  const a = Math.max(0, Math.round(from)), b = Math.min(total, Math.round(to)), out = new Float32Array(Math.max(0, b - a));
  for (let i = past.length - 1, end = total; i >= 0 && end > a; i--) {
    const x = past[i], at = end - x.length;
    const s = Math.max(a, at), e = Math.min(b, end);
    if (e > s) out.set(x.subarray(s - at, e - at), s - a);
    end = at;
  }
  return out;
}
const entry = (w) => sounds[lines.get(w.surah * 1000 + w.ayah)[w.word - 1]];

// The row of words that ends with this one: what the second model makes of each.
function again2(w) {
  const row = reader.row(w, 6 * RATE), oldest = total - pastSize;
  while (row.length && row[0].from < oldest) row.shift();
  if (!row.length || !row.some((r) => at(r.word) === at(w))) return [];
  const sound = piece(row[0].from - 0.05 * RATE, row[row.length - 1].to + 0.05 * RATE);
  if (sound.length < 0.2 * RATE) return [];
  const all = ears.judge(sound.buffer, row.map((r) => entry(r.word)));
  return row.map((r, i) => Object.assign(all[i], r));
}
// Another vowel: the second model is sure of it and has heard the letters, or the first has heard the same one.
const SURE = 4, MAYBE = 2;
function slipped(r, enough) {
  if (!(r.score > 0)) return false;
  const t = reader.tone(r.word), right = expected(r.word);
  if (t && vowels(right, t.heard) === "other" && flesh(t.heard)[r.slot] === r.other) return true;
  return r.score > enough && (r.clean || (r.beside && !!t));
}
function hearAgain() {
  const next = waiting.find((x) => !x.twice);
  if (!ears || !next || mute || want) return;
  // What comes after a word is needed, too, or a pause.
  if (quiet < 0.3 * RATE && total - next.since < 1.4 * RATE) return;
  if (!how.again) { waiting = []; return; }
  const list = waiting, now = new Set(list.map((x) => at(x.word))), twice = new Set(list.filter((x) => x.twice).map((x) => at(x.word)));
  waiting = [];
  for (let k = 0; now.size && k < 3; k++) {
    let last = null;
    for (const x of list) if (now.has(at(x.word))) last = x.word;
    const row = again2(last);
    now.delete(at(last));
    for (const r of row) {
      if (!now.delete(at(r.word)) && at(r.word) !== at(last)) continue;
      if (reader.was(r.word) !== "right") continue;
      const old = twice.has(at(r.word));
      if (!old) paces.push({ count: r.count, long: r.to - r.from });
      if (paces.length > 16) paces.shift();
      if (slipped(r, old ? MAYBE : SURE)) { speak("vowel", r.word, r.said, r.from); if (want) return; }
      // A mere suspicion is often gone once more has been read: it is heard once more, with the next word.
      else if (!old && slipped(r, MAYBE)) waiting.push({ word: r.word, since: total, twice: true });
    }
  }
  // Read so fast that the vowels cannot be told: better said than passed over in silence.
  if (paces.length >= 8 && total - slower > 60 * RATE) {
    const long = paces.reduce((n, x) => n + x.long, 0) / RATE, count = paces.reduce((n, x) => n + x.count, 0);
    if (count > FAST * long) { slower = total; paces = []; __say("fast"); }
  }
}

// ---- Words that were left out

// The reader heard hardly anything of some words, though it heard those beside them. They were left out when the second model,
// too, hears as little of them.
function leftOut(o) {
  if (!ears || want) return false;
  const words = o.gap.slice(o.first, o.last + 1);
  if (o.from < total - pastSize || (mode === "read" && joined && words[0].surah === joined.surah && order(words[0]) <= order(joined))) return false;
  const sound = piece(o.from - 0.05 * RATE, o.to + 0.05 * RATE), heard = ears.unsaid(sound.buffer, o.gap.map(entry), o.first, o.last);
  if (heard.some((h, i) => h + o.heard[i] > (o.clear ? 1.6 : 1) * how.left)) return false;
  if (words.some((w) => wrongs.has(at(w)) || [...doubts.values()].some((d) => d.told && at(d.e.location) === at(w)))) return true;
  for (const w of words) {
    const id = `${number}:left${at(w).replace(/ /g, ":")}`;
    reader.left(w); wrongs.set(at(w), id);
    __say(`note standing omitted_word ${at(w)} ${id} -`);
  }
  return true;
}
// From the reader.
function told(list) {
  for (const o of list) {
    if (!o.gap) continue;
    const at1 = o.gap.slice(o.first, o.last + 1).map(at), w = list.find((x) => x.wrong && at1.includes(at(x.wrong)));
    if (leftOut(o) && w) w.void = true;
  }
  for (const o of list) {
    if (o.gap || o.void) continue;
    if (o.at) {
      const from = word;
      word = o.at;
      // Gone back to an earlier verse, it is read anew.
      if (resumed && (word.surah !== resumed.surah || word.ayah < resumed.ayah)) resumed = null;
      if (o.began) __say(`at acquiring 900 ${at(o.began)}`);
      astray = 0; away = false;
      __say(`at locked 1000 ${at(word)}`);
      moved(from, o.began);
    } else if (o.vowel) {
      speak("vowel", o.vowel, o.heard, total);
      if (want && at(o.vowel) === at(want.word)) return;
    } else if (want) {
      const w = o.right || o.wrong || o.missing;
      if (at(w) !== at(want.word)) continue;
      if (o.right) {
        // The letters are right; whether the vowel is, too, may be plain at once.
        const t = want.voice ? reader.tone(want.word) : null;
        if (t && Math.max(t.mid, t.end) >= Math.min(0.93, how.pause)) { again(voice(t.heard, expected(w))); return; }
        want.done = want.done || { clock };
      }
      else if (!want.done) { again(o.wrong ? spell(o.heard, expected(w)) : ""); return; }
    } else if (o.wrong) {
      const id = `${number}:w${at(o.wrong).replace(/ /g, ":")}`;
      wrongs.set(at(o.wrong), id);
      // The engine may have taken it for a word left out, or added.
      for (const [k, d] of doubts) if (at(d.e.location) === at(o.wrong) && d.e.errorClass !== "skipped_passage") doubts.delete(k);
      __say(`note standing wrong_word ${at(o.wrong)} ${id} ${spell(o.heard, expected(o.wrong)).slice(0, 60) || "-"}`);
    } else if (o.right) {
      if (ears && !mute) waiting.push({ word: o.right, since: total });
      if (!wrongs.has(at(o.right))) continue;
      __say(`note resolved wrong_word ${at(o.right)} ${wrongs.get(at(o.right))} -`);
      wrongs.delete(at(o.right));
    }
  }
}

// ---- Sessions

// A session of the engine: over the whole Quran, or judging what comes after a verse.
function open(from, to) {
  if (session) session.dispose();
  number++;
  clock = quiet = size = 0;
  base = total;
  kept = [];
  doubts = new Map();
  engine = from;
  start = total;
  session = !from ? tilawa.startFreeRecitation({ confirm: { after: "next-word" } })
    : tilawa.startMemorization({ from, to: to || { surah: from.surah, ayah: verses[from.surah] } }, { confirm: { after: "next-word" }, pronunciation: true });
  session.subscribe(heard);
}
const ranges = (s, t) => { const out = []; for (let k = s; k <= t; k++) out.push([k, 1, verses[k]]); return out; };
// What may be said by heart: `[surah, from, to]` for each surah of the passage.
const passage = (n) => ranges(n[0], n[2]).map(([s, a, b]) => [s, s === n[0] ? n[1] : a, s === n[2] ? n[3] : b]);

function begin(command) {
  if (!tilawa) return;
  const p = command.split(" "), n = p.slice(1).map(Number), before = want;
  want = null; good = total; astray = 0; away = false; rested = true;
  turn = null; waiting = [];
  if (p[0] === "hold") { if (session) session.dispose(); session = null; want = before; __say("begun"); return; }
  if (p[0] === "fix") { mend(p, n); return; }
  mode = p[0]; word = joined = resumed = null; wrongs = new Map(); voiced = new Map(); fresh = total;
  if (mode === "read") {
    reader.open(ranges(n[0], n[2]), { surah: n[0], from: n[1], last: n[2], to: n[3] }, true);
    open(null);
  } else if (mode === "test") {
    reader.open(passage(n), { surah: n[0], from: n[1], to: n[1] + 1 }, false);
    open({ surah: n[0], ayah: n[1] }, { surah: n[2], ayah: n[3] });
  } else open(null);
  known = total;
  __say("begun");
}

// What was heard after that moment.
function after(moment) {
  const out = [];
  for (let i = kept.length - 1, t = clock; i >= 0 && t > moment; i--) { out.unshift(kept[i]); t -= kept[i].length; }
  return out;
}

async function replay(sound) {
  mute = true;
  for (const x of sound) base -= x.length;
  try { for (const x of sound) if (session) await give(x); } finally { mute = false; }
}

function push(pcm) {
  if (session) guard(give(new Float32Array(pcm)));
}

async function give(x) {
  const s = session;
  let loudest = 0;
  for (let i = 0; i < x.length; i += 4) { const v = x[i] < 0 ? -x[i] : x[i]; if (v > loudest) loudest = v; }
  // Microphones differ: what counts as a voice is measured by the voice that is heard, and by the noise of the room.
  if (!mute) still = loudest < still ? loudest : still + (loudest - still) * 0.01;
  quiet = loudest > Math.max(0.0008, Math.min(0.5 * loud, Math.max(0.15 * loud, 2 * still))) ? 0 : quiet + x.length;
  clock += x.length;
  if (!mute) {
    total += x.length;
    if (ears) { past.push(x); pastSize += x.length; while (pastSize - past[0].length > 14 * RATE) pastSize -= past.shift().length; }
  }
  kept.push(x);
  size += x.length;
  while (size - kept[0].length > KEEP) size -= kept.shift().length;
  await s.pushAudio(x, RATE);
  if (s !== session) return;
  const list = heardIn(s);
  if (mode === "find") return;
  if (list.length && !mute) loud += (loudest - loud) * 0.2;
  if ((!quiet || list.length) && !mute) astray += x.length;
  if (list.length) { rested = false; told(reader.hear(list)); }
  else if (!rested && quiet >= 0.7 * RATE) { rested = true; told(reader.pause()); }
  if (mute) return;
  if (!reader.lost) { astray = 0; good = total; }
  else if (mode === "read" && await sought()) return;
  if (want) { await waited(quiet < 0.3 * RATE ? x.length : 0); return; }
  // Not in this surah, and not found yet: the user is told that it is being looked for.
  if (mode === "read" && !away && astray > 10 * RATE) { away = true; __say("away"); }
  hearAgain();
  judge();
  await catchUp();
}

// The sounds that are new since the last time.
function heardIn(s) {
  const out = [];
  for (const c of s.evidence().splice(0)) for (const k of c.phonemes) {
    const from = base + k.start * c.frameMs * RATE / 1000, to = base + k.end * c.frameMs * RATE / 1000;
    // Heard again it may lie a little elsewhere: its middle decides.
    if (mode === "find" || (from + to) / 2 <= known) continue;
    known = to;
    out.push({ p: k.p, conf: k.conf, from, to });
  }
  return out;
}

// What the engine found left out or added is told when it is not taken back in this time.
function judge() {
  for (const [id, d] of doubts) {
    const patience = d.e.errorClass === "skipped_passage" ? 2.4 : d.e.errorClass === "omitted_word" ? 1.6 : 1.2;
    if (d.told || d.e.confidence < 0.8 || !(d.due || clock - d.clock >= patience * RATE)) continue;
    if (passed(d.e)) { doubts.delete(id); continue; }
    if (early(d.e)) continue;
    d.told = true;
    note("standing", d.e, id);
  }
}

// ---- The engine is kept where the reader is

let turn = null;   // the verse the engine is to begin again with

function moved(from, began) {
  if (mode === "test" || want || (turn && turn.surah === word.surah)) return;
  // Found, gone on into the next surah, or gone elsewhere in this one; some verses left out are for the checker to tell.
  if (!engine || !from || from.surah !== word.surah || word.ayah < from.ayah || word.ayah > from.ayah + 10) { const v = !from && began ? began : word; turn = { surah: v.surah, ayah: v.ayah, from: good, since: total }; }
}
async function catchUp() {
  // Begun again in the middle of a word it would lose some of it: that waits for a pause.
  if (!turn || !session || (quiet < 0.3 * RATE && total - turn.since < 12 * RATE)) return;
  const v = turn, sound = engine ? after(clock - 1 * RATE) : after(Math.max(clock - 20 * RATE, v.from - base));
  turn = null;
  open({ surah: v.surah, ayah: v.ayah });
  await replay(sound);
}

// Something else is read: once the reader finds it in the Quran, it is followed there.
async function sought() {
  const v = reader.elsewhere();
  if (!v) return false;
  if (want) { want = null; reader.resume(); __say("onward"); }
  word = null; turn = null; waiting = []; astray = 0; away = false; wrongs = new Map(); voiced = new Map(); doubts = new Map();
  engine = null;   // it begins again there, with what was heard since
  joined = v.now;
  told(reader.go(v));
  if (!turn) turn = { surah: v.surah, ayah: v.ayah, from: good, since: total };
  return true;
}

// ---- Reading it again

function mend(p, n) {
  const w = { surah: n[0], ayah: n[1], word: n[2] }, heart = p[6] === "test", sound = session ? after(clock - 2 * RATE) : [];
  // Told for its vowels or a letter: they are waited for, too.
  const voice = /:(vowel|letter|word)/.test(wrongs.get(at(w)) || "");
  want = { word: w, done: null, added: null, off: 0, voice };
  fresh = total; voiced = new Map(); waiting = [];
  mode = heart ? "test" : "read";
  // The reader goes on with the verses it has, when the word is among them.
  const on = !!sound.length && !quiet;
  if (!reader.expect(w, on)) {
    reader.open(heart ? passage([n[0], n[1], n[3], n[4]]) : ranges(n[0], n[0]), null, !heart);
    reader.expect(w, on);
  }
  word = null; turn = null; known = total; wrongs.delete(at(w));
  open({ surah: w.surah, ayah: w.ayah }, heart ? { surah: n[3], ayah: n[4] } : null);
  __say("begun");
  if (sound.length) guard(replay(sound));
}

async function waited(spoken) {
  const w = want;
  if (w.added && clock - w.added.clock >= RATE) { again(spell(w.added.e.observed || "", "")); return; }
  // Told for a vowel: the second model hears it at once.
  if (w.voice && w.done && !w.sure && !w.heard && ears && how.again && (quiet >= 0.3 * RATE || clock - w.done.clock >= 1.2 * RATE)) {
    w.heard = true;
    const r = again2(w.word).find((r) => at(r.word) === at(w.word));
    if (r && slipped(r, SURE)) { again(voice(r.said, expected(w.word))); return; }
    if (r && r.clean && r.score < -3) w.sure = true;
  }
  // Read right: an added word would have come up by now.
  if (w.done && (w.voice && !w.sure ? clock - w.done.clock >= 2.6 * RATE || quiet >= 0.8 * RATE : clock - w.done.clock >= 0.4 * RATE || quiet >= 0.3 * RATE)) {
    want = null; resumed = w.word;
    reader.resume();
    __say("mended");
    return;
  }
  // Goes on reading without it.
  if (!w.done && word && order(word) > order(w.word) + 2) { w.off += spoken; if (w.off >= 12 * RATE) { want = null; reader.resume(); __say("onward"); } }
  else w.off = 0;
}

// `again <what was heard, or ->`: it was read, and still not right.
function again(said) {
  want.added = want.done = null; want.off = 0; want.heard = want.sure = false;
  reader.expect(want.word);
  __say("again " + (said.slice(0, 60) || "-"));
}

// ---- A word as a reciter reads it

// `cut <surah> <ayah> <from> <to>`, the recording of the verse and the file to write, with tabs between them; answers `cut done`
// or `cut none`. The words are cut out of the reciter's own reading: the engine hears the recording, and its sounds are laid along the words.
async function cut(line) {
  const p = line.split("\t"), n = p[0].split(" ").slice(1).map(Number), told = __tape(p[1]);
  const pcm = told && new Float32Array(told);
  if (!pcm || !tilawa) { __say("cut none"); return; }
  // Of a long verse only the part around the word is heard: about where its sounds are.
  const all = (lines.get(n[0] * 1000 + n[1]) || []).map((k) => sounds[k][1].length), sum = (a) => a.reduce((x, y) => x + y, 0);
  const guess = sum(all.slice(0, n[3] - 1)) / Math.max(1, sum(all)) * pcm.length, reach = 14 * RATE;
  const from = pcm.length < 2.4 * reach ? 0 : Math.max(0, Math.round(guess - reach)), to = from ? Math.min(pcm.length, Math.round(guess + reach)) : pcm.length < 2.4 * reach ? pcm.length : Math.round(guess + reach);
  const s = tilawa.startFreeRecitation({ confirm: { after: "next-word" } }), list = [];
  const take = () => { for (const c of s.evidence().splice(0)) for (const k of c.phonemes) list.push({ p: k.p, a: from / RATE + k.start * c.frameMs / 1000, b: from / RATE + k.end * c.frameMs / 1000, conf: k.conf }); };
  for (let i = from; i < to; i += RATE) { await s.pushAudio(pcm.slice(i, Math.min(to, i + RATE)), RATE); take(); }
  await s.end(); take(); s.dispose();
  list.sort((x, y) => x.a - y.a);
  const w = reader.spans(n[0], n[1], list), a = w[n[2]], b = w[n[3]];
  // Not all of it was found: better the whole verse than half a word.
  if (!a || !b || a[2] < 0.6 || b[2] < 0.6) { __say("cut none"); return; }
  const first = list[a[0]], last = list[b[1]], before = list[a[0] - 1], next = list[b[1] + 1];
  // The quietest moment between the two sounds.
  const still = (a, b) => {
    let least = 1e9, best = (a + b) / 2;
    for (let x = a; x <= b; x += 0.005) { let e = 0; const i = Math.max(0, Math.round((x - 0.008) * RATE)); for (let k = i; k < i + 256 && k < pcm.length; k++) e += pcm[k] * pcm[k]; if (e < least) { least = e; best = x; } }
    return best;
  };
  let start = before && first.a - before.b < 0.3 ? still(before.b, first.a) : first.a - 0.12;
  // Joined to the word before it, the article has lost its vowel; that word's own, when it is the same, stands for it.
  if (before && before.p === "a" && first.p === "ل" && first.a - before.b < 0.3) start = before.a - 0.01;
  const end = next && next.a - last.b < 0.3 ? still(last.b, next.a) : last.b + 0.25;
  __say(__clip(p[2], start, end) ? "cut done" : "cut none");
}

// What is still open is decided, then `ended`.
function finish() {
  const s = session;
  if (!s) { __say("ended"); return; }
  guard(s.end().then(() => {
    if (s === session && (mode === "read" || mode === "test") && !want) {
      told(reader.hear(heardIn(s)));
      for (const x of waiting) x.since = -1e9;
      hearAgain();
      // A word that was cut off in the middle is not judged.
      if (quiet >= 0.2 * RATE) told(reader.pause());
    }
    session = null;
    s.dispose();
    __say("ended");
  }));
}
