"""Generate high-craft procedural PBR textures for Beijing Daxing International Airport
Terminal ('Golden Phoenix' / Zaha Hadid Starfish) using PIL + NumPy.

Outputs saved to scripts/blender_airports/zbad_phoenix/textures/:
  - zbad_roof_albedo.png        (1024x1024) Warm burnished champagne-bronze / rose-gold standing-seam roof cladding
  - zbad_roof_roughness.png     (1024x1024) Anisotropic brushed metallic aluminum panel roughness
  - zbad_soffit_albedo.png      (1024x1024) Warm ivory-champagne ribbed acoustic ceiling soffit
  - zbad_curtain_albedo.png     (1024x1024) Multi-level architectural glass curtain wall with white/silver mullions
  - zbad_curtain_emissive.png   (1024x1024) Warm amber interior departure hall & concourse glow
  - zbad_curtain_roughness.png  (1024x1024) Glossy glass vs matte aluminum spandrels
  - zbad_skylight_albedo.png    (1024x1024) Diagrid triangular space-frame glass skylight ribbon
  - zbad_skylight_emissive.png  (1024x1024) Warm interior zenith glow through diagrid glass
  - zbad_viaduct_road.png       (512x512)   Multi-lane departure viaduct asphalt with lane markings
  - zbad_parking_deck.png       (512x512)   Curved parking garage roof deck with parking bays & solar strips
"""

from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent / "textures"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def _save(arr, name):
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    Image.fromarray(arr).save(OUT_DIR / name)
    print(f"Wrote {OUT_DIR / name} ({arr.shape[1]}x{arr.shape[0]})")


