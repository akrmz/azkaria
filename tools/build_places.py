"""Writes app/content/places_data.blood from names.txt and cities.txt. Run from the project folder."""
from pathlib import Path

rows = lambda f: [l.split('|') for l in Path('tools', f).read_text(encoding='utf-8').splitlines() if l.strip()]
names, cities = rows('names.txt'), rows('cities.txt')
out = ['/// Generated from tools/names.txt and tools/cities.txt.', 'namespace azkar.content', '', f'pub const NAMES: [Name; {len(names)}] = [']
out += [f'    Name {{ name: "{n}", meaning: "{m}" }},' for n, m in names]
out += [']', '', f'pub const CITIES: [City; {len(cities)}] = [']
out += [f'    City {{ name: "{n}", country: "{c}", lat: {float(a)}, lon: {float(o)}, method: {m}u8, zone: "{z}" }},' for n, c, a, o, m, z in cities]
Path('app/content/places_data.blood').write_text('\n'.join(out + [']', '']), encoding='utf-8', newline='\n')
