// The reader (reader.js) against verses of the Quran, sound by sound, as the engine would hear them.
// Runs in any JavaScript engine that has `read(path)` and `print(line)`, after reader.js, from the project's folder.
"use strict";
const asset = JSON.parse(read("tools/ear/tilawa/ref-v6-45.json"));
const rows = new Map(asset.packedAyahs.map((v) => [v[0] * 1000 + v[1], v]));
const many = (s) => asset.packedAyahs.filter((v) => v[0] === s).length;
// The sounds of some words of a verse, all of it when none are named.
const say = (s, a, from = 1, to = 999) => rows.get(s * 1000 + a)[2].slice(from - 1, to).map((k) => asset.dict[k][1]);
const sounds = (words) => Array.from(words.join("").replace(/§/g, ""), (p) => ({ p, conf: 0.97 }));
const key = (w) => `${w.surah}:${w.ayah}:${w.word}`;

const r = makeReader(asset);
let all = [];
function reads(...words) { for (const k of sounds(words.flat())) all.push(...r.hear([k])); }
function stops() { all.push(...r.pause()); }
function whole(s, from, to) { r.open([[s, 1, many(s)]], { surah: s, from, to }, true); all = []; }
const places = () => all.filter((o) => o.at).map((o) => key(o.at));
const wrongs = () => all.filter((o) => o.wrong).map((o) => key(o.wrong));
const rights = () => all.filter((o) => o.right).map((o) => key(o.right));

