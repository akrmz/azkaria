// Follows a reading by its sounds, inside the verses it is given and nowhere else, and judges its words.
// The engine says which sounds were heard; where they belong and whether a word is the right one is decided here.
//
//   const r = makeReader(asset)               asset: the engine's reference (ref-v6-45.json)
//   r.open([[surah, from, to], ...], hint, on) the verses that may be read; hint: { surah, from, to } where to expect it, up to
//                                              the verse `to` of the surah `last` when that is another one;
//                                              on: at the end of a surah the next one may be read
//   r.hear(sounds)                             [{ p, conf }], in order; returns what came of it:
//       { at: { surah, ayah, word }, began }       the word that is being read; `began` when it is found: the first one
//                                                  that was heard
//       { wrong: { surah, ayah, word }, heard }    another word was read in its place
//       { right: { surah, ayah, word } }           that word was read as it is, whatever its vowels
//       { vowel: { surah, ayah, word }, heard, sure }   that word was read, clearly with another vowel; told at a pause
//       { gap: [words], first, last, from, to, heard, clear }   the words `first` to `last` of these seem to be left out; `clear`: those beside them are whole; `heard`: how
//                                                  much of each was heard, 0 nothing to 2 all; `from`, `to`: when these words were
//       { missing: { surah, ayah, word } }         the word that is waited for was left out again
//   r.pause()                                  the voice has stopped for a moment; may return the same
//   r.expect(word, on)                         waits for that word: what was heard before no longer counts; `on`: the voice
//                                              is still going on with what it read
//   r.resume()                                 no longer waits for it
//
// Once it is known which surah is read, the reading is never looked for in another one.
"use strict";
var makeReader = (function () {
  // Costs are in tenths of a consonant.
  const SAME = { "ɫ": "ل", "ʀ": "ر", "ŋ": "ن", "ɱ": "م", Q: "ق", T: "ط", B: "ب", J: "ج", D: "د" };
  const LONG = { "ā": "a", "ī": "i", "ū": "u" };
  const SIGNS = "ءهعحغخقكجشيضلرنمتدطسزصثذظفبوaiuāīū";
  const N = SIGNS.length, FAR = 10;
  const NEAR = ["صسثز", "ذزظ", "ظضذ", "طتد", "ضد", "قك", "حهخ", "ءعه", "غخ", "نم", "فث"];
  const vowel = (c) => "aiuāīū".includes(c);
  const swap = [], extra = [], left = [];
  for (let i = 0; i < N; i++) {
    const a = SIGNS[i];
    extra.push(vowel(a) ? (a in LONG ? 5 : 3) : a === "ء" ? 4 : a === "و" || a === "ي" ? 6 : FAR);   // a glide slips in between two vowels
    left.push(vowel(a) ? (a in LONG ? 5 : 3) : a === "ء" ? 5 : FAR);
    const row = [];
    for (let j = 0; j < N; j++) {
      const b = SIGNS[j];
      let c = FAR;
      if (a === b) c = 0;
      else if (vowel(a) && vowel(b)) c = (LONG[a] || a) === (LONG[b] || b) ? 2 : a in LONG || b in LONG ? 6 : 4;
      else if (vowel(a) || vowel(b)) {
        const v = LONG[vowel(a) ? a : b] || (vowel(a) ? a : b), k = vowel(a) ? b : a;
        c = (k === "و" && v === "u") || (k === "ي" && v === "i") ? 3 : 13;
      } else if (NEAR.some((g) => g.includes(a) && g.includes(b))) c = 5;
      row.push(c);
    }
    swap.push(row);
  }

  // The signs of a spelling, as numbers; a doubled one counts once.
  function signs(s) {
    const out = [];
    for (const c of s) {
      const i = SIGNS.indexOf(SAME[c] || c);
      if (i >= 0 && !(out.length && out[out.length - 1] === i && !vowel(SIGNS[i]))) out.push(i);
    }
    return out;
  }
  const consonants = (x) => x.reduce((n, i) => n + (vowel(SIGNS[i]) || SIGNS[i] === "ء" ? 0 : 1), 0);

  // What turns `x` into `y`; with `prefix`, into the best beginning of it.
  function apart(x, y, prefix) {
    let row = [0];
    for (let j = 1; j <= y.length; j++) row.push(row[j - 1] + left[y[j - 1]]);
    for (let i = 1; i <= x.length; i++) {
      const s = swap[x[i - 1]], e = extra[x[i - 1]], next = [row[0] + e];
      for (let j = 1; j <= y.length; j++) next.push(Math.min(row[j - 1] + s[y[j - 1]], row[j] + e, next[j - 1] + left[y[j - 1]]));
      row = next;
    }
    return prefix ? Math.min(...row) : row[y.length];
  }

  // The stretch of `x` that is nearest to `y`: what it lacks, and where it is.
  function spot(x, y) {
    let row = [0], org = [0];
    for (let j = 1; j <= y.length; j++) { row.push(row[j - 1] + left[y[j - 1]]); org.push(0); }
    let best = { cost: row[y.length], from: 0, to: 0 };
    for (let i = 1; i <= x.length; i++) {
      const s = swap[x[i - 1]], e = extra[x[i - 1]], next = [0], o = [i];
      for (let j = 1; j <= y.length; j++) {
        let c = row[j - 1] + s[y[j - 1]], b = org[j - 1];
        if (row[j] + e < c) { c = row[j] + e; b = org[j]; }
        if (next[j - 1] + left[y[j - 1]] < c) { c = next[j - 1] + left[y[j - 1]]; b = o[j - 1]; }
        next.push(c); o.push(b);
      }
      row = next; org = o;
      if (row[y.length] < best.cost) best = { cost: row[y.length], from: org[y.length], to: i };
    }
    return best;
  }

  return function (asset) {
    const verses = new Map(), known = new Set();
    for (const row of asset.packedAyahs) verses.set(row[0] * 1000 + row[1], row);
    // The ways a word may be read: joined to the next, stopped at, begun with.
    const ways = new Map();
    function waysOf(k, last) {
      const id = k + (last || "");
      let w = ways.get(id);
      if (w) return w;
      const e = asset.dict[k], all = [e[1]].concat(last ? [last] : [], e[7] || [], e[8] || []).filter(Boolean), seen = new Set();
      for (const s of all.slice()) {
        all.push(s.replace(/[aiu]$/, ""), s.replace(/a[نŋɱم]$/, "ā"), s.replace(/[iu][نŋɱم]$/, ""), s.replace(/[تT][aiu]?[نŋɱم]?$/, "ه"));
      }
      w = [];
      for (const s of all) { const x = signs(s), key = x.join(); if (x.length && !seen.has(key)) { seen.add(key); w.push(x); } }
      // The third to last kinds only stand where the word is stopped at.
      ways.set(id, w);
      return w;
    }
    for (const e of asset.dict) for (const f of [e[1]].concat(e[7] || [])) { const x = signs(f); if (x.length) known.add(bare(x)); }
    function bare(x) { let n = x.length; while (n && "aiu".includes(SIGNS[x[n - 1]])) n--; return x.slice(0, n).join(); }

    let words = [], ref = [], owner = [], starts = [], ends = [];
    let threes = new Map(), two = [-1, -1];   // where every three consonants in a row stand in `ref`
    const counts = (c) => !vowel(SIGNS[c]) && SIGNS[c] !== "ء";
    let hint = null;
    let sounds = [], conf = [], when = [], total = 0;   // what was heard, at most the last 160 sounds; `total` counts them all
    let place = -1;          // the word being read, or -1
    let told = -1;
    let state = new Map();   // word -> "right" | "wrong", in this pass
    let asked = new Set();   // rows of words that were not heard and that it was told of
    let said = new Map();    // the sounds of the words that were read right
    let astray = 0;          // sounds heard that fit nothing near
    let entry = 0;           // the word another surah was entered at: what came before it is not judged
    let odd = 0;             // sounds heard in a row that only half fit
    let since = 0;           // sounds since the place was last looked for
    let home = 0;            // the surah that is read, once it is known
    let over = false;        // it was read to its end, and the next may begin
    let grows = false;       // it may go on into the next surah
    let floor = 0, cut = 0;  // sounds before these: do not count at all; were said before the voice last paused
    let origin = 0;          // the first word of the sounds the place was found by
    let start = 0;           // the word where the voice began, or began again further back
    let placed = false;      // it went on from a word that was waited for: there is no doubt where it is
    let target = -1;         // the word that is waited for
    let running = false;     // the voice had not stopped since it is waited for

    function open(ranges, where, on) {
      words = []; ref = []; owner = []; starts = []; ends = []; threes = new Map(); two = [-1, -1];
      for (const [s, from, to] of ranges) add(s, from, to);
      hint = where || null; grows = !!on; over = false; home = 0; target = -1;
      sounds = []; conf = []; when = []; total = floor = cut = 0; place = told = -1; state = new Map(); said = new Map(); asked = new Set(); astray = since = odd = entry = 0;
    }
    function add(s, from, to) {
      for (let a = from; a <= to; a++) {
        const v = verses.get(s * 1000 + a);
        if (!v) break;
        v[2].forEach((k, i) => {
          const last = i === v[2].length - 1, w = waysOf(k, last ? v[3] : "");
          starts.push(ref.length);
          for (const x of w[0] || []) {
            if (counts(x)) {
              if (two[0] >= 0) { const key = (two[0] * N + two[1]) * N + x; if (!threes.has(key)) threes.set(key, []); threes.get(key).push(ref.length); }
              two = [two[1], x];
            }
            ref.push(x); owner.push(words.length);
          }
          ends.push(ref.length);
          words.push({ surah: s, ayah: a, word: i + 1, ways: w, last });
        });
      }
    }
    const index = (n) => words.findIndex((w) => w.surah === n.surah && w.ayah === n.ayah && w.word === n.word);
    // At the last words of the surah.
    const atEnd = () => grows && place >= 0 && (place + 1 >= words.length || words[place + 1].surah !== home || words[Math.min(words.length - 1, place + 5)].surah !== home);
    // The reading may be here.
    const open_to = (w) => !home || words[w].surah === home || (over && words[w].surah === home + 1 && words[w].ayah <= 2);
    const name = (w) => ({ surah: words[w].surah, ayah: words[w].ayah, word: words[w].word });
    function expected(w) {
      if (!hint) return false;
      const { surah: s, ayah: a } = words[w], last = hint.last || hint.surah;
      return s >= hint.surah && s <= last && (s > hint.surah || a >= hint.from) && (s < last || a <= hint.to);
    }

    // Where the last sounds end, among the signs `lo` to `hi`: the cost at every sign, and where each began.
    function ending(n, lo, hi) {
      const from = sounds.length - n, W = hi - lo;
      let row = new Int32Array(W + 1), org = new Int32Array(W + 1);
      for (let j = 0; j <= W; j++) org[j] = j;
      for (let i = from; i < sounds.length; i++) {
        const s = swap[sounds[i]], e = extra[sounds[i]], next = new Int32Array(W + 1), o = new Int32Array(W + 1);
        next[0] = row[0] + e; o[0] = org[0];
        for (let j = 1; j <= W; j++) {
          const r = ref[lo + j - 1];
          let c = row[j - 1] + s[r], b = org[j - 1];
          if (row[j] + e < c) { c = row[j] + e; b = org[j]; }
          // The last vowel of a word is often not said.
          const l = lo + j === ends[owner[lo + j - 1]] && extra[r] < 6 ? 1 : left[r];
          if (next[j - 1] + l < c) { c = next[j - 1] + l; b = o[j - 1]; }
          next[j] = c; o[j] = b;
        }
        row = next; org = o;
      }
      return [row, org];
    }
    const weigh = (n) => { let c = 0; for (let i = sounds.length - n; i < sounds.length; i++) c += extra[sounds[i]]; return c; };

    // Looks for the last sounds in all the verses it may be; only one clear place counts.
    function find() {
      const have = sounds.length - floor;
      for (const n of [34, 22, 14]) if (have >= n || (n === 14 && have >= 12)) { const w = look(Math.min(n, have)); if (w >= 0) return w; }
      return -1;
    }
    // Where the last sounds may end, from every three consonants of them that stand somewhere in a row.
    // A long surah is not compared from end to end each time.
    function likely(n) {
      if (ref.length < 1500) return [[0, ref.length]];
      const votes = new Map(), end = sounds.length;
      let a = -1, b = -1;
      for (let i = end - n; i < end; i++) {
        const c = sounds[i];
        if (!counts(c)) continue;
        if (a >= 0) for (const k of threes.get((a * N + b) * N + c) || []) { const e = (k + end - i) >> 4; votes.set(e, (votes.get(e) || 0) + 1); }
        a = b; b = c;
      }
      const found = [];
      for (const [e, v] of votes) found.push([v + (votes.get(e + 1) || 0), e]);
      found.sort((x, y) => y[0] - x[0]);
      const out = [];
      for (const [, e] of found.slice(0, 24)) out.push([Math.max(0, (e << 4) - 2 * n), Math.min(ref.length, (e << 4) + 48)]);
      return out;
    }
    function look(n) {
      const all = weigh(n), least = new Map();
      let best = -1, cost = 1e9, raw = 1e9, from = 0;
      const extraOf = (w) => place < 0 ? (expected(w) ? 0 : 6) : over ? (words[w].surah > home ? 0 : 12) : Math.min(8, Math.abs(w - place) >> 4);
      for (const [lo, hi] of likely(n)) {
        const [row, org] = ending(n, lo, hi);
        for (let j = 1; j < row.length; j++) {
          const w = owner[lo + j - 1];
          if (!open_to(w)) continue;
          const c = row[j] + extraOf(w);
          if (!(least.get(w) <= c)) least.set(w, c);
          if (c < cost) { cost = c; best = lo + j; raw = row[j]; from = lo + org[j]; }
        }
      }
      if (best < 0 || raw > 0.24 * all) return -1;
      const w = owner[best - 1];
      // Far from where the reading was, or from the open page, some words alike are not enough: it takes more of them, and exactly.
      if ((place < 0 ? distant(w) : words[w].surah === home && Math.abs(w - place) > 40) && (n < 34 || raw > 0.12 * all)) return -1;
      let second = 1e9;
      for (const [k, c] of least) if (Math.abs(k - w) > 3 && c < second) second = c;
      const clear = second - cost >= 15;
      // Verses that are alike: after enough of them the first is as good as any.
      if (!clear && n < 34) return -1;
      if (!clear && second - cost < 4 && !expected(w) && place < 0 && total < 90) return -1;
      origin = Math.min(w, owner[Math.min(from, ref.length - 1)]);
      return w;
    }

    // Another verse of the same surah is read, most often one that was read before: the last sounds, those since the voice left
    // its place, stand somewhere else in the surah, and far better than here or anywhere else in it.
    function reread() {
      const gone = odd + astray, last = sounds.length - cut, have = sounds.length - floor;
      if (gone < 3 || total % 2 || target >= 0) return -1;
      const sizes = new Set([last, gone + 8, gone + 4, 24, 34].filter((n) => n >= 11 && n <= have && n <= Math.max(last, gone + 8) && n <= 44));
      for (const n of [...sizes].sort((a, b) => a - b)) {
        const all = weigh(n), least = new Map(), spans = likely(n);
        if (ref.length >= 1500) spans.push([starts[Math.max(0, place - 80)], ends[Math.min(words.length - 1, place + 40)]]);
        let best = null;
        for (const [lo, hi] of spans) {
          const [row, org] = ending(n, lo, hi);
          for (let j = 1; j < row.length; j++) {
            const w = owner[lo + j - 1];
            if (words[w].surah !== home) continue;
            if (!(least.get(w) <= row[j])) least.set(w, row[j]);
            if (!best || row[j] < best.cost) best = { cost: row[j], w, from: owner[Math.min(lo + org[j], ref.length - 1)] };
          }
        }
        if (!best || best.cost > 0.34 * all || Math.abs(best.w - place) <= 3) continue;
        let second = 1e9;
        for (const [k, c] of least) if (Math.abs(k - best.w) > 3 && c < second) second = c;
        // Who goes back begins with a verse; in the middle of one, far away or further on, it takes more words:
        // a wrong word may be the beginning of a verse to come.
        const from = best.from, first = words[from].word <= 2, gap = (second - best.cost) / all;
        if (first && best.w < place && place - best.w <= 80 ? gap >= 0.23 : n >= (best.w < place ? 18 : 24) && gap >= 0.23) { origin = Math.min(from, best.w); floor = sounds.length - n; return best.w; }
      }
      return -1;
    }

    function distant(w) {
      if (!hint) return false;
      for (let k = Math.max(0, w - 40); k <= Math.min(words.length - 1, w + 40); k++) if (expected(k)) return false;
      return true;
    }

    // The sounds of the words `a` to `b`, the last of which has just been read: for each word where its sounds begin and end.
    function lay(a, b, spare) {
      const lo = starts[a], hi = ends[b], W = hi - lo;
      const n = Math.min(sounds.length - floor, Math.ceil(W * 1.7) + 26), from = sounds.length - n;
      const cost = [], back = [];
      let row = new Int32Array(W + 1);
      for (let j = 1; j <= W; j++) row[j] = row[j - 1] + left[ref[lo + j - 1]];
      cost.push(row);
      back.push(new Uint8Array(W + 1).fill(2));
      for (let i = 0; i < n; i++) {
        const x = sounds[from + i], s = swap[x], e = extra[x], next = new Int32Array(W + 1), k = new Uint8Array(W + 1);
        k[0] = 3;   // begins anywhere
        for (let j = 1; j <= W; j++) {
          const r = ref[lo + j - 1];
          let c = row[j - 1] + s[r], b2 = 0;
          if (row[j] + e < c) { c = row[j] + e; b2 = 1; }
          const l = lo + j === ends[owner[lo + j - 1]] && extra[r] < 6 ? 1 : left[r];
          if (next[j - 1] + l < c) { c = next[j - 1] + l; b2 = 2; }
          next[j] = c; k[j] = b2;
        }
        row = next; cost.push(row); back.push(k);
      }
      let end = n;
      for (let i = Math.max(1, n - spare); i <= n; i++) if (cost[i][W] < cost[end][W]) end = i;
      const from1 = new Int32Array(b - a + 1).fill(-1), to1 = new Int32Array(b - a + 1).fill(-1), exact = new Int32Array(b - a + 1);
      let i = end, j = W;
      while (j > 0) {
        const w = owner[lo + j - 1] - a, k = i > 0 ? back[i][j] : 2;
        if (k === 2) { j--; continue; }
        if (to1[w] < 0) to1[w] = i;
        from1[w] = i - 1;
        if (k === 0) { if (sounds[from + i - 1] === ref[lo + j - 1]) exact[w]++; j--; }
        i--;
      }
      return { from, from1, to1, exact, end };
    }
    // Which of the sounds of a recording of one verse, or of a stretch of it, belong to each of its words: `[first, last]`
    // of `list` by the number of the word, for the words that were found.
    function spans(surah, ayah, list) {
      const v = verses.get(surah * 1000 + ayah), y = [], own = [], x = [], from = [];
      if (!v) return [];
      v[2].forEach((k, i) => { for (const s of waysOf(k, i === v[2].length - 1 ? v[3] : "")[0] || []) { y.push(s); own.push(i + 1); } });
      list.forEach((s, i) => { const k = SIGNS.indexOf(SAME[s.p] || s.p); if (k >= 0) { x.push(k); from.push(i); } });
      const W = y.length, back = [];
      let row = new Int32Array(W + 1), best = [0, 0, 0];
      best[0] = 1e9;
      for (let i = 1; i <= x.length; i++) {
        const s = swap[x[i - 1]], e = extra[x[i - 1]], next = new Int32Array(W + 1), b = new Uint8Array(W + 1);
        next[0] = row[0] + e; b[0] = 1;
        for (let j = 1; j <= W; j++) {
          // A doubled letter is heard as two.
          const twice = i > 1 && x[i - 1] === x[i - 2] && x[i - 1] === y[j - 1] ? 0 : e;
          let c = row[j - 1] + s[y[j - 1]], d = 0;
          if (row[j] + twice < c) { c = row[j] + twice; d = 1; }
          if (next[j - 1] + left[y[j - 1]] < c) { c = next[j - 1] + left[y[j - 1]]; d = 2; }
          next[j] = c; b[j] = d;
        }
        row = next; back.push(b);
      }
      for (let j = 0; j <= W; j++) if (row[j] < best[0]) best = [row[j], x.length, j];
      const out = [];
      let [, i, j] = best;
      while (i > 0 && j > 0) {
        const d = back[i - 1][j], w = own[j - 1];
        if (d === 2) { j--; continue; }
        if (d === 0 || (i > 1 && x[i - 1] === x[i - 2])) { if (!out[w]) out[w] = [from[i - 1], from[i - 1], 0]; out[w][0] = from[i - 1]; if (x[i - 1] === y[j - 1]) out[w][2]++; }
        if (d === 0) j--;
        i--;
      }
      for (let w = 1; w < out.length; w++) if (out[w]) out[w][2] /= own.filter((k) => k === w).length;
      return out;
    }
    const fit = (x, w) => { let c = 1e9; for (const y of words[w].ways) c = Math.min(c, apart(x, y)); return c; };
    const size = (w) => { let c = 0; for (const x of words[w].ways[0] || []) c += left[x]; return Math.max(1, c); };

    // Is `x` another word than `w`?
    function another(x, w) {
      const sure = x.length ? x.reduce((n, k) => n + k.conf, 0) / x.length : 0, y = x.map((k) => k.p);
      let c = 1e9, way = null;
      for (const v of words[w].ways) { const d = apart(y, v); if (d < c) { c = d; way = v; } }
      if (!way) return null;
      const need = Math.max(1, consonants(way)), word = known.has(bare(y)) && consonants(y) > 1;
      // Said right somewhere in it: begun again, or joined to a neighbour.
      if (!word) for (const v of words[w].ways) if (v.length > 1 && spot(y, v).cost <= Math.min(6, 0.12 * size(w))) return null;
      const least = x.reduce((n, k) => Math.min(n, extra[k.p] < FAR ? 1 : k.conf), 1);
      return { cost: c, share: c / (FAR * need), word, sure, least, long: consonants(y) / need, less: within(y, way), need };
    }
    // Every consonant of `x` stands in `y`, in the same order: it only lacks some of them.
    function within(x, y) {
      let j = 0;
      for (const k of x) {
        if (vowel(SIGNS[k]) || SIGNS[k] === "ء") continue;
        while (j < y.length && y[j] !== k) j++;
        if (j++ >= y.length) return false;
      }
      return true;
    }
    function isWrong(d) {
      // A word of one consonant is too little to go by.
      if (!d || d.sure < T.sure || d.long < 0.3 || d.need < 2) return false;
      // A word of the Quran, clearly heard, but not the one that stands here.
      // The nearer the two are, the clearer it must have been.
      if (d.word) return d.less && d.cost < 30 ? false : d.cost >= 20 ? d.least >= 0.45 : d.long > 0.6 && d.cost >= T.word && d.share >= T.wordShare && d.least >= (d.cost >= 15 ? 0.6 : T.least);
      if (d.long < 0.5 || d.less) return false;
      // Where the voice comes through badly, only what is far from the word counts.
      if (clearness() < T.murky && (d.cost < T.most || d.share < 0.6 || d.long < 0.7 || d.sure < 0.8)) return false;
      // No word of the Quran: every letter of it must have been clear, or nearly none of them fit.
      return d.cost >= T.cost && d.share >= T.share && (d.least >= T.clear || d.cost >= T.most && d.sure >= T.fair);
    }

    // The vowels of a word whose letters were all heard: how surely one inside it was another (`mid`), one was said where
    // there is none (`more`), or its last one was another (`end`). Null when there is nothing to go by.
    const short = (k) => LONG[SIGNS[k]] || SIGNS[k];
    function tone(w) {
      const x = said.get(w);
      if (!x || !x.length) return null;
      let best = null;
      for (const y of words[w].ways) {
        const rows = [new Array(y.length + 1).fill(0)];
        for (let j = 1; j <= y.length; j++) rows[0][j] = rows[0][j - 1] + left[y[j - 1]];
        for (let i = 1; i <= x.length; i++) {
          const s = swap[x[i - 1].p], e = extra[x[i - 1].p], row = [rows[i - 1][0] + e];
          for (let j = 1; j <= y.length; j++) row.push(Math.min(rows[i - 1][j - 1] + s[y[j - 1]], rows[i - 1][j] + e, row[j - 1] + left[y[j - 1]]));
          rows.push(row);
        }
        if (!best || rows[x.length][y.length] < best.cost) best = { cost: rows[x.length][y.length], rows, y };
      }
      if (!best) return null;
      const { rows, y } = best, full = words[w].ways[0], v = { mid: 0, more: 0, end: 0, told: !!x.told, heard: x.map((k) => SIGNS[k.p]).join("") };
      let i = x.length, j = y.length;
      while (i > 0 || j > 0) {
        const k = i > 0 ? x[i - 1] : null, last = i === x.length;
        if (i > 0 && j > 0 && rows[i][j] === rows[i - 1][j - 1] + swap[k.p][y[j - 1]]) {
          const both = vowel(SIGNS[k.p]) && vowel(SIGNS[y[j - 1]]);
          if (both ? short(k.p) !== short(y[j - 1]) : k.p !== y[j - 1]) { if (!both) return null; if (!last) v.mid = Math.max(v.mid, k.conf); }
          i--; j--;
        } else if (i > 0 && rows[i][j] === rows[i - 1][j] + extra[k.p]) {
          if (!vowel(SIGNS[k.p])) return null;
          // Some letters are given a little sound of their own where they have no vowel.
          if (!last && i > 1 && !vowel(SIGNS[x[i - 2].p]) && !"قطبجد".includes(SIGNS[x[i - 2].p])) v.more = Math.max(v.more, k.conf);
          i--;
        } else { if (!vowel(SIGNS[y[j - 1]])) return null; j--; }
      }
      const a = x[x.length - 1], b = full && full[full.length - 1];
      if (b !== undefined && "aiu".includes(SIGNS[b]) && "aiu".includes(SIGNS[a.p]) && a.p !== b) v.end = a.conf;
      return v;
    }

    // How clearly the last sounds were heard.
    function clearness() { const l = conf.slice(-50); return l.length < 20 ? 1 : l.reduce((n, k) => n + k, 0) / l.length; }

    // How much of each of the words `f` to `w` is in the sounds `z`, which are those of `a` to `e`, when they are taken for left out.
    function heardOf(z, a, e, f, w) {
      const cat = (k) => { const r = []; for (let i = a; i <= e; i++) if (i < f || i > w || i === k) r.push(...(words[i].ways[0] || [])); return r; };
      const base = apart(z, cat(-1)), out = [];
      for (let k = f; k <= w; k++) out.push(1 - (apart(z, cat(k)) - base) / Math.max(1, whole(k)));
      return { base, out };
    }
    // A short word that begins as the one before it ends: read on, the two are one sound.
    function melts(k) {
      const own = (i) => (words[i].ways[0] || []).filter((c) => !vowel(SIGNS[c])), x = own(k), p = own(k - 1);
      return x.length <= 2 && x[0] === p[p.length - 1];
    }
    const whole = (k) => (words[k].ways[0] || []).reduce((n, c) => n + left[c], 0);
    // Were words before `b` left out? What was heard of a few words is laid against them with and without each, so that it does
    // not matter how well those beside it came through, as long as there is something of them.
    function skipped(b, out) {
      let a = b;
      while (a > start && b - a < 12 && words[a - 1].surah === words[b].surah) a--;
      if (b - a < 2) return;
      const l = lay(a, b, 4), part = (k) => (l.from1[k - a] < 0 ? [] : slice(l.from + l.from1[k - a], l.from + l.to1[k - a]));
      const there = [];
      for (let k = a; k <= b; k++) { const x = part(k); there.push(x.length ? 1 - apart(x.map((c) => c.p), words[k].ways[0] || []) / Math.max(1, whole(k)) : 0); }
      let best = null;
      for (let w = b - 1; w > a && w >= b - 8; w--) for (let f = w; f > a && f > start && w - f < 5; f--) {
        if (state.has(f) && state.get(f) !== "right") break;
        if (there[f - 1 - a] < 0.4 || there[w + 1 - a] < 0.4) continue;
        if (f === w && melts(f)) continue;
        const e = Math.min(b, w + 2), from = Math.max(a, f - 2), key = f + "-" + w + "-" + e;
        if (asked.has(key)) continue;
        // Two verses may begin alike: from one to the next, some words in a row have to have been followed first.
        let sure = 0;
        for (let k = f - 1; k >= start && (state.get(k) === "right" || there[k - a] >= 0.6); k--) sure++;
        if (!placed && sure < 3 && words[f - 1].ayah !== words[w + 1].ayah) continue;
        let x = [];
        for (let k = from; k <= e; k++) x = x.concat(part(k));
        if (!x.length || !x[0].at || !x[x.length - 1].at) continue;
        const h = heardOf(x.map((c) => c.p), from, e, f, w);
        // Where those beside it are whole, a sound or two that it shares with them does not count for it.
        const clear = Math.min(there[f - 1 - a], there[w + 1 - a]) >= 0.9;
        if (Math.max(...h.out) > (clear ? T.shared : T.gone)) continue;
        if (!best || h.base < best.base) best = { base: h.base, key, f, w, from, e, clear, heard: h.out, at: [x[0].at[0], x[x.length - 1].at[1]] };
      }
      if (best) tell(best, out);
    }
    function tell(g, out) {
      asked.add(g.key);
      const names = [];
      for (let k = g.from; k <= g.e; k++) names.push(name(k));
      out.push({ gap: names, first: g.f - g.from, last: g.w - g.from, clear: !!g.clear, heard: g.heard, from: g.at[0], to: g.at[1] });
    }

    // Judges the words before `b`, which has been read to its end.
    function judge(b, out) {
      skipped(b, out);
      let a = b;
      const deep = target >= 0 && target < b && b - target < 14 && !state.has(target) ? b - target + 3 : 6;
      while (a > entry && b - a < deep && words[a - 1].surah === words[b].surah) a--;
      if (b - a < 1) return;
      const l = lay(a, b, 4), good = [], part = [];
      for (let w = a; w <= b; w++) {
        const i = w - a;
        const x = l.to1[i] < 0 ? [] : slice(l.from + l.from1[i], l.from + l.to1[i]);
        part.push(x);
        const c = x.length ? fit(x.map((k) => k.p), w) : 1e9;
        good.push(c <= Math.max(4, 0.3 * size(w)));
      }
      if (!good[b - a]) return;
      for (let w = b - 1; w >= a; w--) {
        const i = w - a;
        if (good[i]) {
          // Nearly the same, and still another word: one letter of it was changed.
          if (!state.has(w) && w > a && good[i - 1] && good[i + 1]) {
            const d = another(part[i], w);
            if (T.near && d && d.word && !d.less && d.cost >= FAR && d.long > 0.7 && d.least >= T.least) {
              if (T.trace) T.trace(name(w), 9, part[i].map((k) => SIGNS[k.p]).join(""), d);
              state.set(w, "wrong"); out.push({ wrong: name(w), heard: part[i].map((k) => SIGNS[k.p]).join("") });
              continue;
            }
          }
          if (state.get(w) === "wrong") continue;
          if (state.get(w) !== "right") { state.set(w, "right"); said.set(w, part[i]); out.push({ right: name(w) }); }
          continue;
        }
        // A run of words that were not read, between two that were.
        let f = w;
        while (f > a && !good[f - 1 - a]) f--;
        // Begun again with the word that is waited for: there is nothing before it.
        const begun = target >= f && target <= w && w - target <= 2 && part.slice(f - a, target - a).every((x) => !x.length);
        if (f === a && !begun) return;
        if (begun && (f === a || !part[target - 1 - a].length)) {
          const g = slice(floor, l.from + l.from1[w + 1 - a]);
          if (l.from1[w + 1 - a] >= 0 && g.length <= 2.2 * ref.slice(starts[target], ends[w]).length) blame(g, target, w, part.slice(target - a, w - a + 1), out);
          return;
        }
        let gap = slice(l.from + l.to1[f - 1 - a], l.from + l.from1[w + 1 - a]);
        if (w - f <= 2) blame(gap, f, w, part.slice(f - a, w - a + 1), out);
        w = f;
      }
    }
    // Which of the words `f` to `w` is not in what was heard for them.
    function blame(gap, f, w, parts, out) {
      let e = w;
      const f0 = f;
      if (f === w && f === target && !state.has(f) && consonants(gap.map((x) => x.p)) === 0) { state.set(f, "missing"); out.push({ missing: name(f) }); return; }
      // Those that are there, at either end, are taken off.
      const there = (k) => { let b = null; for (const v of words[k].ways) { const s = spot(gap.map((x) => x.p), v); if (!b || s.cost < b.cost) b = s; } return b && b.cost <= Math.max(4, 0.25 * size(k)) ? b : null; };
      while (f < e) { const s = there(f); if (!s) break; gap = gap.slice(s.to); f++; }
      while (f < e) { const s = there(e); if (!s) break; gap = gap.slice(0, s.from); e--; }
      if (state.get(f) === "wrong" || state.get(f) === "missing") return;
      // Of several, the first that is another word by itself.
      if (f < e) for (let k = f; k <= e; k++) { const p = parts[k - f0]; if (p.length > 1 && isWrong(another(p, k))) { gap = p; f = e = k; } }
      if (state.get(f) === "wrong" || state.get(f) === "missing") return;
      let d = f === e ? another(gap, f) : several(gap, f, e);
      // The end of the word before may have stuck to it.
      if (d && f === e && !d.word && gap.length > 3 && !vowel(SIGNS[gap[0].p])) {
        const o = another(gap.slice(1), f);
        if (o && o.word && o.cost >= 20) { d = o; gap = gap.slice(1); }
      }
      if (T.trace) T.trace(name(f), e - f + 1, gap.map((k) => SIGNS[k.p]).join(""), d);
      if (isWrong(d)) { state.set(f, "wrong"); out.push({ wrong: name(f), heard: gap.map((k) => SIGNS[k.p]).join("") }); }
    }
    // Two or three words together: they are laid against what was heard as one.
    function several(gap, f, w) {
      const one = [];
      for (let k = f; k <= w; k++) one.push(...(words[k].ways[0] || []));
      const y = gap.map((k) => k.p), c = apart(y, one), need = Math.max(1, consonants(one));
      const sure = gap.length ? gap.reduce((n, k) => n + k.conf, 0) / gap.length : 0;
      return { cost: c, share: c / (FAR * need), word: false, sure, long: consonants(y) / need, need };
    }
    const slice = (i, j) => { const o = []; for (let k = Math.max(0, i); k < j; k++) o.push({ p: sounds[k], conf: conf[k], at: when[k] }); return o; };

    function move(w, out) {
      if (words[w].surah !== home) {
        home = words[w].surah; over = false;
        if (grows && home < 114 && words[words.length - 1].surah === home) add(home + 1, 1, 300);
      }
      if (w < entry) entry = 0;
      if (told < 0 || place - w > 3) { start = w; placed = placed && told < 0; } else start = Math.min(start, w);
      if (w < place) { asked = new Set(); for (const k of [...state.keys()]) if (k >= w) state.delete(k); }
      place = w;
      if (atEnd()) over = true;
      if (w !== told) { told = w; out.push({ at: name(w) }); }
    }

    function follow(out) {
      const have = sounds.length - floor, last = sounds.length - cut;
      if (have < 4) return;
      // After a pause the reader may begin again further back: what was said before it would hide that.
      const n = last >= 5 && last < 14 ? last : Math.min(have, 14);
      // Between two surahs something else is said.
      if (place < 0 || astray > (atEnd() ? 8 : 26)) {
        astray++;
        if (++since < 3) return;
        since = 0;
        const w = find();
        if (w >= 0 && (place < 0 || Math.abs(w - place) > 2)) { state = new Map(); place = w; astray = odd = 0; told = -1; move(w, out); out[out.length - 1].began = name(origin); start = Math.min(start, origin); placed = false; }
        else if (w >= 0) astray = 0;
        return;
      }
      let a = Math.max(0, place - 14), b = Math.min(words.length - 1, place + 6);
      // To the beginning of the verse, when it is to be read again.
      if (target >= 0) while (a > 0 && target - a < 40 && words[a].surah === home && (words[a].word > 1 || words[a].ayah === words[target].ayah)) a--;
      while (words[a].surah !== home) a++;
      const lo = starts[a], hi = ends[b];
      const [row] = ending(n, lo, hi), all = weigh(n);
      let best = -1, cost = 1e9;
      // Begun after a stop, while a word is waited for: it is that verse again, though the next may begin with the same words.
      const again = target >= 0 && last <= 14 && state.get(target) !== "right" && place > target;
      const there = (w) => words[w].surah === words[target].surah && words[w].ayah === words[target].ayah;
      for (let j = 1; j < row.length; j++) {
        const w = owner[lo + j - 1], d = w - place;
        // On to the next word costs nothing; to begin again, or to leave words out, has to be heard clearly.
        const c = row[j] + (again && w > target ? 4 + 6 * Math.max(0, d - 1) : d < 0 ? target >= 0 && there(w) ? (again && w <= target ? 0 : 4) : 8 + Math.min(8, -d) + (words[w].ayah !== words[place].ayah ? 8 : 0) : d <= 1 ? 0 : 6 * (d - 1));
        if (c < cost) { cost = c; best = j; }
      }
      const w = owner[lo + best - 1];
      if (again && last < 5 && w > place && words[w].ayah !== words[place].ayah) return;
      odd = n >= 6 && row[best] > 0.3 * all ? odd + 1 : 0;
      if (n >= 6 && row[best] > 0.45 * all) astray++;
      const v = odd || astray ? reread() : -1;
      if (v >= 0) {
        state = new Map(); astray = odd = 0; told = -1; entry = origin; place = v;
        move(v, out); out[out.length - 1].began = name(origin); start = Math.min(start, origin); placed = false;
        return;
      }
      if (n >= 6 && row[best] > 0.45 * all) return;
      astray = 0;
      // The next surah has begun when its second word is heard; the first may be a stray sound.
      if (words[w].surah !== home && (row[best] > 0.25 * all || (words[w].ayah === 1 && words[w].word === 1))) return;
      const back = w < place;
      if (back && row[best] > 0.2 * all) return;
      const j = lo + best, done = j >= ends[w] - 1;
      move(w, out);
      if (done && w > 0) judge(w, out);
    }

    function hear(list) {
      const out = [];
      for (const s of list) {
        const i = SIGNS.indexOf(SAME[s.p] || s.p);
        if (i < 0) continue;
        if (sounds.length && sounds[sounds.length - 1] === i && !vowel(SIGNS[i])) continue;
        sounds.push(i); conf.push(s.conf); when.push(s.from === undefined ? null : [s.from, s.to]); total++;
        if (sounds.length > 160) { sounds.splice(0, 40); conf.splice(0, 40); when.splice(0, 40); floor = Math.max(0, floor - 40); cut = Math.max(0, cut - 40); }
        if (sounds.length >= 4) follow(out);
      }
      return out;
    }

    // Said by itself, after a pause: is it the word that is waited for?
    function alone(out) {
      const w = target, rest = breathless(slice(Math.max(floor, cut), sounds.length), w), y = rest.map((k) => k.p), on = running;
      running = false;
      if (state.has(w) || y.length < 2) return;
      const right = () => { state.set(w, "right"); said.set(w, rest); out.push({ right: name(w) }); };
      if (fit(y, w) <= Math.max(3, 0.2 * size(w))) { right(); return; }
      // Its letters, with another vowel.
      const was = said.get(w);
      said.set(w, rest);
      const v = tone(w);
      if (v && T.vowel >= 1) { right(); return; }
      if (v && v.mid >= Math.min(T.vowel, 0.8)) { rest.told = true; out.push({ vowel: name(w), heard: v.heard, sure: v.mid }); return; }
      if (was) said.set(w, was); else said.delete(w);
      if (consonants(y) < 2 || y.length > 2 * (ends[w] - starts[w]) + 2) return;
      // Some other part of the verse, on the way to it.
      let a = w, b = w;
      while (a > 0 && words[a - 1].surah === words[w].surah && words[a - 1].ayah === words[w].ayah) a--;
      while (b + 1 < words.length && words[b + 1].surah === words[w].surah && words[b + 1].ayah === words[w].ayah) b++;
      const [row] = ending(y.length, starts[a], ends[b]), least = Math.min(...row), k = row.indexOf(least);
      if (least <= 0.3 * weighed(y) && !(k > 0 && owner[starts[a] + k - 1] === w)) return;
      // Here it need not be sure that it was wrong: it was a try, and whoever tried is told that it was not heard right yet.
      if (!on && rest.reduce((n, k) => n + k.conf, 0) / rest.length >= 0.65) { state.set(w, "wrong"); out.push({ wrong: name(w), heard: rest.map((k) => SIGNS[k.p]).join("") }); }
    }
    // The breath after a word that is said alone sounds like a ه at its end.
    function breathless(x, w) {
      const h = SIGNS.indexOf("ه"), n = x.length, fits = (z) => fit(z.map((k) => k.p), w) <= Math.max(3, 0.2 * size(w));
      // Nor does a sound beside it count that was not heard well, when the word is whole without it.
      if (!fits(x)) for (const v of words[w].ways) {
        const s = spot(x.map((k) => k.p), v), rest = x.slice(0, s.from).concat(x.slice(s.to)), loud = rest.filter((k) => extra[k.p] >= FAR);
        if (v.length > 1 && s.cost <= 2 && loud.length < 2 && loud.every((k) => k.conf < 0.95)) return x.slice(s.from, s.to);
      }
      return n > 2 && x[n - 1].p === h && vowel(SIGNS[x[n - 2].p]) && !words[w].ways.some((v) => v[v.length - 1] === h) ? x.slice(0, n - 1) : x;
    }

    // The voice stopped: the word that was begun may be judged without the one after it.
    function pause() {
      const out = [];
      if (sounds.length === cut) return out;
      if (place >= 0) last(out);
      if (target >= 0) alone(out);
      for (let w = Math.max(0, place - 2); place >= 0 && w <= place; w++) {
        const v = state.get(w) === "right" ? tone(w) : null;
        const sure = v && (v.mid >= T.vowel ? v.mid : w < place && v.end >= T.last ? v.end : 0);
        if (sure && !v.told) { said.get(w).told = true; out.push({ vowel: name(w), heard: v.heard, sure }); }
      }
      cut = sounds.length;
      return out;
    }
    function last(out) {
      // A wrong word may have been taken for the beginning of the next; two words said as one are not a wrong one.
      const at = place;
      for (const w of [at + 1, at, at - 1]) {
        if (w >= words.length || w < 1 || w <= entry || state.has(w) || words[w - 1].surah !== words[w].surah) continue;
        const a = Math.max(0, w - 3), l = lay(a, w - 1, 40);
        const i = w - 1 - a;
        if (l.to1[i] < 0 || words[a].surah !== words[w].surah) continue;
        const before = slice(l.from + l.from1[i], l.from + l.to1[i]);
        if (fit(before.map((k) => k.p), w - 1) > Math.max(3, 0.2 * size(w - 1))) continue;
        const rest = slice(l.from + l.to1[i], sounds.length), y = rest.map((k) => k.p);
        if (y.length < 3) continue;
        const whole1 = fit(y, w);
        if (whole1 <= Math.max(3, 0.2 * size(w))) { move(w, out); state.set(w, "right"); said.set(w, rest); out.push({ right: name(w) }); break; }
        // Stopped inside it, or read on past it.
        let on = [];
        for (let k = w; k < Math.min(words.length, w + 3); k++) on = on.concat(words[k].ways[0] || []);
        if (words[w].ways.some((v) => apart(y, v, true) <= Math.max(3, 0.15 * size(w))) || apart(y, on, true) <= 0.35 * weighed(y)) continue;
        const d = another(rest, w);
        if (T.trace) T.trace(name(w), 0, rest.map((k) => SIGNS[k.p]).join(""), d);
        if (isWrong(d) && d.long < 1.8 && d.cost >= T.stop && (w >= at || d.word)) {
          // It may be the word after it, when this one was left out.
          if (w + 1 < words.length && words[w + 1].surah === words[w].surah && fit(y, w + 1) < Math.min(whole1, 0.4 * size(w + 1)) && before.length && before[0].at && rest[rest.length - 1].at) {
            const h = heardOf(before.concat(rest).map((c) => c.p), w - 1, w + 1, w, w);
            if (h.out[0] <= T.gone) tell({ key: w + "-" + w, f: w, w, from: w - 1, e: w + 1, heard: h.out, at: [before[0].at[0], rest[rest.length - 1].at[1]] }, out);
          }
          move(w, out); state.set(w, "wrong"); out.push({ wrong: name(w), heard: rest.map((k) => SIGNS[k.p]).join("") });
          break;
        }
      }
    }
    const weighed = (y) => y.reduce((n, k) => n + extra[k], 0);

    function expect(n, on) {
      const w = index(n);
      if (w < 0) return false;
      running = !!on;
      placed = true;
      target = w; place = Math.max(0, w - 1); told = -1; home = words[w].surah; astray = since = odd = 0;
      floor = cut = sounds.length;
      for (const k of [...state.keys()]) if (k >= w) state.delete(k);
      return true;
    }

    // ---- The whole Quran

    // The sounds of all of it in a row, where every word begins, and where every three consonants in a row stand:
    // those of the key k are in `spots` from `first[k]` on. About 3 MB.
    let book = null;
    function bind() {
      const own = new Map(), of = (k) => { let x = own.get(k); if (!x) own.set(k, x = signs(asset.dict[k][1])); return x; };
      let size = 0, count = 0;
      for (const v of asset.packedAyahs) for (const k of v[2]) { size += of(k).length; count++; }
      const all = new Uint8Array(size), begin = new Uint32Array(count + 1), verse = new Uint16Array(count), word = new Uint8Array(count);
      let n = 0, w = 0;
      asset.packedAyahs.forEach((v, i) => v[2].forEach((k, m) => { begin[w] = n; verse[w] = i; word[w++] = m + 1; for (const x of of(k)) all[n++] = x; }));
      begin[w] = n;
      const first = new Uint32Array(N * N * N + 1), each = (f) => {
        let a = -1, b = -1;
        for (let i = 0; i < size; i++) { const c = all[i]; if (!counts(c)) continue; if (a >= 0) f((a * N + b) * N + c, i); a = b; b = c; }
      };
      each((k) => { first[k + 1]++; });
      for (let k = 0; k < N * N * N; k++) first[k + 1] += first[k];
      const spots = new Uint32Array(first[N * N * N]), next = first.slice();
      each((k, i) => { spots[next[k]++] = i; });
      return { all, begin, verse, word, first, spots };
    }
    function wordAt(i) {
      let lo = 0, hi = book.begin.length - 2;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (book.begin[m] <= i) lo = m; else hi = m - 1; }
      return lo;
    }
    // The last `n` sounds against the book from `lo` to `hi`: the least cost, where it ends and where it began.
    function against(n, lo, hi) {
      const from = sounds.length - n, W = hi - lo;
      let row = new Int32Array(W + 1), org = new Int32Array(W + 1);
      for (let j = 0; j <= W; j++) org[j] = j;
      for (let i = from; i < sounds.length; i++) {
        const s = swap[sounds[i]], e = extra[sounds[i]], next = new Int32Array(W + 1), o = new Int32Array(W + 1);
        next[0] = row[0] + e;
        for (let j = 1; j <= W; j++) {
          const x = book.all[lo + j - 1];
          let c = row[j - 1] + s[x], b = org[j - 1];
          if (row[j] + e < c) { c = row[j] + e; b = org[j]; }
          const l = extra[x] < 6 ? 2 : left[x];
          if (next[j - 1] + l < c) { c = next[j - 1] + l; b = o[j - 1]; }
          next[j] = c; o[j] = b;
        }
        row = next; org = o;
      }
      let best = 1;
      for (let j = 2; j <= W; j++) if (row[j] < row[best]) best = j;
      return { cost: row[best], end: lo + best, from: lo + org[best] };
    }
    // Where in the Quran the last `n` sounds stand best, and by how much the next place is worse.
    function search(n) {
      if (!book) book = bind();
      const votes = new Map(), end = sounds.length;
      let a = -1, b = -1;
      for (let i = end - n; i < end; i++) {
        const c = sounds[i];
        if (!counts(c)) continue;
        if (a >= 0) { const k = (a * N + b) * N + c; for (let q = book.first[k]; q < book.first[k + 1]; q++) { const e = (book.spots[q] + end - i) >> 4; votes.set(e, (votes.get(e) || 0) + 1); } }
        a = b; b = c;
      }
      const near = [];
      for (const [e, v] of votes) { const s = v + (votes.get(e + 1) || 0); if (s > 2) near.push([s, e]); }
      near.sort((x, y) => y[0] - x[0]);
      const found = [];
      for (const [, e] of near.slice(0, 16)) {
        const f = against(n, Math.max(0, (e << 4) - 2 * n), Math.min(book.all.length, (e << 4) + 48));
        if (!found.some((g) => Math.abs(g.end - f.end) < 12)) found.push(f);
      }
      found.sort((x, y) => x.cost - y.cost);
      return found.length ? { ...found[0], gap: found.length > 1 ? found[1].cost - found[0].cost : 1e3 } : null;
    }

    // The reader has left the surah for another: the last sounds stand in one place of the Quran, and nowhere in what is open:
    // a word said wrong here may be right in a verse like it elsewhere. They stand there nearly exactly, or, as people read,
    // less so but far better than anywhere else. A surah that was read to its end is left more easily than one in the middle.
    // Gives where the new reading began and is now, and how many of the last sounds belong to it.
    let looked = 0;
    function elsewhere() {
      if (total - looked < 3 && total >= looked) return null;
      looked = total;
      const unread = sounds.length - floor;
      if (over && unread >= 20) {
        // The basmala stands before any surah: what is read begins after it.
        if (!book) book = bind();
        const till = book.begin[4], f = against(20, 0, till);
        if (f.cost <= 0.3 * weigh(20) && f.end >= till - 2) { floor = cut = sounds.length; return null; }
      }
      for (const n of over ? [22, 28, 34, 44] : [34, 48, 64]) {
        if (unread < n) break;
        const all = weigh(n), f = search(n);
        if (!f || !(f.cost <= (over ? 0.2 : 0.12) * all && f.gap >= 12 || n >= 28 && f.cost <= (over ? 0.32 : 0.28) * all && f.gap >= (over ? 0.14 : 0.17) * all)) continue;
        const e = wordAt(f.end - 1), till = asset.packedAyahs[book.verse[e]];
        // The end of the surah before may be in it.
        let w = wordAt(f.from);
        while (asset.packedAyahs[book.verse[w]][0] < till[0]) w++;
        if (f.end - book.begin[w] < (over ? 0.7 : 0.9) * n) continue;
        const v = asset.packedAyahs[book.verse[w]];
        if ((till[0] === 1 && till[1] === 1) || (till[0] === 27 && till[1] === 30)) continue;
        // In the middle of a surah a few words are not enough, but for the beginning of another.
        if (v[0] === home || (place < 0 && words.some((x) => x.surah === v[0])) || !(over || n >= 64 || v[1] <= 2)) continue;
        if (likely(n).some(([lo, hi]) => ending(n, lo, hi)[0].some((c, j) => j > 0 && c <= 0.24 * all))) continue;
        // It may have begun before these.
        let long = n, start = w;
        for (let m = n + 8; m <= unread && m <= 150; m += 8) {
          const g = against(m, Math.max(0, f.end - 2 * m), f.end + 1);
          if (g.cost > Math.max(0.22, f.cost / all + 0.03) * weigh(m)) break;
          long = m; start = wordAt(g.from);
        }
        const s = asset.packedAyahs[book.verse[start]], now = { surah: v[0], ayah: till[1], word: book.word[e] };
        return s[0] === v[0] ? { surah: s[0], ayah: s[1], word: book.word[start], sounds: long, now } : { surah: v[0], ayah: v[1], word: book.word[w], sounds: n, now };
      }
      return null;
    }
    // Goes there, and gives what was heard since then.
    function go(v) {
      const heard = slice(sounds.length - v.sounds, sounds.length).map((k) => ({ p: SIGNS[k.p], conf: k.conf, from: k.at ? k.at[0] : undefined, to: k.at ? k.at[1] : undefined }));
      open([[v.surah, 1, 300]], { surah: v.surah, from: v.ayah, to: v.ayah }, true);
      entry = Math.max(0, index(v));
      const out = hear(heard);
      if (place < 0) {
        const w = index(v.now);
        if (w >= 0) { move(w, out); out[out.length - 1].began = { surah: v.surah, ayah: v.ayah, word: v.word }; judge(w, out); }
      }
      return out;
    }

    // How sure it has to be.
    const T = { gone: 0.6, shared: 0.8, sure: 0.7, word: 10, wordShare: 0.18, least: 0.8, cost: 18, share: 0.5, clear: 0.7, most: 26, fair: 0.78, murky: 0.93, crisp: 0.95, stop: 15, near: true, vowel: 0.93, last: 9, trace: null };
    // The words that were read up to this one, one after the other, and from when to when each was heard: `reach` is how far back.
    // With the one after it, when that was heard too.
    function row(n, reach) {
      const w = index(n), out = [];
      const span = (v) => { const x = said.get(v); return x && x.length && x[0].at && x[x.length - 1].at ? [x[0].at[0], x[x.length - 1].at[1]] : null; };
      const own = w < 0 ? null : span(w);
      if (!own) return out;
      for (let v = w, next = null; v >= 0; v--) {
        const s = span(v);
        if (!s || own[0] - s[0] > reach || (next && (s[1] > next[0] + 1600 || next[0] - s[1] > 32000))) break;
        out.unshift({ word: name(v), from: s[0], to: s[1], count: said.get(v).length }); next = s;
      }
      const s = w + 1 < words.length ? span(w + 1) : null;
      if (s && s[0] > own[0] && s[0] - own[1] < 16000 && s[1] - own[1] < 48000) out.push({ word: name(w + 1), from: s[0], to: s[1], count: said.get(w + 1).length });
      return out;
    }
    return {
      open, hear, pause, row, expect, elsewhere, go, spans, T,
      resume() { target = -1; },
      // The voice comes through well enough to miss that word: a short one is lost easily.
      misses(n) { const w = index(n); return w < 0 || consonants(words[w].ways[0] || []) > 1 || clearness() >= T.crisp; },
      was(n) { return state.get(index(n)); },
      // The word was left out.
      left(n) { const w = index(n); if (w >= 0) state.set(w, "missing"); },
      tone(n) { const w = index(n); return w < 0 ? null : tone(w); },
      get clear() { return clearness() >= T.murky; },
      get place() { return place < 0 ? null : name(place); },
      get lost() { return place < 0 || astray > 12 || odd > (over ? 12 : 26); },
      get heard() { return total; },
      // The last sounds stand where the reader is.
      get sure() { return place >= 0 && !astray && !odd; },
      // The surah was read to its end.
      get over() { return over; },
    };
  };
})();
