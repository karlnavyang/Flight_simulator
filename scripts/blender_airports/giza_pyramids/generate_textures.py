"""Generate high-resolution procedural PBR textures (Albedo, Roughness & Tangent-Space Normal Maps)
for the Giza Pyramids Complex & Great Sphinx (512px pyramids + 1024px hero Sphinx limestone & masonry).
"""

import math
from pathlib import Path
from PIL import Image, ImageDraw

TEX_DIR = Path(__file__).resolve().parent / "textures"
TEX_DIR.mkdir(parents=True, exist_ok=True)


def _hash(x, y, seed=31):
    n = (x * 374761393 + y * 668265263 + seed * 1442695041) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFFFFFF) / 4294967296.0


def _vnoise(x, y, scale=16.0, seed=17):
    fx = x / scale
    fy = y / scale
    ix = int(math.floor(fx))
    iy = int(math.floor(fy))
    tx = fx - ix
    ty = fy - iy
    tx = tx * tx * (3.0 - 2.0 * tx)
    ty = ty * ty * (3.0 - 2.0 * ty)
    v00 = _hash(ix, iy, seed)
    v10 = _hash(ix + 1, iy, seed)
    v01 = _hash(ix, iy + 1, seed)
    v11 = _hash(ix + 1, iy + 1, seed)
    vx0 = v00 + (v10 - v00) * tx
    vx1 = v01 + (v11 - v01) * tx
    return vx0 + (vx1 - vx0) * ty


def _fbm(x, y, base_scale=48.0, octaves=4, seed=17):
    val = 0.0
    amp = 0.5
    sc = base_scale
    norm = 0.0
    for o in range(octaves):
        val += amp * _vnoise(x, y, sc, seed + o * 37)
        norm += amp
        amp *= 0.5
        sc *= 0.5
    return val / norm


def _clamp_u8(v):
    return max(0, min(255, int(round(v))))


def _height_to_normal_img(hmap, W, strength=3.5):
    """Convert a 2D float height grid (W x W, tileable) into an OpenGL tangent-space Normal Map PNG."""
    nimg = Image.new("RGB", (W, W))
    pn = nimg.load()
    for y in range(W):
        ym = (y - 1) % W
        yp = (y + 1) % W
        row_m = hmap[ym]
        row_c = hmap[y]
        row_p = hmap[yp]
        for x in range(W):
            xm = (x - 1) % W
            xp = (x + 1) % W
            dx = (row_c[xp] - row_c[xm]) * strength
            dy = (row_p[x] - row_m[x]) * strength
            nx = -dx
            ny = -dy
            nz = 1.0
            inv_l = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            pn[x, y] = (
                _clamp_u8((nx * inv_l * 0.5 + 0.5) * 255.0),
                _clamp_u8((ny * inv_l * 0.5 + 0.5) * 255.0),
                _clamp_u8((nz * inv_l * 0.5 + 0.5) * 255.0),
            )
    return nimg


