"""產生持股助理的圖示（桌面捷徑 .ico、網頁分頁圖示、iPhone 主畫面圖示）。執行：python tools/make_icon.py"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "app" / "static"
S = 1024

# 深藍漸層圓角方塊（跟網頁頂欄同色系）
bg = Image.new("RGBA", (S, S))
px = bg.load()
for y in range(S):
    for x in range(S):
        t = (x * 0.4 + y * 0.6) / S
        px[x, y] = (int(0x1e + (0x0b - 0x1e) * t), int(0x3a + (0x12 - 0x3a) * t), int(0x8a + (0x24 - 0x8a) * t), 255)
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=220, fill=255)
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
img.paste(bg, (0, 0), mask)

# 淡淡的格線：畫在獨立圖層再疊上去，才會是半透明
grid = Image.new("RGBA", (S, S), (0, 0, 0, 0))
g = ImageDraw.Draw(grid)
for i in range(1, 4):
    y = 180 + i * 170
    g.line([(150, y), (S - 150, y)], fill=(255, 255, 255, 30), width=6)
img = Image.alpha_composite(img, grid)

d = ImageDraw.Draw(img)
green, red, white = (34, 197, 94, 255), (239, 68, 68, 255), (255, 255, 255, 255)
# K 棒：綠一根、紅三根（台股紅漲綠跌）
for x, top, bot, wt, wb, c in [(250, 520, 700, 470, 760, green), (410, 470, 620, 420, 680, red),
                               (570, 380, 540, 330, 600, red), (730, 260, 450, 200, 500, red)]:
    d.line([(x, wt), (x, wb)], fill=c, width=22)
    d.rounded_rectangle([x - 52, top, x + 52, bot], radius=14, fill=c)
# 上升趨勢線與箭頭
pts = [(190, 760), (360, 640), (520, 600), (680, 430), (830, 270)]
d.line(pts, fill=white, width=34, joint="curve")
for x, y in pts[:-1]:
    d.ellipse([x - 22, y - 22, x + 22, y + 22], fill=white)
d.polygon([(870, 225), (760, 250), (850, 340)], fill=white)

img.save(OUT / "icon-1024.png")
img.resize((512, 512), Image.LANCZOS).save(OUT / "icon-512.png")
img.resize((180, 180), Image.LANCZOS).save(OUT / "apple-touch-icon.png")
img.save(OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("圖示已產生：", OUT)