def gen_phoenix_roof_maps():
    """Burnished champagne-bronze / warm golden-copper standing-seam metallic roof cladding.
    Matches the unmistakable sunlit warm copper-champagne tone visible in real ZBAD aerial photos.
    """
    H, W = 512, 512
    rng = np.random.default_rng(20190925)  # Daxing opening date!

    yy, xx = np.mgrid[0:H, 0:W]
    u = xx / W
    v = yy / H

    # Subtle flowing metallic tonal gradient (rich warm bronze-gold to sunlit champagne-copper)
    wave1 = np.sin(u * 2.0 * np.pi) * 0.5 + 0.5
    wave2 = np.cos((u * 2.0 + v * 1.0) * 2.0 * np.pi) * 0.5 + 0.5

    # Base RGB tuned for AgX & Three.js WebGPU ACES/sRGB (burnished champagne-copper-gold, NOT muddy brown!)
    r = 202.0 + 20.0 * wave1 + 10.0 * wave2
    g = 152.0 + 18.0 * wave1 + 8.0 * wave2
    b = 102.0 + 14.0 * wave1 + 6.0 * wave2

    # Fine standing-seam ribs along V (radial/longitudinal along each wing) every 8 px
    rib_pos = xx % 8
    rib_shadow = np.where(rib_pos == 0, -26.0, np.where(rib_pos == 1, 10.0, 0.0))

    # Transverse architectural expansion panel joints every 32 px
    joint_pos = yy % 32
    joint_shadow = np.where(joint_pos == 0, -18.0, np.where(joint_pos == 1, 6.0, 0.0))

    # Subtle per-panel anodized metallic shimmer variation
    panel_x = xx // 8
    panel_y = yy // 32
    p_var = rng.uniform(-6.0, 6.0, size=(H // 32 + 1, W // 8 + 1))
    pv = p_var[panel_y, panel_x]

    albedo = np.stack([
        r + rib_shadow + joint_shadow + pv,
        g + rib_shadow * 0.85 + joint_shadow * 0.85 + pv * 0.85,
        b + rib_shadow * 0.72 + joint_shadow * 0.72 + pv * 0.70,
    ], axis=-1)
    _save(albedo, "zbad_roof_albedo.png")

    # Roughness: brushed champagne aluminum (~0.30..0.44), slightly rougher inside standing seams
    rough = 86.0 + pv * 1.4 + np.where(rib_pos == 0, 36.0, 0.0) + np.where(joint_pos == 0, 26.0, 0.0)
    _save(rough, "zbad_roof_roughness.png")


def gen_soffit_map():
    """Warm champagne-ivory & golden architectural acoustic ceiling soffit under overhanging eaves."""
    H, W = 512, 512
    yy, xx = np.mgrid[0:H, 0:W]
    # Smooth gradient from bright ivory-white near outer fascia to warm golden-champagne inward
    t = np.clip(xx / (W - 1), 0.0, 1.0)
    r = 232.0 - 18.0 * t
    g = 216.0 - 36.0 * t
    b = 192.0 - 54.0 * t

    # Fine linear acoustic slat ribs
    slat = np.where((yy % 8) == 0, -18.0, np.where((yy % 8) == 1, 6.0, 0.0))
    # Subtle warm recessed linear light strips
    strip = np.where(((xx % 64) >= 30) & ((xx % 64) <= 33), 24.0, 0.0)

    albedo = np.stack([r + slat + strip, g + slat * 0.9 + strip * 0.85, b + slat * 0.8 + strip * 0.65], axis=-1)
    _save(albedo, "zbad_soffit_albedo.png")


def gen_curtain_wall_maps():
    """Multi-story curved glass curtain wall with crisp white/champagne structural mullions
    and warm golden interior departure hall glow (day subtle, night iconic!).
    """
    H, W = 512, 512
    rng = np.random.default_rng(8801)
    yy, xx = np.mgrid[0:H, 0:W]
    v = yy / H

    albedo = np.zeros((H, W, 3), dtype=np.float32)
    albedo[..., 0] = 56.0 + 24.0 * (1.0 - v)
    albedo[..., 1] = 88.0 + 30.0 * (1.0 - v)
    albedo[..., 2] = 118.0 + 34.0 * (1.0 - v)

    emissive = np.zeros((H, W, 3), dtype=np.float32)
    rough = np.full((H, W), 34.0, dtype=np.float32)

    floor_bands = [
        (0.06, 0.34, 1.00),
        (0.39, 0.60, 0.85),
        (0.65, 0.82, 0.65),
        (0.87, 0.97, 0.35),
    ]
    for y0f, y1f, glow in floor_bands:
        y0, y1 = int(y0f * H), int(y1f * H)
        band_v = np.linspace(0.0, 1.0, y1 - y0)[:, None]
        warmth = glow * (0.45 + 0.55 * np.sin(band_v * np.pi))
        bay_id = xx[y0:y1] // 32
        bay_mod = rng.uniform(0.68, 1.15, size=(W // 32 + 1))[bay_id]
        w_tot = warmth * bay_mod

        albedo[y0:y1, :, 0] += 58.0 * w_tot
        albedo[y0:y1, :, 1] += 44.0 * w_tot
        albedo[y0:y1, :, 2] += 18.0 * w_tot

        emissive[y0:y1, :, 0] = 255.0 * w_tot
        emissive[y0:y1, :, 1] = 198.0 * w_tot
        emissive[y0:y1, :, 2] = 122.0 * w_tot

    spandrels = [(0.0, 0.06), (0.34, 0.39), (0.60, 0.65), (0.82, 0.87), (0.97, 1.0)]
    for y0f, y1f in spandrels:
        y0, y1 = int(y0f * H), int(y1f * H)
        albedo[y0:y1] = [196.0, 194.0, 188.0]
        emissive[y0:y1] = 0.0
        rough[y0:y1] = 112.0

    mull = (xx % 16) < 2
    fin = (xx % 64) < 4
    albedo[mull] = [165.0, 168.0, 172.0]
    emissive[mull] = 0.0
    rough[mull] = 105.0
    albedo[fin] = [218.0, 215.0, 208.0]
    emissive[fin] = 0.0
    rough[fin] = 95.0

    trans = (yy % 32) < 1
    albedo[trans] = [110.0, 118.0, 126.0]
    emissive[trans] = 0.0
    rough[trans] = 90.0

    _save(albedo, "zbad_curtain_albedo.png")
    _save(emissive, "zbad_curtain_emissive.png")
    _save(rough, "zbad_curtain_roughness.png")


def gen_skylight_diagrid_maps():
    """ZBAD iconic white-ribbed triangular diagrid skylight glass ribbons & central flower oculus."""
    H, W = 512, 512
    img = Image.new("RGB", (W, H), (44, 78, 112))
    emi = Image.new("RGB", (W, H), (210, 162, 96))
    draw = ImageDraw.Draw(img)
    edraw = ImageDraw.Draw(emi)

    step = 32
    for offset in range(-H, W + H, step):
        draw.line([(offset, 0), (offset + H, H)], fill=(230, 226, 218), width=3)
        draw.line([(offset, H), (offset + H, 0)], fill=(230, 226, 218), width=3)
        edraw.line([(offset, 0), (offset + H, H)], fill=(0, 0, 0), width=4)
        edraw.line([(offset, H), (offset + H, 0)], fill=(0, 0, 0), width=4)

    for y in range(0, H, step):
        draw.line([(0, y), (W, y)], fill=(215, 212, 205), width=2)
        edraw.line([(0, y), (W, y)], fill=(0, 0, 0), width=3)

    img.save(OUT_DIR / "zbad_skylight_albedo.png")
    emi.save(OUT_DIR / "zbad_skylight_emissive.png")
    print(f"Wrote {OUT_DIR / 'zbad_skylight_albedo.png'} & emissive")


def gen_viaduct_and_parking_maps():
    """Departure viaduct asphalt roadway + curved multi-level parking roof deck."""
    # 1. Multi-lane viaduct asphalt
    H, W = 512, 512
    rng = np.random.default_rng(7741)
    base = np.full((H, W, 3), [74.0, 76.0, 80.0], dtype=np.float32)
    noise = rng.normal(0.0, 4.5, size=(H, W, 1))
    arr = base + noise
    img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(img)
    # Outer white edge lines
    draw.rectangle([18, 0, 26, H], fill=(228, 228, 222))
    draw.rectangle([W - 26, 0, W - 18, H], fill=(228, 228, 222))
    # Dashed white lane dividers (4 lanes across U)
    for lx in (W // 4, W // 2, 3 * W // 4):
        for y in range(0, H, 64):
            draw.rectangle([lx - 3, y + 8, lx + 3, y + 40], fill=(220, 220, 215))
    img.save(OUT_DIR / "zbad_viaduct_road.png")
    print(f"Wrote {OUT_DIR / 'zbad_viaduct_road.png'}")

    # 2. Parking garage roof deck (light architectural concrete with orderly parking bay stripes & solar strips)
    p_base = np.full((H, W, 3), [168.0, 166.0, 160.0], dtype=np.float32) + rng.normal(0.0, 3.5, size=(H, W, 1))
    pimg = Image.fromarray(np.clip(p_base, 0, 255).astype(np.uint8))
    pdraw = ImageDraw.Draw(pimg)
    # Driving aisles + white parking bay ticks
    for x in range(0, W, 128):
        pdraw.rectangle([x + 36, 0, x + 92, H], fill=(138, 138, 136))
        for y in range(0, H, 24):
            pdraw.line([(x + 4, y), (x + 34, y)], fill=(225, 225, 220), width=2)
            pdraw.line([(x + 94, y), (x + 124, y)], fill=(225, 225, 220), width=2)
    pimg.save(OUT_DIR / "zbad_parking_deck.png")
    print(f"Wrote {OUT_DIR / 'zbad_parking_deck.png'}")


if __name__ == "__main__":
    gen_phoenix_roof_maps()
    gen_soffit_map()
    gen_curtain_wall_maps()
    gen_skylight_diagrid_maps()
    gen_viaduct_and_parking_maps()