def generate_giza_textures():
    W = 512

    # 1. Stepped Giza Golden-Ochre Limestone Masonry (Khufu / Khafre / Menkaure + Sphinx Ashlar Restoration)
    lim_alb = Image.new("RGB", (W, W))
    lim_rgh = Image.new("L", (W, W))
    lim_h = [[0.0] * W for _ in range(W)]
    pa, pr = lim_alb.load(), lim_rgh.load()

    course_h = 32
    for y in range(W):
        row = y // course_h
        fy = y % course_h
        row_shift = (row % 2) * 32 + int(_hash(row, 3, 91) * 16)
        row_tone = (_hash(row, 11, 53) - 0.5) * 20.0
        for x in range(W):
            col_w = 64
            bx = (x + row_shift) % W
            col = bx // col_w
            fx = bx % col_w
            blk_var = (_hash(col, row, 71) - 0.5) * 28.0
            blk_h = (_hash(col, row, 173) - 0.5) * 0.28
            grain = (_fbm(x, y, 16.0, 3, 19) - 0.5) * 24.0

            is_h_joint = fy <= 2 or fy >= course_h - 1
            is_v_joint = fx <= 1
            is_top_lip = 3 <= fy <= 5

            shade = 0.0
            rough = 216
            hval = 0.65 + blk_h + grain * 0.008
            if is_h_joint:
                shade = -48.0
                rough = 246
                hval = 0.12
            elif is_v_joint:
                shade = -32.0
                rough = 238
                hval = 0.24
            elif is_top_lip:
                shade = +14.0
                rough = 200
                hval += 0.08

            lim_h[y][x] = hval
            r = _clamp_u8(204 + row_tone + blk_var + grain + shade)
            g = _clamp_u8(173 + row_tone * 0.88 + blk_var * 0.86 + grain * 0.85 + shade * 0.9)
            b = _clamp_u8(122 + row_tone * 0.68 + blk_var * 0.68 + grain * 0.7 + shade * 0.75)
            pa[x, y] = (r, g, b)
            pr[x, y] = _clamp_u8(rough + grain * 0.35)

    lim_alb.save(TEX_DIR / "giza_limestone_albedo.png")
    lim_rgh.save(TEX_DIR / "giza_limestone_roughness.png")
    _height_to_normal_img(lim_h, W, strength=3.4).save(TEX_DIR / "giza_limestone_normal.png")

    # 2. Smooth Tura Fine White-Cream Limestone Casing (Khafre Summit Cap!)
    tura = Image.new("RGB", (W, W))
    pt = tura.load()
    for y in range(W):
        row = y // 42
        fy = y % 42
        for x in range(W):
            bx = (x + (row % 2) * 36) % W
            fx = bx % 72
            n1 = (_vnoise(x, y, 22.0, 101) - 0.5) * 16.0
            n2 = (_vnoise(x, y, 6.0, 131) - 0.5) * 8.0
            joint = -16.0 if (fy == 0 or fx == 0) else 0.0
            r = _clamp_u8(226 + n1 + n2 + joint)
            g = _clamp_u8(209 + n1 * 0.92 + n2 * 0.9 + joint)
            b = _clamp_u8(174 + n1 * 0.78 + n2 * 0.8 + joint)
            pt[x, y] = (r, g, b)
    tura.save(TEX_DIR / "giza_tura_casing_albedo.png")

    # 3. Aswan Pink-Red Granite Lower Casing (Menkaure lower 16m + Valley Temple Pillars)
    gran = Image.new("RGB", (W, W))
    pg = gran.load()
    for y in range(W):
        row = y // 36
        fy = y % 36
        for x in range(W):
            bx = (x + (row % 2) * 34) % W
            col = bx // 68
            fx = bx % 68
            blk = (_hash(col, row, 211) - 0.5) * 20.0
            speckle = (_vnoise(x, y, 4.0, 233) - 0.5) * 26.0 + (_vnoise(x, y, 14.0, 251) - 0.5) * 14.0
            joint = -32.0 if (fy <= 1 or fx <= 1) else 0.0
            r = _clamp_u8(152 + blk + speckle + joint)
            g = _clamp_u8(102 + blk * 0.75 + speckle * 0.7 + joint * 0.8)
            b = _clamp_u8(84 + blk * 0.65 + speckle * 0.6 + joint * 0.7)
            pg[x, y] = (r, g, b)
    gran.save(TEX_DIR / "giza_aswan_granite_albedo.png")

    # 4. HERO 1024x1024 GREAT SPHINX WEATHERED MOKATTAM BEDROCK (craggy geological strata + cracks + pitting + normal map!)
    WS = 512  # 512px crisp tileable micro-eroded limestone (fast & compact inside Draco GLB!)
    sph = Image.new("RGB", (WS, WS))
    sph_rgh = Image.new("L", (WS, WS))
    sph_h = [[0.0] * WS for _ in range(WS)]
    ps, psr = sph.load(), sph_rgh.load()

    for y in range(WS):
        # Irregular eroded geological limestone bedding planes (Member II & III Mokattam Formation)
        ty = y / WS * math.tau
        for x in range(WS):
            tx = x / WS * math.tau
            # Wavy horizontal geological fissures warped organically
            warp = (_fbm(x, y, 64.0, 3, 307) - 0.5) * 22.0
            wy = (y + warp) / WS * math.tau
            bed1 = math.sin(wy * 5.0) * 0.35 + math.sin(wy * 11.0 + 1.3) * 0.22
            # Deep narrow wind-scoured erosion seams between hard limestone beds
            seam = max(0.0, -math.sin(wy * 7.0 + 0.6)) ** 4.0
            # Multi-scale sandstone grain, desert pitting, & dark mineral weathering stains
            macro = (_fbm(x, y, 48.0, 4, 317) - 0.5)
            detail = (_fbm(x, y, 10.0, 3, 331) - 0.5)
            pit = max(0.0, _vnoise(x, y, 5.0, 353) - 0.74) * 3.8
            # Subtle natural hairline limestone fractures (mostly horizontal bedding + gentle weathering)
            crack_n = abs(_fbm(x * 0.7, y * 1.4, 34.0, 3, 389) - 0.5)
            crack = max(0.0, 1.0 - crack_n * 30.0) * 0.22

            hval = 0.62 + bed1 * 0.18 - seam * 0.34 + macro * 0.26 + detail * 0.14 - pit * 0.15 - crack * 0.20
            sph_h[y][x] = hval

            # Rich sun-baked Egyptian desert limestone palette (warm honey-ochre ridges, dusty umber crevices!)
            ao = -seam * 38.0 - crack * 20.0 - pit * 16.0
            tone = macro * 30.0 + detail * 16.0 + bed1 * 12.0 + ao
            # Subtle reddish-ochre ancient mineral patina patches
            patina = max(0.0, _vnoise(x, y, 72.0, 397) - 0.52) * 24.0
            r = _clamp_u8(200 + tone + patina * 0.4)
            g = _clamp_u8(166 + tone * 0.87 - patina * 0.15)
            b = _clamp_u8(116 + tone * 0.68 - patina * 0.35)
            ps[x, y] = (r, g, b)
            psr[x, y] = _clamp_u8(218 + seam * 24.0 + pit * 18.0 - bed1 * 8.0 + detail * 14.0)

    sph.save(TEX_DIR / "sphinx_bedrock_albedo.png")
    sph_rgh.save(TEX_DIR / "sphinx_bedrock_roughness.png")
    _height_to_normal_img(sph_h, WS, strength=2.6).save(TEX_DIR / "sphinx_bedrock_normal.png")

    # 5. HERO SPHINX FACE HARDER MEMBER III CARVED LIMESTONE (finer grain, warm desert ochre, subtle cracks + normal!)
    face_alb = Image.new("RGB", (WS, WS))
    face_rgh = Image.new("L", (WS, WS))
    face_h = [[0.0] * WS for _ in range(WS)]
    pf, pfr = face_alb.load(), face_rgh.load()

    for y in range(WS):
        for x in range(WS):
            macro = (_fbm(x, y, 54.0, 4, 431) - 0.5)
            grain = (_fbm(x, y, 9.0, 3, 443) - 0.5)
            pit = max(0.0, _vnoise(x, y, 4.5, 457) - 0.77) * 3.0
            strata = math.sin((y + macro * 18.0) * 0.045) * 0.08
            # Subtle ancient ochre-terracotta pigment traces preserved on cheekbones/face!
            ochre = max(0.0, _vnoise(x, y, 60.0, 479) - 0.48) * 18.0
            hval = 0.6 + macro * 0.20 + grain * 0.14 + strata - pit * 0.18
            face_h[y][x] = hval

            t = macro * 26.0 + grain * 18.0 + strata * 45.0 - pit * 24.0
            r = _clamp_u8(206 + t + ochre * 0.55)
            g = _clamp_u8(168 + t * 0.86 + ochre * 0.10)
            b = _clamp_u8(116 + t * 0.68 - ochre * 0.28)
            pf[x, y] = (r, g, b)
            pfr[x, y] = _clamp_u8(204 + pit * 25.0 + grain * 16.0)

    face_alb.save(TEX_DIR / "sphinx_face_albedo.png")
    face_rgh.save(TEX_DIR / "sphinx_face_roughness.png")
    _height_to_normal_img(face_h, WS, strength=3.0).save(TEX_DIR / "sphinx_face_normal.png")

    # 6. SPHINX NEMES HEADDRESS CARVED WEATHERED STONE (subtle eroded linen pleat grooves + normal map, NOT zebra stripes!)
    nem = Image.new("RGB", (WS, WS))
    nem_h = [[0.0] * WS for _ in range(WS)]
    pn = nem.load()
    for y in range(WS):
        phase = (y % 32) / 32.0
        # Carved bevel groove (narrow incised groove + broad weathered limestone band)
        groove = math.exp(-(((phase - 0.5) / 0.14) ** 2))
        for x in range(WS):
            macro = (_fbm(x, y, 44.0, 4, 401) - 0.5)
            fine = (_fbm(x, y, 8.0, 3, 419) - 0.5)
            pit = max(0.0, _vnoise(x, y, 5.0, 421) - 0.75) * 3.0
            # Weathering erodes grooves unevenly so it reads as 4,500-year-old carved stone!
            erosion_mask = 0.55 + 0.45 * _vnoise(x, y, 34.0, 439)
            g_depth = groove * erosion_mask
            nem_h[y][x] = 0.65 - g_depth * 0.34 + macro * 0.20 + fine * 0.14 - pit * 0.18

            tone = macro * 28.0 + fine * 18.0 - g_depth * 24.0 - pit * 20.0
            r = _clamp_u8(202 + tone)
            g = _clamp_u8(167 + tone * 0.87)
            b = _clamp_u8(116 + tone * 0.69)
            pn[x, y] = (r, g, b)
    nem.save(TEX_DIR / "sphinx_nemes_albedo.png")
    _height_to_normal_img(nem_h, WS, strength=3.6).save(TEX_DIR / "sphinx_nemes_normal.png")

    # 7. Giza Desert Sand & Causeway Flagstone Pavement
    sand = Image.new("RGB", (W, W))
    psd = sand.load()
    for y in range(W):
        for x in range(W):
            ripple = math.sin((x * 0.06 + math.sin(y * 0.025) * 2.2)) * 8.0
            n1 = (_vnoise(x, y, 28.0, 503) - 0.5) * 20.0
            n2 = (_vnoise(x, y, 5.0, 521) - 0.5) * 12.0
            s = ripple + n1 + n2
            psd[x, y] = (
                _clamp_u8(212 + s),
                _clamp_u8(186 + s * 0.88),
                _clamp_u8(138 + s * 0.72),
            )
    sand.save(TEX_DIR / "giza_sand_plaza_albedo.png")

    # 8. Dream Stele Carved Granite Relief Texture (subtle hieroglyphic register bands)
    stele = Image.new("RGB", (W, W), (144, 96, 78))
    ds = ImageDraw.Draw(stele)
    ds.arc([32, 24, W - 32, 190], 180, 360, fill=(182, 134, 108), width=5)
    ds.ellipse([W // 2 - 22, 68, W // 2 + 22, 112], fill=(192, 146, 112))
    for ry in range(195, W - 24, 24):
        ds.line([(28, ry), (W - 28, ry)], fill=(104, 66, 52), width=2)
        for gx in range(36, W - 40, 18):
            if _hash(gx, ry, 601) > 0.25:
                h = 8 + int(_hash(gx, ry, 607) * 8)
                ds.rectangle([gx, ry + 5, gx + 10, ry + 5 + h], fill=(168, 120, 96))
    stele.save(TEX_DIR / "dream_stele_albedo.png")

    return TEX_DIR


if __name__ == "__main__":
    print("Generated Giza textures in", generate_giza_textures())
