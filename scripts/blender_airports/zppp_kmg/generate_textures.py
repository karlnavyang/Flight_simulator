"""Generate 1024x1024 PBR textures for Kunming Changshui International Airport (ZPPP / KMG)."""

import math
from pathlib import Path
from PIL import Image, ImageDraw

TEX_DIR = Path(__file__).resolve().parent / "textures"
TEX_DIR.mkdir(parents=True, exist_ok=True)


def make_golden_roof():
    """Signature Kunming Changshui warm champagne-gold standing-seam roof panels."""
    w, h = 1024, 1024
    img = Image.new("RGB", (w, h), (208, 174, 114))
    px = img.load()
    for y in range(h):
        # Subtle cross-panel seam every 64 px
        row_mod = y % 64
        row_shade = -14 if row_mod < 2 else (6 if row_mod == 2 else 0)
        for x in range(w):
            # Standing seam rib every 16 px
            col_mod = x % 16
            rib = -18 if col_mod == 0 else (10 if col_mod == 1 else 0)
            # Gentle champagne metallic grain
            wave = int(6 * math.sin(x * 0.04 + y * 0.015) + 4 * math.cos(y * 0.08))
            r = max(0, min(255, 212 + rib + row_shade + wave))
            g = max(0, min(255, 176 + int((rib + row_shade + wave) * 0.88)))
            b = max(0, min(255, 112 + int((rib + row_shade + wave) * 0.65)))
            px[x, y] = (r, g, b)
    img.save(TEX_DIR / "zppp_golden_roof.png")


def make_ribbon_gold():
    """Rich iridescent warm bronze-gold brushed finish for the 7 sweeping '七彩云南' arch ribbons."""
    w, h = 1024, 512
    img = Image.new("RGB", (w, h), (196, 146, 72))
    px = img.load()
    for y in range(h):
        band = int(14 * math.sin(y / h * math.pi * 6.0))
        seam = -22 if (y % 64) < 3 else 0
        for x in range(w):
            streak = int(8 * math.sin(x * 0.03) + 4 * math.cos(x * 0.11 + y * 0.02))
            d = band + seam + streak
            r = max(0, min(255, 204 + d))
            g = max(0, min(255, 152 + int(d * 0.82)))
            b = max(0, min(255, 76 + int(d * 0.55)))
            px[x, y] = (r, g, b)
    img.save(TEX_DIR / "zppp_ribbon_gold.png")


def make_curtain_glass():
    """Modern solar-control teal-blue curtain wall with crisp silver mullions & warm interior glow."""
    w, h = 1024, 1024
    img = Image.new("RGB", (w, h), (42, 92, 128))
    draw = ImageDraw.Draw(img)
    px = img.load()

    # Vertical sky-to-ground gradient with subtle warm concourse interior light bands
    for y in range(h):
        t = y / h
        floor_band = 0.0
        for fc in (0.28, 0.66):
            dist = abs(t - fc)
            if dist < 0.12:
                floor_band += (1.0 - dist / 0.12) * 0.35
        for x in range(w):
            panel_var = 8 * math.sin((x // 64) * 1.7 + (y // 128) * 2.3)
            r = int(max(0, min(255, 44 + 34 * (1.0 - t) + floor_band * 115 + panel_var)))
            g = int(max(0, min(255, 92 + 48 * (1.0 - t) + floor_band * 90 + panel_var)))
            b = int(max(0, min(255, 126 + 52 * (1.0 - t) + floor_band * 35 + panel_var)))
            px[x, y] = (r, g, b)

    # Structural mullions & floor slabs
    for x in range(0, w, 64):
        draw.rectangle([x, 0, x + 4, h], fill=(165, 174, 182))
    for y in range(0, h, 128):
        draw.rectangle([0, y, w, y + 6], fill=(148, 158, 166))
    # Main mezzanine slab spandrel band
    draw.rectangle([0, 480, w, 536], fill=(78, 86, 94))
    draw.rectangle([0, 480, w, 486], fill=(182, 170, 140))
    draw.rectangle([0, 530, w, 536], fill=(182, 170, 140))
    img.save(TEX_DIR / "zppp_curtain_glass.png")


def make_road_asphalt():
    """Viaduct asphalt with lane dividers and edge markings."""
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (58, 62, 66))
    draw = ImageDraw.Draw(img)
    px = img.load()
    for y in range(h):
        for x in range(w):
            n = ((x * 37 + y * 91) ^ (x * 13)) & 15
            v = 56 + (n - 8)
            px[x, y] = (v, v + 2, v + 4)
    # Yellow outer edge lines
    draw.rectangle([18, 0, 26, h], fill=(220, 185, 68))
    draw.rectangle([w - 26, 0, w - 18, h], fill=(220, 185, 68))
    # Dashed white lane lines
    for lx in (170, 342):
        for y in range(0, h, 64):
            draw.rectangle([lx - 3, y, lx + 3, y + 32], fill=(228, 232, 236))
    img.save(TEX_DIR / "zppp_road_asphalt.png")


if __name__ == "__main__":
    make_golden_roof()
    make_ribbon_gold()
    make_curtain_glass()
    make_road_asphalt()
    print(f"Generated ZPPP textures in {TEX_DIR}")
