"""Generate procedural PBR textures for Shenzhen Bao'an International Airport (ZGSZ / SZX).
Highlights Massimiliano Fuksas's iconic hexagonal honeycomb double-skin T3 "大飞鱼" roof!
Run with system Python (PIL installed) before invoking Blender MCP.
"""

import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent / "textures"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def make_honeycomb_roof(size=1024):
    """Fuksas iconic silver-white aluminum hexagonal honeycomb double-skin roof & skylights."""
    img = Image.new("RGB", (size, size), (228, 232, 236))
    draw = ImageDraw.Draw(img)

    # Seamless staggered hexagonal honeycomb cell grid (32x16 tiles)
    dx = 32
    dy = 28
    # Draw subtle metallic panel grain
    for y in range(0, size, 4):
        s = int(4 * math.sin(y * 0.08))
        draw.line([(0, y), (size, y)], fill=(226 + s, 231 + s, 236 + s))

    for row in range(-1, size // dy + 3):
        cy = row * dy
        x_off = (dx // 2) if (row % 2 == 1) else 0
        for col in range(-1, size // dx + 3):
            cx = col * dx + x_off
            # Outer hexagonal aluminum frame
            r_out = 13.5
            r_in = 8.8
            pts_out = [
                (cx + r_out * math.cos(math.radians(a)), cy + r_out * math.sin(math.radians(a)))
                for a in range(30, 390, 60)
            ]
            pts_in = [
                (cx + r_in * math.cos(math.radians(a)), cy + r_in * math.sin(math.radians(a)))
                for a in range(30, 390, 60)
            ]
            # Crisp bright aluminum web + recessed glazed skylight cell
            draw.polygon(pts_out, fill=(234, 238, 242), outline=(176, 184, 194))
            # Vary skylight translucency slightly for sparkling organic Fuksas skin effect!
            h = (row * 19 + col * 37) % 11
            if h < 7:
                cell_col = (72 + h * 4, 114 + h * 5, 146 + h * 4)
            else:
                cell_col = (196, 206, 214)  # solid insulated aluminum honeycomb cell
            draw.polygon(pts_in, fill=cell_col, outline=(140, 152, 166))

    img.save(OUT_DIR / "szx_honeycomb_roof.png", optimize=True)


def make_curtain_glass(size=1024):
    """Subtropical sky-blue glazed double-skin facade with diamond/hex diagrid mullions."""
    img = Image.new("RGB", (size, size), (46, 94, 134))
    draw = ImageDraw.Draw(img)

    for y in range(size):
        t = y / max(1, size - 1)
        r = int(66 + (26 - 66) * t)
        g = int(124 + (64 - 124) * t)
        b = int(168 + (104 - 168) * t)
        draw.line([(0, y), (size, y)], fill=(r, g, b))

    # Diagonal white aluminum honeycomb-diagrid struts
    step = 64
    for i in range(-size, size * 2, step):
        draw.line([(i, 0), (i + size, size)], fill=(214, 222, 230), width=4)
        draw.line([(i, 0), (i - size, size)], fill=(214, 222, 230), width=4)
    for y in range(0, size, 128):
        draw.rectangle([0, y, size, y + 6], fill=(190, 200, 210))

    img.save(OUT_DIR / "szx_curtain_glass.png", optimize=True)


def make_satellite_ribbed_roof(size=1024):
    """Crisp bright white ribbed skylight roof for Shenzhen X-Shaped Satellite Concourse."""
    img = Image.new("RGB", (size, size), (232, 236, 240))
    draw = ImageDraw.Draw(img)
    for y in range(0, size, 32):
        draw.rectangle([0, y, size, y + 26], fill=(235, 239, 243))
        draw.rectangle([0, y + 26, size, y + 32], fill=(166, 176, 188))
    for x in range(0, size, 128):
        draw.rectangle([x, 0, x + 16, size], fill=(102, 148, 182))
        draw.rectangle([x, 0, x + 2, size], fill=(208, 216, 224))
        draw.rectangle([x + 14, 0, x + 16, size], fill=(208, 216, 224))
    img.save(OUT_DIR / "szx_satellite_roof.png", optimize=True)


def make_road_asphalt(size=512):
    img = Image.new("RGB", (size, size), (58, 62, 68))
    draw = ImageDraw.Draw(img)
    draw.rectangle([16, 0, 22, size], fill=(230, 232, 236))
    draw.rectangle([size - 22, 0, size - 16, size], fill=(230, 232, 236))
    for y in range(0, size, 64):
        draw.rectangle([size // 2 - 3, y + 8, size // 2 + 3, y + 40], fill=(235, 235, 235))
    img.save(OUT_DIR / "szx_road_asphalt.png", optimize=True)


if __name__ == "__main__":
    make_honeycomb_roof()
    make_curtain_glass()
    make_satellite_ribbed_roof()
    make_road_asphalt()
    print("Generated ZGSZ Shenzhen Bao'an textures in", OUT_DIR)
