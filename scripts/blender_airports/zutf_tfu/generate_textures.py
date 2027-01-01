"""Generate procedural PBR textures (512x512 PNG) for Chengdu Tianfu International Airport (ZUTF / TFU)."""

import math
from pathlib import Path
from PIL import Image, ImageDraw

TEX_DIR = Path(__file__).resolve().parent / "textures"
TEX_DIR.mkdir(parents=True, exist_ok=True)


def _clamp(v):
    return max(0, min(255, int(v)))


def make_sunbird_roof():
    """Luminous pearl-silver / warm champagne standing-seam metallic roof for ZUTF Twin Sunbird terminals."""
    w, h = 512, 512
    alb = Image.new("RGB", (w, h))
    rgh = Image.new("L", (w, h))
    pa, pr = alb.load(), rgh.load()

    for y in range(h):
        for x in range(w):
            seam_x = (x % 32) < 2
            seam_y = (y % 96) < 2
            rib = math.sin(x * 2.0 * math.pi / 32.0) * 6.0
            base = 224 + rib
            if seam_x:
                base -= 20
            if seam_y:
                base -= 28
            # Subtle warm pearl-champagne silver tone (signature Chengdu Sunbird metallic finish)
            pa[x, y] = (_clamp(base + 4), _clamp(base + 1), _clamp(base - 5))
            pr[x, y] = _clamp(78 + int(abs(rib) * 2.5) + (48 if (seam_x or seam_y) else 0))

    alb.save(TEX_DIR / "tfu_sunbird_roof_albedo.png")
    rgh.save(TEX_DIR / "tfu_sunbird_roof_rough.png")


def make_curtain_glass():
    """Sleek modern sky-teal architectural glass curtain wall with warm golden-amber interior departure glow."""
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
                pa[x, y] = (176, 174, 168) if floor_band else (98, 112, 124)
                pr[x, y] = 158
                pe[x, y] = (10, 10, 12)
            else:
                gy = (y % 64) / 64.0
                grad = math.sin(gy * math.pi) * 14.0
                pa[x, y] = (_clamp(68 + grad * 0.7), _clamp(118 + grad), _clamp(150 + grad * 1.1))
                pr[x, y] = _clamp(26 + int(gy * 12))
                seed = ((x // 32) * 41 + (y // 64) * 73) % 19
                k = (0.74 + (seed / 19.0) * 0.26) * (1.0 if (y % 256) < 168 else 0.70)
                pe[x, y] = (_clamp(255 * k), _clamp(214 * k), _clamp(146 * k))

    alb.save(TEX_DIR / "tfu_curtain_albedo.png")
    rgh.save(TEX_DIR / "tfu_curtain_rough.png")
    emi.save(TEX_DIR / "tfu_curtain_emissive.png")


def make_concrete_and_road():
    w, h = 512, 512
    con = Image.new("RGB", (w, h))
    pc = con.load()
    for y in range(h):
        for x in range(w):
            seam = (x % 128) < 2 or (y % 128) < 2
            n = ((x * 19 ^ y * 29) & 15) - 7
            b = (168 if seam else 190) + n * 0.55
            pc[x, y] = (_clamp(b + 2), _clamp(b), _clamp(b - 4))
    con.save(TEX_DIR / "tfu_concrete_plinth.png")

    road = Image.new("RGB", (w, h), (58, 62, 68))
    draw = ImageDraw.Draw(road)
    draw.rectangle([(0, 0), (16, h)], fill=(178, 178, 176))
    draw.rectangle([(w - 16, 0), (w, h)], fill=(178, 178, 176))
    draw.rectangle([(24, 0), (30, h)], fill=(238, 240, 242))
    draw.rectangle([(w - 30, 0), (w - 24, h)], fill=(238, 240, 242))
    for lx in (142, 256, 370):
        for y0 in range(0, h, 64):
            draw.rectangle([(lx - 3, y0), (lx + 3, y0 + 34)], fill=(236, 238, 240))
    road.save(TEX_DIR / "tfu_viaduct_asphalt.png")


def generate_all_textures():
    make_sunbird_roof()
    make_curtain_glass()
    make_concrete_and_road()
    print(f"[ZUTF] Generated PBR textures in {TEX_DIR}")


if __name__ == "__main__":
    generate_all_textures()