let failed = 0, count = 0;
function test(name, f) { count++; try { f(); print("ok    " + name); } catch (e) { failed++; print("FAIL  " + name + ": " + e.message); } }
function same(a, b, what = "") { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${what} ${x} is not ${y}`); }
function holds(x, what) { if (!x) throw new Error(what); }

test("every word is followed in its turn, and none is wrong", () => {
  whole(36, 1, 12);
  for (let a = 1; a <= 12; a++) reads(say(36, a));
  const p = places(), end = `36:12:${rows.get(36012)[2].length}`;
  same(p[p.length - 1], end);
  same(wrongs(), []);
  let words = 0; for (let a = 3; a <= 11; a++) words += rows.get(36000 + a)[2].length;
  same(new Set(p.filter((k) => { const a = +k.split(":")[1]; return a >= 3 && a <= 11; })).size, words, "words shown");
});

test("the same words in another surah do not take the reading there", () => {
  // «الحمد لله رب العالمين»: 1:2, and the ends of 10:10, 37:182, 39:75 and 40:65. «الم» and «ذلك الكتاب» are elsewhere too.
  for (const [s, a] of [[37, 180], [39, 74], [40, 64], [10, 9], [6, 44]]) {
    whole(s, a, a + 2);
    for (let k = a; k <= Math.min(a + 2, many(s)); k++) reads(say(s, k));
    holds(places().length > 10, "nothing was followed in " + s);
    holds(places().every((k) => k.startsWith(s + ":")), "left surah " + s + ": " + places().join(" "));
    same(wrongs(), []);
  }
});

test("a verse of another surah, read in the middle, is not followed there", () => {
  whole(67, 1, 5);
  reads(say(67, 1), say(67, 2));
  reads(say(36, 2), say(36, 3), say(36, 4), say(36, 5), say(36, 6));
  holds(r.lost, "it does not say that it is lost");
  holds(places().every((k) => k.startsWith("67:")), "left the surah");
  reads(say(67, 3), say(67, 4));
  same(places().pop(), `67:4:${rows.get(67004)[2].length}`);
});

test("in a long surah, a phrase that stands elsewhere in it does not take the reading far away", () => {
  whole(2, 2, 5);
  reads(say(2, 2), say(2, 3));
  for (let a = 1; a <= 4; a++) reads(say(67, a));   // «وهو على كل شيء قدير» and others stand in al-Baqarah too
  holds(places().every((k) => +k.split(":")[1] < 8), "went to " + places().join(" "));
  // Who does go elsewhere in it is found again.
  reads(say(2, 255));
  holds(places().some((k) => k.startsWith("2:255:")), "did not follow to 2:255");
});

test("what is read is not looked for far from the open page before it is certain", () => {
  whole(2, 2, 5);
  for (let a = 1; a <= 4; a++) reads(say(67, a));
  same(places(), []);
  // Read from another page of the surah, it is found there, if somewhat later.
  whole(2, 2, 5);
  reads(say(2, 255));
  holds(places().length > 20 && places().every((k) => k.startsWith("2:255:")), "2:255 was not followed: " + places().join(" "));
  same(wrongs(), []);
});

test("any surah of the open page may be read", () => {
  for (const s of [112, 113, 114]) {
    r.open([[112, 1, 4], [113, 1, 5], [114, 1, 6]], { surah: 112, from: 1, last: 114, to: 6 }, true); all = [];
    for (let a = 1; a <= many(s); a++) reads(say(s, a));
    holds(places().length && places().every((k) => k.startsWith(s + ":")), s + ": " + places().join(" "));
    same(all.find((o) => o.began).began.ayah, 1, "began");
    same(wrongs(), []);
  }
});

test("a verse that begins like the one before it is waited for in its own place", () => {
  whole(67, 1, 5);
  reads(say(67, 1), say(67, 2), say(67, 3, 1, 1), say(6, 1, 9, 9), say(67, 3, 3, 5));
  holds(r.expect({ surah: 67, ayah: 3, word: 2 }), "unknown word"); all = [];
  reads(say(67, 3, 6, 9)); stops();   // what was still being said
  reads(say(67, 3));
  holds(rights().includes("67:3:2"), "not taken for right: " + places().join(" "));
  same(wrongs(), []);
});

test("at its end the next surah is read, with the basmala between them or not", () => {
  for (const between of [say(1, 1), []]) {
    whole(112, 1, 4);
    for (let a = 1; a <= 4; a++) reads(say(112, a));
    stops(); reads(between); stops();
    for (let a = 1; a <= 5; a++) reads(say(113, a));
    stops(); reads(between);
    for (let a = 1; a <= 6; a++) reads(say(114, a));
    holds(places().includes("113:3:2"), "did not go on: " + places().join(" "));
    same(places().pop(), "114:6:3");
    same(wrongs(), []);
  }
});

test("stopping at the end of a surah does not open the next one", () => {
  for (const [s, tail] of [[109, "iءi"], [112, "aءu"], [110, "ā"], [1, "aلi"]]) {
    whole(s, 1, many(s));
    for (let a = 1; a <= many(s); a++) reads(say(s, a));
    reads([tail]); stops();
    holds(places().every((k) => k.startsWith(s + ":")), "left surah " + s + ": " + places().join(" "));
  }
});

test("another word in the place of the right one is wrong, wherever it stands", () => {
  // 2:2..5, a word changed for another of the Quran.
  const other = [[2, 7, 3, 124, 11], [3, 8, 2, 9, 1], [4, 12, 2, 13, 3], [5, 8, 23, 1, 3]];
  for (const [a, w, s2, a2, w2] of other) {
    whole(2, 2, 5);
    for (let k = 2; k <= 5; k++) { const t = say(2, k); if (k === a) t[w - 1] = say(s2, a2, w2, w2)[0]; reads(t); }
    stops();
    same(wrongs(), [`2:${a}:${w}`]);
  }
});

test("a word put right at once is not wrong", () => {
  whole(2, 2, 5);
  reads(say(2, 2), say(2, 3, 1, 7), say(2, 4, 3, 3), say(2, 3, 8, 8), say(2, 4));
  same(wrongs(), []);
});

test("begun again after a stop, the words are followed again", () => {
  whole(67, 1, 5);
  reads(say(67, 1), say(67, 2, 1, 8)); stops();
  reads(say(67, 2));
  const p = places();
  holds(p.lastIndexOf("67:2:3") > p.indexOf("67:2:7"), "it did not go back: " + p.join(" "));
  same(p.pop(), `67:2:${rows.get(67002)[2].length}`);
  same(wrongs(), []);
});

test("the word that is waited for is heard with the verse, from the word on, or alone", () => {
  const word = { surah: 2, ayah: 3, word: 8 };
  const ways = { verse: say(2, 3).concat(say(2, 4, 1, 2)), before: say(2, 3, 6, 8), after: say(2, 3, 8, 8).concat(say(2, 4, 1, 3)), alone: say(2, 3, 8, 8) };
  for (const k in ways) {
    whole(2, 2, 5); reads(say(2, 2), say(2, 3));
    holds(r.expect(word), "unknown word"); all = [];
    reads(ways[k]); stops();
    holds(rights().includes("2:3:8"), k + ": not taken for right");
    same(wrongs(), [], k);
  }
  const bad = { verse: say(2, 3, 1, 7).concat(say(2, 4, 3, 3), say(2, 4, 1, 3)), alone: say(2, 4, 3, 3) };
  for (const k in bad) {
    whole(2, 2, 5); reads(say(2, 2), say(2, 3));
    r.expect(word); all = [];
    reads(bad[k]); stops();
    same(wrongs(), ["2:3:8"], k); holds(!rights().includes("2:3:8"), k + ": taken for right");
  }
  whole(2, 2, 5); reads(say(2, 2), say(2, 3));
  r.expect({ surah: 2, ayah: 3, word: 6 }); all = [];
  reads(say(2, 3, 1, 5), say(2, 3, 7, 8), say(2, 4, 1, 2));
  same(all.filter((o) => o.missing).map((o) => key(o.missing)), ["2:3:6"], "left out again");
});

// Where the reading is found in the whole Quran, once the reader is lost.
const found = () => { const v = r.lost && r.elsewhere(); return v ? `${v.surah}:${v.ayah}` : null; };

test("whoever has finished a surah and reads any other is followed there", () => {
  for (const [s, t] of [[103, 67], [109, 103], [112, 36], [114, 18], [1, 78], [59, 61]]) {   // 59 and 61 begin with the same verse
    const end = many(s);
    whole(s, Math.max(1, end - 2), end);
    for (let a = Math.max(1, end - 2); a <= end; a++) reads(say(s, a));
    stops();
    holds(r.over && !r.lost, "the end of " + s + " is not seen");
    reads(say(1, 1));
    same(found(), null, "the basmala alone");
    let at = null;
    for (let a = 1; a <= 4 && !at; a++) { reads(say(t, a)); at = found(); }
    holds(at && at.startsWith(t + ":"), `${t} after ${s} is not found: ${at}`);
    if (t !== 61) same(wrongs(), []);
  }
});

test("read as people do, with sounds lost and a wrong word, another surah is found in its first verse and the word is told at the pause", () => {
  whole(103, 1, 3);
  for (let a = 1; a <= 3; a++) reads(say(103, a));
  stops();
  reads(say(1, 1));
  let v = null;
  const hears = (words) => { for (const k of sounds(words)) { all.push(...r.hear([k])); if (!v && r.lost && (v = r.elsewhere())) all.push(...r.go(v)); } };
  const slurred = say(67, 1, 1, 8).map((w, i) => (i === 0 ? w.slice(2) : i === 2 ? w.replace("iyadihi", "ad") : w));
  hears(slurred);
  hears(["عalīم"]);
  stops();
  same(v && `${v.surah}:${v.ayah}`, "67:1", "found");
  same(wrongs(), ["67:1:9"]);
});

test("who goes back to a verse read before is followed there within a few words, also when some sounds are lost", () => {
  for (const [s, from, to, back] of [[67, 1, 9, 2], [2, 30, 38, 31], [18, 1, 12, 2], [36, 13, 24, 14]]) {
    for (const lost of [0, 5]) {
      whole(s, from, from + 5);
      for (let a = from; a <= to; a++) reads(say(s, a));
      stops();
      const all0 = all.length;
      let n = 0, at = 0;
      for (const k of sounds(say(s, back))) { n++; if (lost && n % lost === 0) continue; all.push(...r.hear([k])); if (!at && r.place.ayah === back) at = n; }
      holds(at > 0 && at <= 40, `${s}:${back} was found after ${at} sounds`);
      reads(say(s, back + 1));
      same(places().pop(), `${s}:${back + 1}:${rows.get(s * 1000 + back + 1)[2].length}`);
      same(all.slice(all0).filter((o) => o.wrong), [], "wrong");
    }
  }
});

test("a verse further on that begins like a wrong word does not take the reading there", () => {
  whole(2, 2, 5);
  const t = say(2, 3);
  t[7] = say(2, 9, 1, 1)[0];
  reads(say(2, 2), t, say(2, 4));
  holds(places().every((k) => +k.split(":")[1] <= 5), "it went to " + places().pop());
  same(wrongs(), ["2:3:8"]);
});

test("another vowel in a word is told at a pause, and the word as it is has none", () => {
  whole(67, 1, 5);
  reads(say(67, 1)); stops();
  reads(say(67, 2, 1, 1), ["خuلaقa"]);
  stops();
  same(all.filter((o) => o.vowel).map((o) => key(o.vowel)), ["67:2:2"]);
  holds(r.tone({ surah: 67, ayah: 2, word: 2 }).mid > 0.9, "not heard");
  whole(67, 1, 5);
  for (let a = 1; a <= 5; a++) { reads(say(67, a)); stops(); }
  same(all.filter((o) => o.vowel), []);
});

test("the verse of the word that is waited for is read again, though the next begins with the same words", () => {
  whole(67, 1, 5);
  reads(say(67, 1), say(67, 2, 1, 4));
  holds(r.expect({ surah: 67, ayah: 2, word: 2 }), "not there");
  reads(say(67, 2, 5)); stops();
  all = [];
  reads(say(67, 2, 1, 4));
  holds(rights().includes("67:2:2"), "not told right: " + places().join(" "));
  holds(places().every((k) => k.startsWith("67:2:")), "went to " + places().join(" "));
});

test("the word that is waited for may be said alone: right, with a breath after it, with another vowel, or as another word", () => {
  const w = { surah: 67, ayah: 2, word: 2 };
  const alone = (s) => { r.expect(w); all = []; reads([s]); stops(); };
  whole(67, 1, 5);
  reads(say(67, 1), say(67, 2, 1, 4)); stops();
  alone("خaلaقa"); same(rights(), ["67:2:2"]);
  alone("خaلaق"); same(rights(), ["67:2:2"]);
  alone("خaلaقaه"); same(rights(), ["67:2:2"]);
  alone("خuلiقaه"); same([rights().length, all.filter((o) => o.vowel).length], [0, 1]);
  alone("ذaكaʀa"); same(wrongs(), ["67:2:2"]);
  // A sound beside it that was hardly heard, and one that was heard well.
  const beside = (conf) => { r.expect(w); all = []; all.push(...r.hear(sounds(["خaلaقa"]).concat([{ p: "ع", conf }]))); stops(); };
  beside(0.55); same(rights(), ["67:2:2"]);
  beside(0.99); same(rights(), []);
  // The voice was still reading on when it was stopped: that was no try.
  r.expect(w, true); all = []; reads(["ذaكaʀa"]); stops();
  same(wrongs(), []);
  // When only words are judged, the vowel does not hold it up.
  const was = r.T.vowel; r.T.vowel = 9;
  alone("خuلiقa"); same(rights(), ["67:2:2"]);
  r.T.vowel = was;
});

test("the words of a recording are found among its sounds", () => {
  whole(2, 2, 2);
  const list = [], ends = [];
  for (const s of say(2, 2)) { for (const k of sounds([s])) list.push(k); ends.push(list.length); }
  const w = r.spans(2, 2, list);
  for (let i = 1; i <= ends.length; i++) holds(w[i] && w[i][0] === (ends[i - 2] || 0) && w[i][2] === 1, "word " + i + ": " + w[i]);
});

test("a surah left in the middle for another is found there, once enough of it was read", () => {
  whole(2, 2, 5);
  reads(say(2, 2), say(2, 3));
  reads(say(67, 1, 1, 4));
  same(found(), null, "four words");
  reads(say(67, 1, 5), say(67, 2), say(67, 3));
  holds(r.lost, "it does not say that it is lost");
  same(found() !== null, true, "found");
});

test("a verse mixed up with one like it in another surah does not take the reading there", () => {
  // The verse that is read, and one like it elsewhere, as far as they are alike.
  for (const [s, a, t, b, words] of [[2, 49, 7, 141], [2, 58, 7, 161], [2, 62, 5, 69], [6, 151, 17, 31, 8], [2, 173, 16, 115], [3, 51, 19, 36]]) {
    whole(s, a - 1, a + 1);
    reads(say(s, a - 1));
    const heard = say(t, b, 1, words);
    for (let i = 0; i < heard.length; i++) { reads([heard[i]]); same(found(), null, `${s}:${a} read as ${t}:${b}, word ${i + 1}`); }
    reads(say(s, a + 1));
    holds(places().pop().startsWith(`${s}:${a + 1}:`), `not back in ${s}:${a + 1}: ${places().pop()}`);
  }
});

test("a passage said by heart is not left", () => {
  r.open([[78, 6, 16]], { surah: 78, from: 6, to: 7 }, false); all = [];
  for (let a = 6; a <= 20; a++) reads(say(78, a));
  same(places().pop(), "78:16:2");
  same(all.find((o) => o.began).began, { surah: 78, ayah: 6, word: 1 }, "began");
});

// Sounds with their times, as the helper gives them: each lasts a tenth of a second.
let time = 0;
function timed(...words) { for (const k of sounds(words.flat())) { time += 1600; all.push(...r.hear([{ p: k.p, conf: k.conf, from: time - 1600, to: time }])); } }

test("the words before a word are known with their times, one after the other", () => {
  whole(36, 1, 12); time = 0;
  for (let a = 2; a <= 4; a++) timed(say(36, a));
  const w = { surah: 36, ayah: 3, word: 3 }, x = r.row(w, 1e9);
  same(x.map((k) => key(k.word)), ["36:2:1", "36:2:2", "36:3:1", "36:3:2", "36:3:3", "36:4:1"]);
  for (let i = 1; i < x.length; i++) holds(x[i].from >= x[i - 1].to && x[i].to > x[i].from, "times " + JSON.stringify(x));
  same(r.row(w, 1).map((k) => key(k.word)), ["36:3:3", "36:4:1"], "short");
  same(r.row({ surah: 36, ayah: 9, word: 1 }, 1e9), [], "not read");
});

test("the times go along to another surah", () => {
  whole(36, 1, 12); time = 0;
  timed(say(36, 2)); timed(say(36, 3));
  let v = null;
  for (let a = 1; a <= 5 && !v; a++) for (const w of say(67, a)) { timed([w]); if (!v) v = r.elsewhere(); if (v) break; }
  holds(v && v.surah === 67, "not found");
  all = []; all.push(...r.go(v));
  const last = rights().pop().split(":").map(Number);
  holds(r.row({ surah: last[0], ayah: last[1], word: last[2] }, 1e9).length === 2, "no times");
});

const lost = (o) => o.gap.slice(o.first, o.last + 1).map(key);
test("words that were not heard are asked about, again with one more word after them, and no more", () => {
  whole(36, 1, 12); time = 0; all = [];
  timed(say(36, 2)); timed(say(36, 3, 1, 1)); timed(say(36, 3, 3)); timed(say(36, 4));
  const g = all.filter((o) => o.gap);
  holds(g.length >= 1 && g.length <= 2, JSON.stringify(g));
  for (const o of g) { same(lost(o), ["36:3:2"]); holds(o.to > o.from && o.heard.length === 1 && o.heard[0] < 0.4, JSON.stringify(o)); }
  r.left({ surah: 36, ayah: 3, word: 2 });
  same(r.was({ surah: 36, ayah: 3, word: 2 }), "missing");
});

test("a verse that begins like the one before it is not taken for words left out", () => {
  for (const [s, a] of [[23, 5], [78, 11]]) {
    whole(s, a - 4, a + 6); time = 0; all = [];
    for (let i = a; i < a + 3; i++) timed(say(s, i));
    same(all.filter((o) => o.gap && lost(o).some((k) => Number(k.split(":")[1]) < a)).length, 0, `${s}:${a}`);
  }
});

test("after a word was said again, the next one left out is asked about, in the next verse too", () => {
  whole(36, 1, 12); time = 0; all = [];
  timed(say(36, 2)); timed(say(36, 3, 1, 1));
  r.expect({ surah: 36, ayah: 3, word: 2 }); timed(say(36, 3, 2, 2)); r.resume();
  timed(say(36, 3, 3)); timed(say(36, 4, 2)); timed(say(36, 5));
  const g = all.filter((o) => o.gap);
  holds(g.length >= 1, "not asked");
  for (const o of g) same(lost(o), ["36:4:1"]);
});

test("a word left out before the last one of a breath is asked about", () => {
  whole(67, 1, 5); time = 0; all = [];
  timed(say(67, 1)); timed(say(67, 2, 1, 9)); timed(say(67, 2, 11)); all.push(...r.pause());
  holds(all.some((o) => o.gap && lost(o).join() === "67:2:10"), JSON.stringify(all.slice(-4)));
});

test("another word at the end of a breath is a wrong word, not one left out", () => {
  whole(67, 1, 5); time = 0; all = [];
  timed(say(67, 1, 1, 8)); timed(say(2, 29, 19)); all.push(...r.pause());
  holds(all.some((o) => o.wrong && key(o.wrong) === "67:1:9") && !all.some((o) => o.gap), JSON.stringify(all.slice(-4)));
});

test("nothing is asked where every word is read", () => {
  whole(36, 1, 12); time = 0; all = [];
  for (let a = 2; a <= 9; a++) timed(say(36, a));
  same(all.filter((o) => o.gap).length, 0);
});

print(`${count - failed} of ${count} passed`);
if (failed) throw new Error("some did not pass");
