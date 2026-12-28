"""Writes docs/review.html: every text of the app on one printable page, for a knowledgeable reader.

Run from the project folder. `NOTES` holds what the word-by-word comparison with other digital copies
of Hisn al-Muslim found worth a look (docs/DECISIONS.md, "Texts").
"""
import html, re
from pathlib import Path

read = lambda f: Path('app/content', f).read_text(encoding='utf-8')
CATS = re.findall(r'"([^"]+)"', re.search(r'CATEGORIES: \[str; 10\] = \[(.*?)\n\]', read('types.blood'), re.S).group(1))
NOTES = {
    25: 'في نسخ أخرى «وَشَرَكِهِ» بفتح الشين والراء، وهما روايتان.', 26: 'في نسخ أخرى «وَشَرَكِهِ» بفتح الشين والراء، وهما روايتان.',
    15: 'حسّنه ابن حجر وابن القيم، وجوّد النووي إسناده، وضعّفه الألباني.', 16: 'حسّنه ابن حجر وابن القيم، وجوّد النووي إسناده، وضعّفه الألباني.',
    17: 'حسّنه ابن حجر، وجوّد النووي إسناده، وضعّفه الألباني.', 18: 'حسّنه ابن حجر، وجوّد النووي إسناده، وضعّفه الألباني.',
    21: 'الموقوف جيد الإسناد عند ابن باز وقال: له حكم المرفوع، وقال المنذري: لا ينزل عن الحسن. وضعّفه الألباني (ضعيف الترغيب ٣٨٢، وقال في الضعيفة ٥٢٨٦: منكر).', 22: 'الموقوف جيد الإسناد عند ابن باز وقال: له حكم المرفوع، وقال المنذري: لا ينزل عن الحسن. وضعّفه الألباني (ضعيف الترغيب ٣٨٢، وقال في الضعيفة ٥٢٨٦: منكر).',
    29: 'قال الترمذي: حسن غريب، وضعّفه الألباني. والأصح لفظ «وجبت له الجنة» عند أبي داود ١٥٢٩ بلا عدد.', 30: 'قال الترمذي: حسن غريب، وضعّفه الألباني. والأصح لفظ «وجبت له الجنة» عند أبي داود ١٥٢٩ بلا عدد.',
    33: 'حسّنه ابن القيم، وحسّن إسناده شعيب وعبد القادر الأرناؤوط. وحسّنه الألباني في صحيح الجامع ٣٥٢ وضعّفه في ضعيف أبي داود.', 34: 'حسّنه ابن القيم، وحسّن إسناده شعيب وعبد القادر الأرناؤوط. وحسّنه الألباني في صحيح الجامع ٣٥٢ وضعّفه في ضعيف أبي داود.',
    40: 'العدد: في نسخ أخرى مرة واحدة، وفي الكتاب عشر مرات أو مرة عند الكسل. والعشر من حديث أبي أيوب.',
    46: 'حسّنه الألباني ثم رجع فضعّفه في السلسلة الضعيفة ٥٧٨٨. فهل يبقى العدد عشرًا؟', 47: 'حسّنه الألباني ثم رجع فضعّفه في السلسلة الضعيفة ٥٧٨٨. فهل يبقى العدد عشرًا؟',
    51: 'في إحدى النسخ «إِنْ أَمْسَكْتَ» بلا فاء.', 60: 'في إحدى النسخ «رَهْبَةً وَرَغْبَةً» بتقديم وتأخير.',
    82: 'في نسختين «وَالْحَمْدُ لِلَّهِ» بزيادة الواو.', 85: 'هنا مرة عند النزول؛ والثلاث في أذكار المساء.',
    140: 'حُذفت عبارة الراوي «أَوْ قَالَ: عَاجِلِهِ وَآجِلِهِ» من نص الدعاء.',
}
un = lambda s: s.replace('\\n', '\n').replace('\\"', '"').replace('\\$', '$').replace('\\\\', '\\')
esc = lambda s: html.escape(un(s)).replace('\n', '<br>')
S = r'"((?:[^"\\]|\\.)*)"'
zikr = re.findall(r'Zikr \{ id: (\d+)u32, cat: (\d+)u8, repeat: (\d+)u32, text: ' + S + ', source: ' + S + ', virtue: ' + S, read('azkar_data.blood'))
ayat = re.findall(r'Ayah \{ text: ' + S + ', place: ' + S, read('ayat_data.blood'))
names = re.findall(r'Name \{ name: ' + S + ', meaning: ' + S, read('places_data.blood'))
assert len(zikr) == 142 and len(ayat) == 82 and len(names) == 99
box = '<td class="c">☐</td><td class="w"></td>'
out = ['''<!DOCTYPE html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>مراجعة نصوص أذكاريا</title><style>
@font-face{font-family:Amiri;src:url(../assets/fonts/Amiri-Regular.ttf)}
body{font:15px/1.7 "Segoe UI",Tahoma,sans-serif;max-width:1000px;margin:24px auto;padding:0 16px;color:#222}
table{border-collapse:collapse;width:100%;margin-bottom:28px}td,th{border:1px solid #bbb;padding:6px 8px;vertical-align:top;text-align:right}
tr{break-inside:avoid}.t{font:21px/2 Amiri,serif}.s{color:#666;font-size:13px}.n{color:#8a4b00;font-size:13px}.c{text-align:center;font-size:20px;width:34px}.w{width:150px}
</style><h1>مراجعة نصوص أذكاريا</h1>
<p>هذه كل النصوص الدينية في البرنامج. ضع علامة أمام ما راجعته، واكتب التصحيح في الخانة الأخيرة.
قورنت الأذكار آليًا بثلاث نسخ رقمية أخرى من حصن المسلم، والآيات بنص تنزيل ونص quran.com، والملاحظات البنية هي الفروق التي تستحق النظر.
وجُمعت أحكام أهل العلم على الأحاديث من مواقع منشورة، وهي مكتوبة تحت كل نص. ولم يراجعها بعد أحد من أهل العلم، وذلك كله لا يغني عن مراجعتهم.</p>''']
for c, name in enumerate(CATS):
    out.append(f'<h2>{name}</h2><table><tr><th>رقم<th>النص والمصدر<th>العدد<th>صح<th>تصحيح</tr>')
    for i, cat, rep, text, src, virtue in zikr:
        if int(cat) != c: continue
        note = NOTES.get(int(i), '')
        out.append(f'<tr><td>{i}<td><div class="t">{esc(text)}</div><div class="s">{esc(src)}</div>' + (f'<div class="s">{esc(virtue)}</div>' if virtue else '') + (f'<div class="n">{note}</div>' if note else '') + f'<td>{rep}{box}</tr>')
    out.append('</table>')
out.append('<h2>آية اليوم</h2><table><tr><th>رقم<th>الآية<th>الموضع<th>صح<th>تصحيح</tr>')
out += [f'<tr><td>{k}<td class="t">{esc(t)}<td class="s">{esc(p)}{box}</tr>' for k, (t, p) in enumerate(ayat, 1)]
out.append('</table><h2>أسماء الله الحسنى</h2><table><tr><th>رقم<th>الاسم<th>المعنى<th>صح<th>تصحيح</tr>')
out += [f'<tr><td>{k}<td class="t">{esc(n)}<td>{esc(m)}{box}</tr>' for k, (n, m) in enumerate(names, 1)]
Path('docs/review.html').write_text('\n'.join(out + ['</table></html>']), encoding='utf-8', newline='\n')
print('docs/review.html', len(zikr), len(ayat), len(names))
