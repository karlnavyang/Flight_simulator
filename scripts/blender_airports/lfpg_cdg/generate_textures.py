"""Generate procedural PBR textures for Paris Charles de Gaulle Airport (LFPG / CDG).
Captures Paul Andreu's 1974 Brutalist T1 circular cylinder + T2A-2G curved concrete/glass halls.
Run with system Python (PIL installed) before invoking Blender MCP.
"""

import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent / "textures"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def make_t1_brutalist_facade(size=1024):
    """Paul Andreu's iconic 1974 T1 circular cylinder: horizontal raw concrete bands,
    vertical fluted fins, and recessed dark-bronze glazed strips."""
    img = Image.new("RGB", (size, size), (196, 192, 184))
    draw = ImageDraw.Draw(img)

    # 8 architectural floor bands (alternating sculpted concrete spandrels & dark ribbon windows)
    band_h = size // 8
    for fl in range(8):
        y0 = fl * band_h
        # Ribbed raw Parisian concrete floor spandrel
        draw.rectangle([0, y0, size, y0 + int(band_h * 0.56)], fill=(198, 194, 185))
        draw.line([(0, y0), (size, y0)], fill=(152, 148, 140), width=3)
        draw.line([(0, y0 + int(band_h * 0.56)), (size, y0 + int(band_h * 0.56))], fill=(124, 120, 114), width=3)
        # Recessed smoked bronze-blue glass ribbon
        draw.rectangle([0, y0 + int(band_h * 0.56) + 2, size, y0 + band_h - 2], fill=(42, 54, 68))

    # Crisp vertical Brutalist concrete ribs wrapping around the cylinder
    for x in range(0, size, 24):
        draw.rectangle([x, 0, x + 5, size], fill=(210, 206, 198))
        draw.line([(x + 5, 0), (x + 5, size)], fill=(142, 138, 130), width=2)

    img.save(OUT_DIR / "cdg_t1_brutalist.png", optimize=True)


def make_t2_curved_roof(size=1024):
    """Paul Andreu T2 signature curved metallic-grey & architectural concrete shell roof with transverse ribs."""
    img = Image.new("RGB", (size, size), (192, 198, 204))
    draw = ImageDraw.Draw(img)

    for y in range(0, size, 16):
        sh = int(6 * math.sin(y * 0.08))
        draw.rectangle([0, y, size, y + 14], fill=(194 + sh, 200 + sh, 206 + sh))
        draw.line([(0, y + 15), (size, y + 15)], fill=(152, 158, 166), width=1)

    # Bold transverse structural concrete/steel arch ribs
    for x in range(0, size, 128):
        draw.rectangle([x, 0, x + 12, size], fill=(148, 154, 162))
        draw.rectangle([x + 12, 0, x + 16, size], fill=(224, 228, 234))

    img.save(OUT_DIR / "cdg_t2_curved_roof.png", optimize=True)


def make_curtain_glass(size=1024):
    """Parisian structural space-frame glass curtain wall (T2F, TGV wave hall, Hall L/M)."""
    img = Image.new("RGB", (size, size), (44, 78, 108))
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(64 + (26 - 64) * t)
        g = int(106 + (52 - 106) * t)
        b = int(142 + (82 - 142) * t)
        draw.line([(0, y), (size, y)], fill=(r, g, b))

    for x in range(0, size, 32):
        draw.rectangle([x, 0, x + 3, size], fill=(178, 188, 198))
    for y in range(0, size, 64):
        draw.rectangle([0, y, size, y + 3], fill=(164, 174, 186))
    # Subtle diagonal steel space-frame bracing
    for i in range(-size, size * 2, 128):
        draw.line([(i, 0), (i + size, size)], fill=(148, 162, 176), width=2)

    img.save(OUT_DIR / "cdg_glass_curtain.png", optimize=True)


def make_road_asphalt(size=512):
    img = Image.new("RGB", (size, size), (56, 60, 66))
    draw = ImageDraw.Draw(img)
    draw.rectangle([16, 0, 22, size], fill=(230, 232, 236))
    draw.rectangle([size - 22, 0, size - 16, size], fill=(230, 232, 236))
    for y in range(0, size, 64):
        draw.rectangle([size // 2 - 3, y + 8, size // 2 + 3, y + 40], fill=(235, 235, 235))
    img.save(OUT_DIR / "cdg_road_asphalt.png", optimize=True)


if __name__ == "__main__":
    make_t1_brutalist_facade()
    make_t2_curved_roof()
    make_curtain_glass()
    make_road_asphalt()
    print("Generated LFPG Paris CDG textures in", OUT_DIR)
