"""Generate procedural PBR textures for Kansai International Airport (RJBB / KIX).
Run with system Python (PIL installed) before invoking Blender MCP.
"""

import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent / "textures"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def make_aerofoil_steel_roof(size=1024):
    """Renzo Piano's signature brushed stainless-steel tiled aerofoil roof (82,000 interlocking panels)."""
    img = Image.new("RGB", (size, size), (206, 213, 220))
    draw = ImageDraw.Draw(img)

    # Subtle brushed steel panel grid (interlocking stainless panels along the wing chord)
    pw, ph = 32, 16
    for y in range(0, size, ph):
        row_idx = y // ph
        # Slight metallic tone variation per longitudinal wave band
        band_shift = int(7 * math.sin(row_idx * 0.42))
        for x in range(0, size, pw):
            col_idx = x // pw
            jitter = ((row_idx * 37 + col_idx * 17) % 13) - 6
            r = max(175, min(236, 206 + band_shift + jitter))
            g = max(180, min(240, 212 + band_shift + jitter))
            b = max(188, min(245, 220 + band_shift + jitter))
            draw.rectangle([x, y, x + pw - 1, y + ph - 1], fill=(r, g, b))
            # Crisp thin panel seam
            draw.line([(x, y), (x + pw, y)], fill=(154, 162, 172), width=1)
            draw.line([(x, y), (x, y + ph)], fill=(166, 174, 184), width=1)

    # Structural transverse steel roof ribs (every 128 px)
    for x in range(0, size, 128):
        draw.rectangle([x, 0, x + 5, size], fill=(138, 146, 158))
        draw.rectangle([x + 5, 0, x + 7, size], fill=(232, 238, 244))

    img.save(OUT_DIR / "kix_aerofoil_roof.png", optimize=True)


def make_curtain_glass(size=1024):
    """High-tech coastal blue-silver double-height glazing with steel mullions."""
    img = Image.new("RGB", (size, size), (42, 86, 124))
    draw = ImageDraw.Draw(img)

    # Sky reflection gradient top-to-bottom
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(58 + (24 - 58) * t)
        g = int(112 + (58 - 112) * t)
        b = int(156 + (92 - 156) * t)
        draw.line([(0, y), (size, y)], fill=(r, g, b))

    # Interior floor slab spandrel bands + subtle warm interior lights
    for band_y in (int(size * 0.46), int(size * 0.90)):
        draw.rectangle([0, band_y, size, band_y + 22], fill=(28, 42, 58))
        draw.line([(0, band_y), (size, band_y)], fill=(182, 194, 206), width=2)

    # Crisp aluminum vertical mullions & horizontal transoms
    for x in range(0, size, 32):
        draw.rectangle([x, 0, x + 3, size], fill=(168, 180, 192))
    for y in range(0, size, 64):
        draw.rectangle([0, y, size, y + 2], fill=(142, 156, 170))

    img.save(OUT_DIR / "kix_curtain_glass.png", optimize=True)


def make_solar_farm(size=512):
    """KIX Island 2 megawatt dark-blue photovoltaic solar panel array."""
    img = Image.new("RGB", (size, size), (14, 28, 56))
    draw = ImageDraw.Draw(img)
    for y in range(0, size, 16):
        # Service gap between tilted PV rows
        draw.rectangle([0, y, size, y + 3], fill=(48, 54, 58))
        for x in range(0, size, 24):
            draw.rectangle([x + 1, y + 4, x + 22, y + 14], fill=(18, 42, 86))
            draw.line([(x + 11, y + 4), (x + 11, y + 14)], fill=(78, 112, 164), width=1)
    img.save(OUT_DIR / "kix_solar_farm.png", optimize=True)


def make_road_asphalt(size=512):
    """Clean Japanese airport highway deck with crisp white lane markings."""
    img = Image.new("RGB", (size, size), (56, 60, 66))
    draw = ImageDraw.Draw(img)
    for y in range(0, size, 8):
        shift = (y * 13 % 7) - 3
        draw.line([(0, y), (size, y)], fill=(56 + shift, 60 + shift, 66 + shift))
    # Edge lines
    draw.rectangle([16, 0, 22, size], fill=(228, 232, 236))
    draw.rectangle([size - 22, 0, size - 16, size], fill=(228, 232, 236))
    # Center dashed line
    for y in range(0, size, 64):
        draw.rectangle([size // 2 - 3, y + 8, size // 2 + 3, y + 40], fill=(232, 235, 240))
    img.save(OUT_DIR / "kix_road_asphalt.png", optimize=True)


if __name__ == "__main__":
    make_aerofoil_steel_roof()
    make_curtain_glass()
    make_solar_farm()
    make_road_asphalt()
    print("Generated RJBB Kansai textures in", OUT_DIR)
