// The second listener (vowels.js) with a model that hears what it is told to. Runs like reader_test.js, after vowels.js.
"use strict";
const asset = JSON.parse(read("tools/ear/tilawa/ref-v6-45.json"));
const rows = new Map(asset.packedAyahs.map((v) => [v[0] * 1000 + v[1], v]));
const entries = (s, a, from = 1, to = 999) => rows.get(s * 1000 + a)[2].slice(from - 1, to).map((k) => asset.dict[k]);
const SIGNS = Array.from("ءبتثجحخدذرزسشصضطظعغفقكلمنهويا\u06E6\u06E5\u064E\u064F\u0650\u06EAـٲڇں\u06FE\u06DC\u0619"), M = SIGNS.length + 1;
const LONG = { "\u064E": "ا", "\u0650": "\u06E6", "\u064F": "\u06E5" };

// Every sign for three frames and a blank after it; `also` is what the last vowel it doubts may have been, and how likely.
let hears = "", also = null;
const v = makeVowels(() => {
  const x = Array.from(hears).filter((c) => c !== " "), T = x.length * 4 + 4, lp = new Float32Array(T * M).fill(-12);
  for (let t = 0; t < T; t++) lp[t * M] = -0.01;
  x.forEach((c, i) => { for (let k = 0; k < 3; k++) { const t = 2 + i * 4 + k; lp[t * M] = -9; lp[t * M + SIGNS.indexOf(c) + 1] = -0.01; if (also && i === also.i) { lp[t * M + SIGNS.indexOf(c) + 1] = -0.7; lp[t * M + SIGNS.indexOf(also.c) + 1] = -0.7; } } });
  return [{ data: lp.buffer }];
}, () => new ArrayBuffer(320 * 10));
const judge = (words, what, doubt = null) => { hears = what; also = doubt; return v.judge(null, words); };

let failed = 0, count = 0;
function test(name, f) { count++; try { f(); print("ok    " + name); } catch (e) { failed++; print("FAIL  " + name + ": " + e.message); } }
function same(a, b, what = "") { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${what} ${x} is not ${y}`); }
function holds(x, what) { if (!x) throw new Error(what); }

const HAMD = entries(1, 2);
const RIGHT = "ءَلحَمدُ لِللَااهِ رَببِ لعَاالَمِ\u06E6ن";

test("what is read right is right in every word", () => {
  const r = judge(HAMD, RIGHT);
  same(r.length, 4);
  for (const x of r) holds(x.score < 0, `${x.said} ${x.score}`);
  holds(r[0].clean && r[2].clean, "letters");
});

test("another vowel is found, in its word and place", () => {
  const r = judge(HAMD, RIGHT.replace("حَمدُ", "حَمدِ"));
  holds(r[0].score > 4 && r[0].other === "i" && r[0].clean && r[0].beside, JSON.stringify(r[0]));
  same(r[0].slot, 5);
  holds(r[0].said.endsWith("i"), r[0].said);
  for (const x of r.slice(1)) holds(x.score < 0, `${x.said} ${x.score}`);
});

test("another vowel in the middle of a word, and a long one", () => {
  const r = judge(HAMD, RIGHT.replace("رَببِ", "رُببِ"));
  holds(r[2].score > 4 && r[2].other === "u" && r[2].slot === 1, JSON.stringify(r[2]));
  const l = judge(HAMD, RIGHT.replace("مِ\u06E6ن", "مُ\u06E5ن"));
  holds(l[3].score > 4 && l[3].other === "u" && l[3].said.includes("ū"), JSON.stringify(l[3]));
});

test("a word stopped at without its last vowel is right", () => {
  const r = judge(HAMD.slice(0, 3), "ءَلحَمدُ لِللَااهِ رَبب");
  for (const x of r) holds(x.score <= 0, `${x.said} ${x.score}`);
});

test("a vowel that may be either is not sure", () => {
  const r = judge(HAMD, RIGHT, { i: Array.from(RIGHT.replace(/ /g, "")).indexOf("\u064F"), c: "\u0650" });
  holds(Math.abs(r[0].score) < 1, JSON.stringify(r[0]));
});

test("letters that were not heard are said not to be", () => {
  const r = judge(HAMD, RIGHT.replace("حَمدُ", "كَفتِ"));
  holds(!r[0].clean && !r[0].beside, JSON.stringify(r[0]));
});

test("nothing heard is no slip", () => {
  for (const x of judge(HAMD, "")) holds(!(x.score > 0), JSON.stringify(x));
});

const unsaid = (what, words, from, to) => { hears = what; also = null; return v.unsaid(null, words, from, to); };
test("nothing is heard of a word that was left out", () => {
  const one = unsaid("ءَلحَمدُ رَببِ", HAMD.slice(0, 3), 1, 1);
  holds(one.length === 1 && one[0] < 0.1, JSON.stringify(one));
  const two = unsaid("ءَلحَمدُ لعَاالَمِ\u06E6ن", HAMD, 1, 2);
  holds(two.length === 2 && Math.max(...two) < 0.35, JSON.stringify(two));
});

test("nor when those beside it were heard badly", () => {
  const one = unsaid("ءَلحَد رَبِ", HAMD.slice(0, 3), 1, 1);
  holds(one[0] < 0.35, JSON.stringify(one));
});

test("nor when the next one is like it", () => {
  const one = unsaid("وَهُوَ لغَفُ\u06E5ر", entries(67, 2, 9, 11), 1, 1);
  holds(one[0] < 0.6, JSON.stringify(one));
});

test("a word that was read, right or not, is heard", () => {
  for (const how of [RIGHT, RIGHT.replace("رَببِ", "رُببَ")]) for (const k of [1, 2]) {
    const x = unsaid(how, HAMD, k, k);
    holds(x[0] > 1.2, how + " " + JSON.stringify(x));
  }
});

print(`${count - failed} of ${count} passed`);
if (failed) throw new Error("some did not pass");
