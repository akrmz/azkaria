// A second pair of ears for the vowels: a model of the pronunciation (HisnLabs Tajweed v2) hears a few seconds again, and for
// each vowel of the words that were read it is asked which is likelier, the one that is written or another.
//
//   const v = makeVowels(run, mel);          `run(feeds)` runs the model, `mel(pcm)` prepares the sound
//   v.judge(pcm, words)                      words: entries of the reference's `dict`, all that is said in `pcm`; for each
//     { score, slot, other, said, clean, beside }   score: how much likelier another vowel is than the written one, in nats;
//                                            slot: after how many letters that vowel stands; other: "a", "i" or "u";
//                                            said: the word with what was heard; clean: its letters were all heard;
//                                            beside: those next to the vowel were
//   v.unsaid(pcm, words, from, to)           how much was heard of each of the words `from` to `to`, if they are taken for left
//                                            out: 0 nothing, 1 as well with it as without, 2 all of it
"use strict";
var makeVowels = (function () {
  const SIGNS = Array.from("ءبتثجحخدذرزسشصضطظعغفقكلمنهويا\u06E6\u06E5\u064E\u064F\u0650\u06EAـٲڇں\u06FE\u06DC\u0619"), M = SIGNS.length + 1;
  const V = { a: "\u064E", i: "\u0650", u: "\u064F" }, NAME = { "\u064E": "a", "\u0650": "i", "\u064F": "u" };
  const LONG = { "\u064E": "ا", "\u0650": "\u06E6", "\u064F": "\u06E5" }, SHORT = { "ā": "a", "ī": "i", "ū": "u" }, LENGTHEN = { a: "ā", i: "ī", u: "ū" };
  const SAME = { "ɫ": "ل", "ʀ": "ر", "ŋ": "ن", "ɱ": "م", Q: "ق", T: "ط", B: "ب", J: "ج", D: "د" }, KIN = { "ں": "ن", "\u06FE": "م", "ٲ": "ء" };
  const id = (c) => SIGNS.indexOf(c) + 1, vowel = (c) => c in NAME, long = (c) => c === "ا" || c === "\u06E6" || c === "\u06E5";
  const silent = (c) => long(c) || "ڇ\u06DC\u0619\u06EAـ".includes(c);   // how a sound is held, and not one of its own
  const ALL = Object.keys(NAME);

  // What is written: the vowels without their length, a doubled letter once.
  function written(text, k, out) {
    let letters = 0;
    Array.from(text).forEach((c, j) => {
      if (c === "§") return;
      const s = SHORT[c] || c;
      if (s in V) { out.push({ c: V[s], k, j, slot: letters }); return; }
      letters++;
      const l = SAME[c] || c, was = out[out.length - 1];
      if (!was || was.c !== l) out.push({ c: l, k, j, slot: letters });
    });
    return out;
  }
  const letters = (text) => written(text, 0, []).filter((x) => !vowel(x.c)).map((x) => x.c).join("");

  // -log of the chance that these frames hold these signs, in order and nothing else.
  function loss(lp, from, to, list) {
    const S = 2 * list.length + 1, x = new Int32Array(S);
    list.forEach((v, i) => { x[2 * i + 1] = v; });
    let a = new Float64Array(S).fill(-Infinity), b = new Float64Array(S);
    a[0] = lp[from * M]; if (S > 1) a[1] = lp[from * M + x[1]];
    for (let t = from + 1; t < to; t++) {
      for (let s = 0; s < S; s++) {
        let v = a[s];
        for (let d = 1; d <= 2 && d <= s; d++) {
          if (d === 2 && (!x[s] || x[s] === x[s - 2])) break;
          const w = a[s - d];
          if (w > v) v = w + Math.log1p(Math.exp(v - w)); else if (w > -Infinity) v += Math.log1p(Math.exp(w - v));
        }
        b[s] = v + lp[t * M + x[s]];
      }
      [a, b] = [b, a];
    }
    const p = a[S - 1], q = S > 1 ? a[S - 2] : -Infinity, m = Math.max(p, q);
    return m === -Infinity ? 1e9 : -(m + Math.log1p(Math.exp(Math.min(p, q) - m)));
  }

  return function (run, mel) {
    // What the model hears in the sound: the chance of every sign in every frame, and the likeliest signs with where they are.
    function listen(pcm) {
      const m = mel(pcm), frames = m.byteLength / 320;
      const out = run([{ name: "mel", type: "float32", dims: [1, 80, frames], data: m }, { name: "riwaya", type: "int64", dims: [1], data: new BigInt64Array([0n]).buffer }])[0];
      const lp = new Float32Array(out.data), T = lp.length / M;
      const heard = [];
      for (let t = 0, was = 0; t < T; t++) {
        let v = 0;
        for (let i = 1; i < M; i++) if (lp[t * M + i] > lp[t * M + v]) v = i;
        if (v && v !== was) heard.push({ v, a: t, b: t }); else if (v) heard[heard.length - 1].b = t;
        was = v;
      }
      return { lp, T, heard };
    }
    // The signs that were heard laid along what is written: for each written one the heard one, or -1.
    function along(heard, words) {
      const y = [];
      heard.forEach((h, n) => {
        let c = SIGNS[h.v - 1];
        if (silent(c)) return;
        c = KIN[c] || c;
        if (y.length && y[y.length - 1].c === c && !vowel(c)) return;
        y.push({ c, n });
      });
      // Laid along what is written.
      const x = [];
      words.forEach((e, k) => written(e[1], k, x));
      const cost = (a, b) => (a === b ? 0 : vowel(a) && vowel(b) ? 0.6 : vowel(a) !== vowel(b) ? 2.1 : 1), D = [];
      for (let i = 0; i <= x.length; i++) {
        D.push(new Float64Array(y.length + 1));
        for (let j = 0; j <= y.length; j++) D[i][j] = !i ? j : !j ? i : Math.min(D[i - 1][j - 1] + cost(x[i - 1].c, y[j - 1].c), D[i - 1][j] + 1, D[i][j - 1] + 1);
      }
      const to = new Int32Array(x.length).fill(-1);
      for (let i = x.length, j = y.length; i && j;) {
        if (D[i][j] === D[i - 1][j - 1] + cost(x[i - 1].c, y[j - 1].c)) { to[--i] = --j; } else if (D[i][j] === D[i - 1][j] + 1) i--; else j--;
      }
      return { x, y, to, cost: D[x.length][y.length] };
    }

    // How much was heard of each of the words `from` to `to`, when those among them are taken for left out: 0 when the sound
    // is as well explained without the word, 1 when it is as well explained either way, 2 when all of it is there.
    function unsaid(pcm, words, from, to) {
      const { heard } = listen(pcm), rest = words.filter((_, k) => k < from || k > to), out = [];
      const base = along(heard, rest).cost;
      for (let k = from; k <= to; k++) {
        const { cost, x } = along(heard, words.filter((_, i) => i < from || i > to || i === k));
        out.push(1 - (cost - base) / Math.max(1, x.filter((s) => s.k === from).length));
      }
      return out;
    }

    function judge(pcm, words) {
      const { lp, heard } = listen(pcm), { x, y, to } = along(heard, words);
      const said = heard.map((h) => h.v), res = words.map(() => ({ score: -99, slot: 0, other: "", said: "", clean: false, beside: false })), all = words.map(() => []);
      const letter = words.map(() => "");
      x.forEach((s, i) => { if (to[i] >= 0 && !vowel(y[to[i]].c)) letter[s.k] += y[to[i]].c; });
      x.forEach((s, i) => {
        if (!vowel(s.c)) return;
        const last = i + 1 === x.length || x[i + 1].k !== s.k, loses = {};
        let g, none, held = 0;
        if (to[i] >= 0) {
          g = y[to[i]].n;
          let r = g + 1;
          while (r < heard.length && long(SIGNS[said[r] - 1])) r++;
          held = r - g - 1;
          const l = Math.max(0, g - 3), e = Math.min(heard.length, r + 3), t0 = heard[l].a, t1 = heard[e - 1].b + 1;
          for (const v of ALL) loses[v] = loss(lp, t0, t1, said.slice(l, g).concat(id(v), new Array(held).fill(id(LONG[v])), said.slice(r, e)));
          none = last ? loss(lp, t0, t1, said.slice(l, g).concat(said.slice(r, e))) : 1e9;   // at a stop it is not said
        } else {
          if (!i || to[i - 1] < 0) return;
          g = y[to[i - 1]].n + 1;
          while (g < heard.length && said[g] === said[g - 1]) g++;
          const l = Math.max(0, g - 3), e = Math.min(heard.length, g + 3), t0 = heard[l].a, t1 = heard[e - 1].b + 1;
          for (const v of ALL) loses[v] = loss(lp, t0, t1, said.slice(l, g).concat(id(v), said.slice(g, e)));
          none = loss(lp, t0, t1, said.slice(l, g).concat(said.slice(g, e)));
        }
        const other = ALL.filter((v) => v !== s.c).reduce((a, b) => (loses[a] <= loses[b] ? a : b)), score = Math.min(loses[s.c], none) - loses[other];
        if (score > 0) all[s.k].push([s.j, NAME[other]]);
        if (score <= res[s.k].score) return;
        const before = i && !vowel(x[i - 1].c) ? x[i - 1].c : "", after = i + 1 < x.length && !vowel(x[i + 1].c) ? x[i + 1].c : "", j = to[i];
        Object.assign(res[s.k], { score, slot: s.slot, other: NAME[other], beside: j >= 0 && (!before || (j > 0 && y[j - 1].c === before)) && (!after || (j + 1 < y.length && y[j + 1].c === after)) });
      });
      words.forEach((e, k) => {
        const t = Array.from(e[1]);
        for (const [j, v] of all[k]) t[j] = t[j] in SHORT ? LENGTHEN[v] : v;
        res[k].said = t.join("");
        res[k].clean = [e[1]].concat(e[7] || [], e[8] || []).some((f) => { const l = letters(f); return l === letter[k] || (l.length > 2 && l.endsWith("ن") && l.slice(0, -1) === letter[k]); });
      });
      return res;
    }
    return { judge, unsaid };
  };
})();
