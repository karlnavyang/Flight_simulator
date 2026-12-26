"""Generate high-resolution procedural PBR architectural textures for Beijing Capital Airport T3.

v2 Refinement:
  - Deeper, richer sunlit champagne-gold / imperial bronze-ochre standing-seam roof cladding
    matching Z=14 ESRI satellite tone & real aerial photography (never washed-out beige!)
  - Stronger north-south linear architectural ribbing & micro-weathering variation
  - Higher-contrast curtain wall glass with crisp spandrels, warm crimson-gold interior ceiling
    glimpse, and rich warm night emissive lighting
"""

from pathlib import Path
import math
import random
from PIL import Image, ImageDraw, ImageFilter

TEX_DIR = Path(__file__).resolve().parent / "textures"


def _clamp(v, lo=0, hi=255):
    return max(lo, min(hi, int(round(v))))


def make_dragon_roof_textures():
    """Rich warm sunlit bronze-gold / imperial ochre standing-seam aluminum roof + roughness map."""
    w, h = 1024, 1024
    albedo = Image.new("RGB", (w, h))
    rough = Image.new("L", (w, h))
    apx = albedo.load()
    rpx = rough.load()

    rng = random.Random(2008)
    n_strips = 32
    strip_w = w // n_strips
    strip_var = [(rng.uniform(-7.0, 7.0), rng.uniform(-0.04, 0.04)) for _ in range(n_strips)]
    n_rows = 16
    row_h = h // n_rows
    panel_var = [[rng.uniform(-5.5, 5.5) for _ in range(n_strips)] for _ in range(n_rows)]

    for y in range(h):
        r_idx = min(n_rows - 1, y // row_h)
        y_in = y % row_h
        horiz_seam = 1.0 if y_in < 2 else (0.5 if y_in == 2 else 0.0)
        for x in range(w):
            s_idx = min(n_strips - 1, x // strip_w)
            x_in = x % strip_w
            seam_dark = 0.0
            seam_bright = 0.0
            if x_in in (0, 1, 2):
                seam_dark = 1.0 if x_in < 2 else 0.55
            elif x_in == 3:
                seam_bright = 0.85
            elif x_in == strip_w - 1:
                seam_dark = 0.50

            sv, rv = strip_var[s_idx]
            pv = panel_var[r_idx][s_idx]
            grain = math.sin(x * 0.72 + y * 0.025) * 2.4

            # Authentic sunlit imperial amber-ochre / warm champagne-bronze metallic cladding
            base_r = 186 + sv + pv + grain - seam_dark * 44 + seam_bright * 18 - horiz_seam * 26
            base_g = 136 + sv * 0.82 + pv * 0.78 + grain * 0.75 - seam_dark * 38 + seam_bright * 14 - horiz_seam * 21
            base_b = 72 + sv * 0.52 + pv * 0.48 + grain * 0.45 - seam_dark * 24 + seam_bright * 9 - horiz_seam * 14

            apx[x, y] = (_clamp(base_r), _clamp(base_g), _clamp(base_b))

            rough_val = 0.36 + rv + (0.30 if seam_dark > 0.5 else 0.0) + (0.20 if horiz_seam > 0.5 else 0.0)
            rpx[x, y] = _clamp(rough_val * 255)

    albedo.save(TEX_DIR / "t3_roof_albedo.png", optimize=True)
    rough.save(TEX_DIR / "t3_roof_roughness.png", optimize=True)


def make_soffit_textures():
    """Iconic Foster + Partners Forbidden-City crimson -> burnt orange -> golden yellow baffle soffit."""
    w, h = 1024, 512
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        baffle = math.sin(y * math.pi * 2.0 / 8.0)
        b_mul = 0.80 + 0.20 * (0.5 + 0.5 * baffle)
        for x in range(w):
            u = x / (w - 1)
            d = abs(u - 0.5) * 2.0
            if d < 0.42:
                t = d / 0.42
                r = 224 * (1 - t) + 206 * t
                g = 162 * (1 - t) + 84 * t
                b = 44 * (1 - t) + 24 * t
            else:
                t = (d - 0.42) / 0.58
                r = 206 * (1 - t) + 148 * t
                g = 84 * (1 - t) + 20 * t
                b = 24 * (1 - t) + 18 * t
            grid_x = x % 64
            grid_mul = 0.68 if grid_x < 2 else 1.0
            px[x, y] = (_clamp(r * b_mul * grid_mul), _clamp(g * b_mul * grid_mul), _clamp(b * b_mul * grid_mul))

    img.save(TEX_DIR / "t3_soffit_albedo.png", optimize=True)


def make_curtain_wall_textures():
    """Realistic multi-story inclined architectural glass curtain wall + warm interior night glow."""
    w, h = 1024, 512
    albedo = Image.new("RGB", (w, h))
    emissive = Image.new("RGB", (w, h))
    rough = Image.new("L", (w, h))

    da = ImageDraw.Draw(albedo)
    de = ImageDraw.Draw(emissive)
    dr = ImageDraw.Draw(rough)

    for y in range(h):
        t = y / (h - 1)
        r = _clamp(36 + 22 * math.sin(t * math.pi) - 8 * (1 - t))
        g = _clamp(64 + 34 * math.sin(t * math.pi) - 8 * (1 - t))
        b = _clamp(92 + 40 * math.sin(t * math.pi) - 6 * (1 - t))
        da.line([(0, y), (w, y)], fill=(r, g, b))
        dr.line([(0, y), (w, y)], fill=_clamp((0.10 + 0.05 * t) * 255))

    de.rectangle([0, 0, w, h], fill=(0, 0, 0))

    rng = random.Random(3008)
    n_bays = 16
    bay_w = w // n_bays

    for bi in range(n_bays):
        x0 = bi * bay_w + 4
        x1 = (bi + 1) * bay_w - 4
        var = rng.uniform(0.84, 1.12)
        # Upper departure concourse: warm crimson-gold ceiling reflection visible through glass!
        da.rectangle([x0, 26, x1, 95], fill=(_clamp(92 * var), _clamp(68 * var), _clamp(62 * var)))
        da.rectangle([x0, 96, x1, 210], fill=(_clamp(66 * var), _clamp(88 * var), _clamp(108 * var)))
        de.rectangle([x0, 30, x1, 108], fill=(_clamp(225 * var), _clamp(118 * var), _clamp(52 * var)))
        de.rectangle([x0, 114, x1, 208], fill=(_clamp(250 * var), _clamp(206 * var), _clamp(136 * var)))
        # Mid arrival floor
        de.rectangle([x0, 248, x1, 366], fill=(_clamp(216 * var), _clamp(182 * var), _clamp(126 * var)))
        # Lower apron service level
        if rng.random() > 0.35:
            de.rectangle([x0, 404, x1, 488], fill=(_clamp(115 * var), _clamp(102 * var), _clamp(84 * var)))

    # Floor slab spandrels
    for y0, y1 in ((0, 22), (214, 244), (370, 398), (492, 512)):
        da.rectangle([0, y0, w, y1], fill=(34, 42, 52))
        de.rectangle([0, y0, w, y1], fill=(0, 0, 0))
        dr.rectangle([0, y0, w, y1], fill=160)

    # Horizontal aluminum transoms
    for y in range(64, h, 48):
        da.rectangle([0, y, w, y + 3], fill=(154, 164, 174))
        de.rectangle([0, y, w, y + 3], fill=(0, 0, 0))
        dr.rectangle([0, y, w, y + 3], fill=115)

    # Vertical structural aluminum mullions + crimson interior column silhouettes
    for bi in range(n_bays):
        x = bi * bay_w
        if bi % 4 == 0:
            da.rectangle([x, 0, x + 6, h], fill=(184, 192, 200))
            de.rectangle([x, 0, x + 6, h], fill=(0, 0, 0))
            dr.rectangle([x, 0, x + 6, h], fill=95)
            da.rectangle([x + 7, 24, x + 13, 212], fill=(142, 34, 34))
        else:
            da.rectangle([x, 0, x + 3, h], fill=(138, 148, 158))
            de.rectangle([x, 0, x + 3, h], fill=(0, 0, 0))
            dr.rectangle([x, 0, x + 3, h], fill=118)

    emissive = emissive.filter(ImageFilter.GaussianBlur(radius=1.2))
    albedo.save(TEX_DIR / "t3_curtain_albedo.png", optimize=True)
    emissive.save(TEX_DIR / "t3_curtain_emissive.png", optimize=True)
    rough.save(TEX_DIR / "t3_curtain_roughness.png", optimize=True)


def make_gtc_glass_textures():
    """GTC 'Dragon's Pearl' aquamarine-silver space-frame glazed shell texture."""
    w, h = 1024, 1024
    albedo = Image.new("RGB", (w, h), (108, 158, 166))
    emissive = Image.new("RGB", (w, h), (44, 72, 78))
    rough = Image.new("L", (w, h), 34)

    da = ImageDraw.Draw(albedo)
    de = ImageDraw.Draw(emissive)
    dr = ImageDraw.Draw(rough)

    rng = random.Random(200802)
    step = 64
    for gy in range(0, h, step):
        for gx in range(0, w, step):
            dv = rng.randint(-10, 10)
            col = (_clamp(104 + dv), _clamp(158 + dv), _clamp(166 + dv))
            da.rectangle([gx, gy, gx + step, gy + step], fill=col)
            ec = (_clamp(88 + dv * 2), _clamp(136 + dv * 2), _clamp(146 + dv * 2))
            de.rectangle([gx + 4, gy + 4, gx + step - 4, gy + step - 4], fill=ec)

    for gy in range(0, h + step, step):
        da.line([(0, gy), (w, gy)], fill=(218, 224, 230), width=4)
        de.line([(0, gy), (w, gy)], fill=(0, 0, 0), width=4)
        dr.line([(0, gy), (w, gy)], fill=135, width=4)
    for gx in range(0, w + step, step):
        da.line([(gx, 0), (gx, h)], fill=(218, 224, 230), width=4)
        de.line([(gx, 0), (gx, h)], fill=(0, 0, 0), width=4)
        dr.line([(gx, 0), (gx, h)], fill=135, width=4)
    for gy in range(0, h, step):
        for gx in range(0, w, step):
            da.line([(gx, gy), (gx + step, gy + step)], fill=(202, 210, 216), width=3)
            de.line([(gx, gy), (gx + step, gy + step)], fill=(0, 0, 0), width=3)
            dr.line([(gx, gy), (gx + step, gy + step)], fill=130, width=3)

    albedo.save(TEX_DIR / "t3_gtc_albedo.png", optimize=True)
    emissive.save(TEX_DIR / "t3_gtc_emissive.png", optimize=True)
    rough.save(TEX_DIR / "t3_gtc_roughness.png", optimize=True)


def make_road_asphalt_texture():
    """Multi-lane airport departure/arrival viaduct asphalt with crisp white lane markings."""
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (52, 56, 62))
    px = img.load()
    rng = random.Random(77)
    for y in range(h):
        for x in range(w):
            n = rng.randint(-6, 6)
            lane_u = (x / w) * 4.0
            lane_frac = lane_u - math.floor(lane_u)
            wear = -6 if (0.22 < lane_frac < 0.36 or 0.64 < lane_frac < 0.78) else 0
            px[x, y] = (_clamp(52 + n + wear), _clamp(56 + n + wear), _clamp(62 + n + wear))

    draw = ImageDraw.Draw(img)
    draw.rectangle([18, 0, 26, h], fill=(230, 230, 224))
    draw.rectangle([w - 26, 0, w - 18, h], fill=(230, 230, 224))
    for lx in (w // 4, w // 2, 3 * w // 4):
        for y in range(0, h, 64):
            draw.rectangle([lx - 3, y + 8, lx + 3, y + 40], fill=(224, 224, 218))

    img.save(TEX_DIR / "t3_viaduct_road.png", optimize=True)


def make_plaza_concrete_texture():
    """Architectural concrete paver & parking deck surface for GTC oval plaza."""
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (146, 144, 138))
    draw = ImageDraw.Draw(img)
    rng = random.Random(909)
    cell = 32
    for gy in range(0, h, cell):
        for gx in range(0, w, cell):
            v = rng.randint(-9, 9)
            draw.rectangle([gx, gy, gx + cell - 1, gy + cell - 1], fill=(144 + v, 142 + v, 136 + v))
            draw.rectangle([gx, gy, gx + cell - 1, gy + cell - 1], outline=(116, 114, 108))
    img.save(TEX_DIR / "t3_plaza_deck.png", optimize=True)


def make_t3_signage_texture():
    """Crisp illuminated '北京首都国际机场 T3 / BEIJING CAPITAL INT'L AIRPORT' entrance fascia sign."""
    from PIL import ImageFont

    w, h = 1024, 160
    albedo = Image.new("RGB", (w, h), (132, 20, 18))
    emissive = Image.new("RGB", (w, h), (42, 6, 5))
    da = ImageDraw.Draw(albedo)
    de = ImageDraw.Draw(emissive)

    # Gold architectural border frame
    da.rectangle([6, 6, w - 7, h - 7], outline=(228, 184, 92), width=4)
    de.rectangle([6, 6, w - 7, h - 7], outline=(180, 140, 62), width=3)

    # Try Windows Microsoft YaHei Bold / SimHei for crisp Chinese characters
    cn_font = None
    en_font = None
    for fp in (
        r"C:\Windows\Fonts\msyhbd.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\msyh.ttc",
    ):
        if Path(fp).exists():
            try:
                cn_font = ImageFont.truetype(fp, 56)
                break
            except Exception:
                pass
    for fp in (r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\segoeuib.ttf"):
        if Path(fp).exists():
            try:
                en_font = ImageFont.truetype(fp, 24)
                break
            except Exception:
                pass
    if cn_font is None:
        cn_font = ImageFont.load_default()
    if en_font is None:
        en_font = ImageFont.load_default()

    cn_text = "北京首都国际机场  3号航站楼  T3"
    en_text = "BEIJING CAPITAL INTERNATIONAL AIRPORT   TERMINAL 3"
    da.text((w // 2, 54), cn_text, fill=(255, 244, 214), font=cn_font, anchor="mm")
    de.text((w // 2, 54), cn_text, fill=(255, 232, 182), font=cn_font, anchor="mm")
    da.text((w // 2, 118), en_text, fill=(238, 202, 128), font=en_font, anchor="mm")
    de.text((w // 2, 118), en_text, fill=(224, 184, 108), font=en_font, anchor="mm")

    albedo.save(TEX_DIR / "t3_signage_albedo.png", optimize=True)
    emissive.save(TEX_DIR / "t3_signage_emissive.png", optimize=True)


def generate_all():
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    make_dragon_roof_textures()
    make_soffit_textures()
    make_curtain_wall_textures()
    make_gtc_glass_textures()
    make_road_asphalt_texture()
    make_plaza_concrete_texture()
    make_t3_signage_texture()
    print(f"Generated T3 v3 architectural PBR textures in {TEX_DIR}")


if __name__ == "__main__":
    generate_all()
