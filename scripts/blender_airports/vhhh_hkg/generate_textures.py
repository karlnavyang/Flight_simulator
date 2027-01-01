"""Generate procedural PBR textures (512x512 PNG) for Hong Kong International Airport (VHHH / HKG)."""

import math
from pathlib import Path
from PIL import Image, ImageDraw

TEX_DIR = Path(__file__).resolve().parent / "textures"
TEX_DIR.mkdir(parents=True, exist_ok=True)


def _clamp(v):
    return max(0, min(255, int(v)))


def make_t1_vault_roof():
    """Norman Foster T1 bright aerospace silver-grey standing-seam corrugated vault roof."""
    w, h = 512, 512
    alb = Image.new("RGB", (w, h))
    rgh = Image.new("L", (w, h))
    pa, pr = alb.load(), rgh.load()

    for y in range(h):
        for x in range(w):
            # Fine corrugated ribs along X, wider structural vault panels along Y
            rib = math.sin(x * 2.0 * math.pi / 16.0)
            panel_seam_x = (x % 64) < 2
            panel_seam_y = (y % 128) < 3
            base = 206 + rib * 8.0 + math.sin(y * 2.0 * math.pi / 128.0) * 5.0
            if panel_seam_x:
                base -= 24
            if panel_seam_y:
                base -= 34
            # Slight cool aerospace silver tint
            r = _clamp(base - 3)
            g = _clamp(base)
            b = _clamp(base + 5)
            pa[x, y] = (r, g, b)
            rv = 92 + int(abs(rib) * 18) + (55 if (panel_seam_x or panel_seam_y) else 0)
            pr[x, y] = _clamp(rv)

    alb.save(TEX_DIR / "hkg_t1_vault_roof_albedo.png")
    rgh.save(TEX_DIR / "hkg_t1_vault_roof_rough.png")


def make_wave_roof():
    """Brushed titanium-silver blue architectural metallic roof for T2, Midfield & 3RS T2 Concourse."""
    w, h = 512, 512
    alb = Image.new("RGB", (w, h))
    pa = alb.load()
    for y in range(h):
        for x in range(w):
            seam_x = (x % 32) < 2
            seam_y = (y % 64) < 2
            wave = math.sin(x * 2.0 * math.pi / 32.0) * 6.0
            base = 172 + wave
            if seam_x:
                base -= 22
            if seam_y:
                base -= 26
            pa[x, y] = (_clamp(base - 12), _clamp(base - 2), _clamp(base + 14))
    alb.save(TEX_DIR / "hkg_wave_roof_albedo.png")


def make_curtain_glass():
    """Cool coastal teal-blue structural curtain wall glass with mullions & warm interior departure hall glow."""
    w, h = 512, 512
    alb = Image.new("RGB", (w, h))
    rgh = Image.new("L", (w, h))
    emi = Image.new("RGB", (w, h))
    pa, pr, pe = alb.load(), rgh.load(), emi.load()

    for y in range(h):
        for x in range(w):
            mx = (x % 32) < 3
            my = (y % 64) < 3
            floor_band = (y % 128) < 12
            if mx or my or floor_band:
                pa[x, y] = (145, 158, 168) if floor_band else (88, 104, 118)
                pr[x, y] = 165
                pe[x, y] = (8, 10, 14)
            else:
                # Subtle reflection gradient per glass pane
                gx = (x % 32) / 32.0
                gy = (y % 64) / 64.0
                grad = math.sin(gy * math.pi) * 14.0 + gx * 8.0
                pa[x, y] = (_clamp(58 + grad * 0.6), _clamp(108 + grad), _clamp(142 + grad * 1.15))
                pr[x, y] = _clamp(28 + int(gy * 14))
                # Warm architectural interior glow for night/dusk
                cell_seed = ((x // 32) * 37 + (y // 64) * 91) % 17
                lit = 0.72 + (cell_seed / 17.0) * 0.28
                # Upper departures level glows slightly warmer than lower apron level
                band_boost = 1.0 if (y % 256) < 160 else 0.72
                k = lit * band_boost
                pe[x, y] = (_clamp(255 * k), _clamp(218 * k), _clamp(158 * k))

    alb.save(TEX_DIR / "hkg_curtain_albedo.png")
    rgh.save(TEX_DIR / "hkg_curtain_rough.png")
    emi.save(TEX_DIR / "hkg_curtain_emissive.png")


def make_skybridge_glass():
    """Diagrid steel-truss glazed facade for HKIA's iconic 200m Sky Bridge."""
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (78, 128, 162))
    draw = ImageDraw.Draw(img)
    # Draw crisp white/silver architectural X-bracing steel truss over panoramic glass
    step = 64
    for x0 in range(-h, w + h, step):
        draw.line([(x0, 0), (x0 + h, h)], fill=(228, 234, 240), width=5)
        draw.line([(x0, h), (x0 + h, 0)], fill=(228, 234, 240), width=5)
    for y in range(0, h, 128):
        draw.line([(0, y), (w, y)], fill=(235, 240, 245), width=7)
    for x in range(0, w, 64):
        draw.line([(x, 0), (x, h)], fill=(195, 206, 216), width=3)
    img.save(TEX_DIR / "hkg_skybridge_glass.png")


def make_concrete_and_road():
    """Architectural precast coastal concrete & multi-lane Airport Express / departure viaduct asphalt."""
    w, h = 512, 512
    con = Image.new("RGB", (w, h))
    pc = con.load()
    for y in range(h):
        for x in range(w):
            seam = (x % 128) < 2 or (y % 128) < 2
            n = ((x * 17 ^ y * 31) & 15) - 7
            b = (164 if seam else 186) + n * 0.6
            pc[x, y] = (_clamp(b), _clamp(b - 1), _clamp(b - 4))
    con.save(TEX_DIR / "hkg_concrete_plinth.png")

    road = Image.new("RGB", (w, h), (62, 66, 72))
    draw = ImageDraw.Draw(road)
    # Road shoulder curbs
    draw.rectangle([(0, 0), (18, h)], fill=(168, 170, 172))
    draw.rectangle([(w - 18, 0), (w, h)], fill=(168, 170, 172))
    # Yellow edge lines (Hong Kong road standard!)
    draw.rectangle([(24, 0), (30, h)], fill=(228, 188, 48))
    draw.rectangle([(w - 30, 0), (w - 24, h)], fill=(228, 188, 48))
    # White dashed lane dividers
    for lx in (140, 256, 372):
        for y0 in range(0, h, 64):
            draw.rectangle([(lx - 3, y0), (lx + 3, y0 + 34)], fill=(232, 236, 240))
    road.save(TEX_DIR / "hkg_viaduct_asphalt.png")


def generate_all_textures():
    make_t1_vault_roof()
    make_wave_roof()
    make_curtain_glass()
    make_skybridge_glass()
    make_concrete_and_road()
    print(f"[HKG] Generated PBR textures in {TEX_DIR}")


if __name__ == "__main__":
    generate_all_textures()
