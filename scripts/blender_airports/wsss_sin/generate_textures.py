"""Generate procedural PBR textures (512x512 PNG) for Singapore Changi International Airport (WSSS / SIN)."""

import math
from pathlib import Path
from PIL import Image, ImageDraw

TEX_DIR = Path(__file__).resolve().parent / "textures"
TEX_DIR.mkdir(parents=True, exist_ok=True)


def _clamp(v):
    return max(0, min(255, int(v)))


def make_jewel_diagrid():
    """Moshe Safdie's iconic Jewel Changi triangular glass-and-steel diagrid dome skin."""
    w, h = 512, 512
    alb = Image.new("RGB", (w, h), (34, 86, 108))
    emi = Image.new("RGB", (w, h), (18, 42, 34))
    da = ImageDraw.Draw(alb)
    de = ImageDraw.Draw(emi)

    # Subtle faceted glass tone variation per triangle + warm Forest Valley / golden interior glow
    step = 64
    for gy in range(0, h, step):
        for gx in range(0, w, step):
            # Subtle sapphire-emerald facet shift
            v = ((gx * 7 + gy * 13) % 24) - 12
            da.polygon([(gx, gy), (gx + step, gy), (gx + step // 2, gy + step // 2)],
                       fill=(_clamp(34 + v), _clamp(92 + v), _clamp(116 + v)))
            da.polygon([(gx, gy + step), (gx + step, gy + step), (gx + step // 2, gy + step // 2)],
                       fill=(_clamp(28 + v), _clamp(82 + v), _clamp(104 + v)))
            # Warm golden interior retail & emerald canopy glow for dusk/night
            de.polygon([(gx, gy), (gx + step, gy), (gx + step // 2, gy + step // 2)],
                       fill=(195, 168, 108))
            de.polygon([(gx, gy + step), (gx + step, gy + step), (gx + step // 2, gy + step // 2)],
                       fill=(145, 175, 118))

    # Crisp white-silver steel triangular diagrid web
    for k in range(-h, w + h, step):
        da.line([(k, 0), (k + h, h)], fill=(228, 234, 240), width=4)
        da.line([(k, h), (k + h, 0)], fill=(228, 234, 240), width=4)
        de.line([(k, 0), (k + h, h)], fill=(22, 24, 28), width=4)
        de.line([(k, h), (k + h, 0)], fill=(22, 24, 28), width=4)
    for y in range(0, h, step // 2):
        da.line([(0, y), (w, y)], fill=(216, 224, 232), width=3)
        de.line([(0, y), (w, y)], fill=(18, 20, 24), width=3)

    alb.save(TEX_DIR / "sin_jewel_diagrid_albedo.png")
    emi.save(TEX_DIR / "sin_jewel_diagrid_emissive.png")


def make_t3_louver_roof():
    """SOM's iconic Terminal 3 butterfly sun-louver geometric skylight ceiling grid."""
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (204, 208, 212))
    draw = ImageDraw.Draw(img)
    cell = 32
    for y in range(0, h, cell):
        for x in range(0, w, cell):
            # Subtle skylight cutout rectangle + silver butterfly baffle blade
            draw.rectangle([(x + 3, y + 3), (x + cell - 4, y + cell - 4)], fill=(166, 176, 184))
            draw.rectangle([(x + 6, y + 10), (x + cell - 7, y + cell - 11)], fill=(224, 230, 236))
            draw.line([(x, y), (x + cell, y)], fill=(132, 138, 144), width=2)
            draw.line([(x, y), (x, y + cell)], fill=(132, 138, 144), width=2)
    img.save(TEX_DIR / "sin_t3_louver_roof.png")


def make_curtain_glass():
    w, h = 512, 512
    alb = Image.new("RGB", (w, h))
    rgh = Image.new("L", (w, h))
    emi = Image.new("RGB", (w, h))
    pa, pr, pe = alb.load(), rgh.load(), emi.load()

    for y in range(h):
        for x in range(w):
            mx = (x % 32) < 3
            my = (y % 64) < 3
            floor_band = (y % 128) < 11
            if mx or my or floor_band:
                pa[x, y] = (162, 168, 174) if floor_band else (88, 102, 114)
                pr[x, y] = 160
                pe[x, y] = (8, 10, 12)
            else:
                gy = (y % 64) / 64.0
                grad = math.sin(gy * math.pi) * 14.0
                pa[x, y] = (_clamp(58 + grad * 0.6), _clamp(112 + grad), _clamp(144 + grad * 1.1))
                pr[x, y] = _clamp(26 + int(gy * 12))
                seed = ((x // 32) * 37 + (y // 64) * 71) % 17
                k = (0.74 + (seed / 17.0) * 0.26) * (1.0 if (y % 256) < 168 else 0.72)
                pe[x, y] = (_clamp(255 * k), _clamp(220 * k), _clamp(155 * k))

    alb.save(TEX_DIR / "sin_curtain_albedo.png")
    rgh.save(TEX_DIR / "sin_curtain_rough.png")
    emi.save(TEX_DIR / "sin_curtain_emissive.png")


def make_concrete_and_road():
    w, h = 512, 512
    con = Image.new("RGB", (w, h))
    pc = con.load()
    for y in range(h):
        for x in range(w):
            seam = (x % 128) < 2 or (y % 128) < 2
            n = ((x * 17 ^ y * 31) & 15) - 7
            b = (166 if seam else 188) + n * 0.55
            pc[x, y] = (_clamp(b), _clamp(b), _clamp(b - 3))
    con.save(TEX_DIR / "sin_concrete_plinth.png")

    road = Image.new("RGB", (w, h), (58, 62, 66))
    draw = ImageDraw.Draw(road)
    draw.rectangle([(0, 0), (16, h)], fill=(172, 174, 176))
    draw.rectangle([(w - 16, 0), (w, h)], fill=(172, 174, 176))
    draw.rectangle([(24, 0), (30, h)], fill=(236, 200, 48))
    draw.rectangle([(w - 30, 0), (w - 24, h)], fill=(236, 200, 48))
    for lx in (142, 256, 370):
        for y0 in range(0, h, 64):
            draw.rectangle([(lx - 3, y0), (lx + 3, y0 + 34)], fill=(236, 238, 240))
    road.save(TEX_DIR / "sin_road_asphalt.png")


def generate_all_textures():
    make_jewel_diagrid()
    make_t3_louver_roof()
    make_curtain_glass()
    make_concrete_and_road()
    print(f"[WSSS] Generated PBR textures in {TEX_DIR}")


if __name__ == "__main__":
    generate_all_textures()
