"""Zeichnet das App-Icon (schwarzes Quadrat mit weißer Welle) in allen Größen.
python tools/make_icons.py   (braucht Pillow)"""
import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "ui"
OUT.mkdir(parents=True, exist_ok=True)
S = 1024


def icon():
    k = 2  # doppelt groß zeichnen, dann glatt verkleinern
    n = S * k
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((64 * k, 64 * k, n - 64 * k, n - 64 * k), radius=210 * k, fill=(16, 16, 16, 255))
    # Atlas: Globus wie im Logo der App (Kreis, zwei Breitengrade, Meridian-Bogen), in Akzent-Orange
    col = (232, 128, 94, 255)
    w = 40 * k
    cx = cy = n / 2
    R = 0.31 * n

    def stroke(points):  # dicht gesetzte Kreise = runder, sauberer Strich
        for x, y in points:
            d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=col)

    steps = 2400
    stroke((cx + R * math.cos(2 * math.pi * i / steps), cy + R * math.sin(2 * math.pi * i / steps)) for i in range(steps))
    for dy in (-0.33, 0.33):  # Breitengrade
        y = cy + dy * 2 * R * 0.75
        half = math.sqrt(max(R * R - (y - cy) ** 2, 0))
        stroke((cx - half + 2 * half * i / 800, y) for i in range(801))
    for sx in (-1, 1):  # Meridian als Ellipse
        stroke((cx + sx * 0.42 * R * math.sin(math.pi * i / 1200), cy - R + 2 * R * i / 1200) for i in range(1201))
    return img.resize((S, S), Image.LANCZOS)


big = icon()
big.resize((256, 256), Image.LANCZOS).save(OUT / "icon.png")
big.save(OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("Icons in", OUT)
