"""Generate 512x512 procedural PBR textures for Burj Khalifa (828m, Dubai)."""

from pathlib import Path
from PIL import Image, ImageDraw

TEX_DIR = Path(__file__).resolve().parent / "textures"
TEX_DIR.mkdir(parents=True, exist_ok=True)


def _hash(x, y, seed=31):
    n = (x * 374761393 + y * 668265263 + seed * 1442695041) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFFFFFF) / 4294967296.0


def generate_burj_textures():
    W = 512

    # 1. Iconic Burj Khalifa Silver-Blue Reflective Curtain Wall + Vertical Stainless Fins + LED Night Sparkle
    alb = Image.new("RGB", (W, W))
    rgh = Image.new("L", (W, W))
    emi = Image.new("RGB", (W, W))
    pa, pr, pe = alb.load(), rgh.load(), emi.load()

    # 8 floors vertically per tile (64px per floor), 16 vertical glass bays per tile (32px per bay)
    for y in range(W):
        fy = y % 64
        floor_idx = y // 64
        is_spandrel = fy < 14 or fy > 58
        is_led_strip = fy in (11, 12, 13)
        for x in range(W):
            fx = x % 32
            bay_idx = x // 32
            # Iconic vertical polished stainless-steel tubular fins every bay
            is_fin = fx in (0, 1, 2)
            var = (_hash(bay_idx, floor_idx, 19) - 0.5) * 16.0
            if is_fin:
                pa[x, y] = (224, 230, 238)
                pr[x, y] = 46
                pe[x, y] = (14, 18, 24)
            elif is_led_strip:
                # Subtle brushed silver daytime, shimmering white-gold LED sparkle strip at night!
                pa[x, y] = (198, 208, 218)
                pr[x, y] = 68
                spark = _hash(bay_idx, floor_idx, 77)
                if spark > 0.35:
                    pe[x, y] = (255, 240, 205)
                else:
                    pe[x, y] = (150, 185, 235)
            elif is_spandrel:
                pa[x, y] = (152, 170, 188)
                pr[x, y] = 88
                pe[x, y] = (24, 30, 42)
            else:
                # Cool silver-sky-blue reflective desert glazing
                r = int(max(62, min(210, 112 + var)))
                g = int(max(92, min(230, 152 + var)))
                b = int(max(122, min(248, 188 + var)))
                pa[x, y] = (r, g, b)
                pr[x, y] = 28
                # Luxury hotel / residence interior window glow at night
                lit = _hash(bay_idx, floor_idx, 103)
                if lit > 0.42:
                    warmth = 0.65 + 0.35 * _hash(bay_idx, floor_idx, 151)
                    pe[x, y] = (int(255 * warmth), int(222 * warmth), int(162 * warmth))
                else:
                    pe[x, y] = (28, 42, 66)

    alb.save(TEX_DIR / "burj_facade_albedo.png")
    rgh.save(TEX_DIR / "burj_facade_roughness.png")
    emi.save(TEX_DIR / "burj_facade_emissive.png")

    # 2. Recessed Mechanical Floor Louvre Bands (dark metallic horizontal ventilation fins)
    mech = Image.new("RGB", (W, W), (68, 80, 94))
    dm = ImageDraw.Draw(mech)
    for y in range(0, W, 12):
        dm.rectangle([0, y, W, y + 4], fill=(116, 128, 142))
        dm.rectangle([0, y + 5, W, y + 9], fill=(38, 46, 56))
    for x in range(0, W, 32):
        dm.line([(x, 0), (x, W)], fill=(182, 192, 202), width=3)
    mech.save(TEX_DIR / "burj_mechanical_albedo.png")

    # 3. Brushed Aerospace Stainless-Steel Spire Cladding
    sp = Image.new("RGB", (W, W), (218, 224, 232))
    ds = ImageDraw.Draw(sp)
    for y in range(0, W, 64):
        ds.line([(0, y), (W, y)], fill=(158, 166, 178), width=3)
    for x in range(0, W, 32):
        ds.line([(x, 0), (x, W)], fill=(238, 242, 248), width=2)
    sp.save(TEX_DIR / "burj_spire_albedo.png")

    # 4. Warm Arabian Limestone & Glass Podium Plaza
    pod = Image.new("RGB", (W, W), (214, 202, 180))
    dp = ImageDraw.Draw(pod)
    for y in range(0, W, 32):
        dp.line([(0, y), (W, y)], fill=(186, 174, 152), width=2)
    for x in range(0, W, 64):
        dp.line([(x, 0), (x, W)], fill=(194, 182, 160), width=2)
    pod.save(TEX_DIR / "burj_podium_albedo.png")

    return TEX_DIR


if __name__ == "__main__":
    print("Generated Burj Khalifa textures in", generate_burj_textures())
