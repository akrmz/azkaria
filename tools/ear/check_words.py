"""Checks that the words of our mushaf text (assets/quran/quran.txt) are numbered as the listening engine numbers
them (tools/ear/tilawa/ref-v6-45.json), and prints the figures that app/core/hifz.blood tests itself against.

usage: python -X utf8 tools/ear/check_words.py
"""
import json, re

ref = json.load(open('tools/ear/tilawa/ref-v6-45.json', encoding='utf-8'))
theirs = {(p[0], p[1]): len(p[2]) for p in ref['packedAyahs']}
bare = lambda w: re.sub('[أإآٱ]', 'ا', re.sub('[^ء-ي]', '', w))
odd, digest, words = [], 7, 0
for line in open('assets/quran/quran.txt', encoding='utf-8'):
    if line.startswith('#') or not line.strip(): continue
    s, a, text = line.rstrip('\n').split('|', 2)
    s, a = int(s), int(a)
    own = [bare(w) for w in text.split(' ') if bare(w)]
    if a == 1 and s not in (1, 9): own = own[4:]                 # the basmala above a surah
    n, joined = 0, False
    for w in own:
        if not joined: n += 1
        if w == 'بعدما': n += 1                                  # two words there
        joined = w in ('يا', 'ويا', 'ها') or ((s, a) == (20, 94) and w == 'ابن') or ((s, a) == (72, 16) and w == 'وان')
    if n != theirs[s, a]: odd.append((s, a, n, theirs[s, a]))
    digest = (digest * 31 + n) % 1000003
    words += n
print('verses that differ:', odd)
print('words', words, 'digest', digest)
raise SystemExit(bool(odd))
