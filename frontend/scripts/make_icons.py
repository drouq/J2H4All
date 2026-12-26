"""Draw the home-screen icons into frontend/public/icons/ (run once; the PNGs are
committed). Colours from the dark theme in src/index.css: panel background, ink text, run accent.

    backend/.venv/Scripts/python frontend/scripts/make_icons.py  (needs Pillow)
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parents[1] / "public" / "icons"
BG, FG, ACCENT = (20, 33, 31), (232, 240, 238), (45, 190, 170)
FONTS = ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf",
         "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]


def _font(px: int):
    for f in FONTS:
        if Path(f).exists():
            return ImageFont.truetype(f, px)
    return ImageFont.load_default()


def draw(size: int, safe: float) -> Image.Image:
    """`safe` is the share of the canvas the mark may use: maskable icons get
    cropped to a circle by Android, so their mark sits inside the middle 80%."""
    s = 4 * size  # draw large, downsample for smooth edges
    img = Image.new("RGB", (s, s), BG)
    d = ImageDraw.Draw(img)
    box = s * safe
    font = _font(int(box * 0.36))
    text = "J2H"
    left, t, r, b = d.textbbox((0, 0), text, font=font)
    w, h = r - left, b - t
    x, y = (s - w) / 2 - left, s / 2 - h * 0.75 - t
    d.text((x, y), text, font=font, fill=FG)
    # a stride line under the letters: the accent
    bar_w, bar_h = w * 0.9, max(4, box * 0.05)
    bx, by = (s - bar_w) / 2, s / 2 + h * 0.45
    d.rounded_rectangle([bx, by, bx + bar_w, by + bar_h], radius=bar_h / 2, fill=ACCENT)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    draw(192, 0.9).save(OUT / "icon-192.png")
    draw(512, 0.9).save(OUT / "icon-512.png")
    draw(512, 0.7).save(OUT / "maskable-512.png")
    draw(180, 0.9).save(OUT / "apple-touch-icon.png")  # iOS adds its own rounded corners
    print("wrote", sorted(p.name for p in OUT.iterdir()))


if __name__ == "__main__":
    main()
