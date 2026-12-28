"""Development-time only: draws the icon."""
from PIL import Image, ImageDraw, ImageFilter

def icon(size):
    k = 8; n = 256 * k // 8 * 4; s = n / 256.0
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    P = lambda *a: [(x * s, y * s) for x, y in a]
    d.rounded_rectangle([8*s, 8*s, 248*s, 248*s], 56*s, fill=(14, 84, 66, 255))
    glow = Image.new('RGBA', (n, n), (0, 0, 0, 0)); g = ImageDraw.Draw(glow)
    g.ellipse([62*s, 78*s, 194*s, 210*s], fill=(255, 205, 110, 150)); glow = glow.filter(ImageFilter.GaussianBlur(20*s))
    im.alpha_composite(glow); d = ImageDraw.Draw(im)
    gold = (222, 178, 92, 255); deep = (178, 128, 48, 255)
    d.ellipse([112*s, 26*s, 144*s, 58*s], outline=gold, width=int(8*s))
    d.polygon(P((128, 48), (176, 96), (80, 96)), fill=gold)
    d.rounded_rectangle([74*s, 92*s, 182*s, 106*s], 6*s, fill=deep)
    d.polygon(P((84, 106), (172, 106), (184, 150), (166, 196), (90, 196), (72, 150)), fill=(255, 232, 170, 255))
    for x0, x1, x2 in ((112, 108, 114), (144, 148, 142)):
        d.line(P((x0, 106), (x1, 150), (x2, 196)), fill=deep, width=int(6*s))
    d.line(P((72, 150), (184, 150)), fill=deep, width=int(6*s))
    d.line(P((84, 106), (72, 150), (90, 196)), fill=gold, width=int(7*s)); d.line(P((172, 106), (184, 150), (166, 196)), fill=gold, width=int(7*s))
    d.rounded_rectangle([82*s, 194*s, 174*s, 208*s], 6*s, fill=gold); d.rounded_rectangle([98*s, 208*s, 158*s, 222*s], 6*s, fill=deep)
    return im.resize((size, size), Image.LANCZOS)

sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
base = icon(256); base.save('app/assets/azkar.ico', sizes=[(x, x) for x in sizes], append_images=[icon(x) for x in sizes[:-1]])
icon(512).save('tools/icon_preview.png')
