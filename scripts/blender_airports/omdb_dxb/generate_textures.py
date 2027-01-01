"""Generate crisp 512x512 procedural PBR textures for Dubai International Airport (OMDB / DXB).

Run standalone with Python + Pillow (or imported by materials.py) before building the Blender scene.
"""

import math
from pathlib import Path
from PIL import Image, ImageDraw

TEX_DIR = Path(__file__).resolve().parent / "textures"
TEX_DIR.mkdir(parents=True, exist_ok=True)


def _hash(x, y, seed=17):
    n = (x * 374761393 + y * 668265263 + seed * 1442695041) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFFFFFF) / 4294967296.0


def generate_all_textures():
    W = 512

    # 1. Aerospace Titanium-Silver Double-Curvature Standing-Seam Roof (Concourse A & B)
    alb = Image.new("RGB", (W, W))
    rgh = Image.new("L", (W, W))
    pa, pr = alb.load(), rgh.load()
    for y in range(W):
        # Transverse panel seam every 64 px
        y_seam = (y % 64) in (0, 1)
        band = y // 64
        for x in range(W):
            # Standing metal rib every 16 px
            xm = x % 16
            rib_hi = xm in (1, 2)
            rib_sh = xm == 0
            panel_id = x // 16
            var = (_hash(panel_id, band, 11) - 0.5) * 14.0
            micro = (_hash(x // 2, y // 2, 23) - 0.5) * 5.0
            base = 206.0 + var + micro
            if rib_hi:
                base += 18.0
            elif rib_sh:
                base -= 34.0
            if y_seam:
                base -= 26.0
            r = int(max(60, min(248, base * 0.99)))
            g = int(max(60, min(248, base * 1.00)))
            b = int(max(64, min(252, base * 1.03)))
            pa[x, y] = (r, g, b)
            rv = 78 + int((_hash(panel_id, band, 41) - 0.5) * 26)
            if rib_sh or y_seam:
                rv = min(230, rv + 55)
            pr[x, y] = max(45, min(220, rv))
    alb.save(TEX_DIR / "dxb_silver_roof_albedo.png")
    rgh.save(TEX_DIR / "dxb_silver_roof_roughness.png")

    # 2. Skylight Clerestory Diagrid Glass (cool reflective sky-blue daytime + warm golden atrium night glow)
    sk_a = Image.new("RGB", (W, W), (96, 152, 192))
    sk_e = Image.new("RGB", (W, W), (225, 185, 118))
    da, de = ImageDraw.Draw(sk_a), ImageDraw.Draw(sk_e)
    step = 64
    for i in range(-W, W * 2, step):
        da.line([(i, 0), (i + W, W)], fill=(215, 224, 232), width=4)
        da.line([(i, W), (i + W, 0)], fill=(215, 224, 232), width=4)
        de.line([(i, 0), (i + W, W)], fill=(18, 16, 14), width=5)
        de.line([(i, W), (i + W, 0)], fill=(18, 16, 14), width=5)
    for y in range(0, W, 32):
        da.line([(0, y), (W, y)], fill=(195, 206, 218), width=3)
        de.line([(0, y), (W, y)], fill=(22, 20, 18), width=3)
    sk_a.save(TEX_DIR / "dxb_skylight_albedo.png")
    sk_e.save(TEX_DIR / "dxb_skylight_emissive.png")

    # 3. Dubai Terminal Curtain Wall Glass (sapphire-silver reflective glazing + aluminum solar louvres + night interior glow)
    cw_a = Image.new("RGB", (W, W))
    cw_r = Image.new("L", (W, W))
    cw_e = Image.new("RGB", (W, W))
    pca, pcr, pce = cw_a.load(), cw_r.load(), cw_e.load()
    for y in range(W):
        # 4 concourse floor bands across V=0..1
        yf = (y % 128) / 128.0
        is_spandrel = yf < 0.14 or yf > 0.94
        is_louvre = (y % 32) in (0, 1)
        floor_idx = y // 128
        for x in range(W):
            col_idx = x // 32
            is_mullion = (x % 32) in (0, 1, 2)
            # Subtle sky reflection gradient & interior warmth
            v_grad = 1.0 - (y / W) * 0.25
            pane_var = (_hash(col_idx, floor_idx, 71) - 0.5) * 18.0
            if is_mullion:
                pca[x, y] = (196, 204, 212)
                pcr[x, y] = 95
                pce[x, y] = (10, 12, 16)
            elif is_spandrel:
                pca[x, y] = (54, 72, 92)
                pcr[x, y] = 115
                pce[x, y] = (18, 22, 28)
            elif is_louvre:
                pca[x, y] = (170, 182, 194)
                pcr[x, y] = 105
                pce[x, y] = (28, 26, 22)
            else:
                r = int(max(36, min(195, (72 + pane_var) * v_grad)))
                g = int(max(78, min(225, (134 + pane_var) * v_grad)))
                b = int(max(122, min(248, (186 + pane_var) * v_grad)))
                pca[x, y] = (r, g, b)
                pcr[x, y] = 32
                # Bright warm-gold lounge glow on departure/lounge levels (activated strongly at dusk/night in Three.js!)
                lit = 0.55 + 0.45 * _hash(col_idx, floor_idx, 97)
                if floor_idx in (1, 2):
                    lit = min(1.0, lit * 1.18)
                pce[x, y] = (int(255 * lit), int(214 * lit), int(146 * lit))
    cw_a.save(TEX_DIR / "dxb_curtain_albedo.png")
    cw_r.save(TEX_DIR / "dxb_curtain_roughness.png")
    cw_e.save(TEX_DIR / "dxb_curtain_emissive.png")

    # 4. Elevated Forecourt Viaduct Asphalt Roadway
    rd = Image.new("RGB", (W, W), (62, 65, 70))
    dr = ImageDraw.Draw(rd)
    pr_px = rd.load()
    for y in range(W):
        for x in range(W):
            n = int((_hash(x // 2, y // 2, 131) - 0.5) * 16)
            pr_px[x, y] = (64 + n, 66 + n, 70 + n)
    # Yellow desert-highway outer shoulder lines
    dr.rectangle([18, 0, 26, W], fill=(235, 185, 58))
    dr.rectangle([W - 26, 0, W - 18, W], fill=(235, 185, 58))
    # Dashed white multi-lane dividers
    for lx in (136, 256, 376):
        for y in range(16, W, 64):
            dr.rectangle([lx - 3, y, lx + 3, y + 32], fill=(232, 236, 240))
    rd.save(TEX_DIR / "dxb_viaduct_road.png")

    # 5. Terminal 3 Shaded Rooftop Parking Deck (Dubai solar canopies over bays)
    pk = Image.new("RGB", (W, W), (162, 156, 146))
    dp = ImageDraw.Draw(pk)
    for row_y in range(28, W, 96):
        # Light sand-white fabric/steel solar shade sails over parking rows
        dp.rectangle([14, row_y, W - 14, row_y + 44], fill=(224, 219, 208), outline=(145, 140, 132), width=2)
        for sx in range(30, W - 20, 48):
            dp.line([(sx, row_y), (sx, row_y + 44)], fill=(182, 178, 170), width=2)
        # Driving aisle arrows/markings
        dp.line([(20, row_y + 70), (W - 20, row_y + 70)], fill=(215, 212, 202), width=2)
    pk.save(TEX_DIR / "dxb_parking_deck.png")

    # 6. Emirates Engineering Aerospace Hangar Corrugated Cladding with Red/Gold Accent
    hg = Image.new("RGB", (W, W), (228, 226, 220))
    dh = ImageDraw.Draw(hg)
    for x in range(0, W, 8):
        dh.line([(x, 0), (x, W)], fill=(208, 206, 200), width=2)
    # Upper Emirates crimson-red & gold architectural fascia band
    dh.rectangle([0, 38, W, 66], fill=(198, 26, 36))
    dh.rectangle([0, 66, W, 76], fill=(212, 172, 92))
    # Lower hangar sliding door bays
    dh.rectangle([0, 260, W, W], fill=(188, 192, 198))
    for x in range(0, W, 64):
        dh.line([(x, 260), (x, W)], fill=(118, 124, 134), width=3)
    hg.save(TEX_DIR / "dxb_hangar_wall.png")

    return TEX_DIR


if __name__ == "__main__":
    print("Generated DXB textures in", generate_all_textures())
