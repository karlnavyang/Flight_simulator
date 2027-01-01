"""Build Terminal 2 (T2), GTC / Airport Express & Viaducts, Regal Airport Hotel,
Midfield Concourse (MFC), HKIA 80m New & 70m Original ATC Towers,
3RS New T2 Concourse (North Island), HAECO Maintenance Hangars & HACTL SuperTerminal 1.
"""

import math
import bmesh
from mathutils import Vector

from geometry_utils import (
    cal,
    add_box,
    add_cylinder,
    add_curved_road_ribbon,
    add_oriented_vault_concourse,
    add_palm_tree,
    make_mesh_object,
)


def _add_atc_tower(bm, x_img, y_img, height, m_idx, is_new_tower=True):
    """Build sculpted HKIA Air Traffic Control Tower with tapered silver-white shaft,
    cantilevered panoramic cab, radar radome & red aviation obstruction beacon."""
    cx, cy = cal(x_img, y_img)
    mat_fascia = m_idx["HKG_WhiteFascia"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_dark = m_idx["HKG_DarkTrim"]
    mat_conc = m_idx["HKG_Concrete"]
    mat_truss = m_idx["HKG_SteelTruss"]
    mat_red = m_idx["HKG_RedBeacon"]
    mat_warm = m_idx["HKG_WarmLight"]

    # Base operations podium
    add_box(bm, (cx, cy, 4.5), (34.0, 44.0, 11.0), mat_idx=mat_conc)
    add_box(bm, (cx, cy, 10.6), (36.0, 46.0, 1.4), mat_idx=mat_fascia)

    # Sculpted tapered cylindrical/fluted shaft
    cab_base = height - 15.0
    r_bot = 8.4 if is_new_tower else 7.2
    r_top = 6.2 if is_new_tower else 5.4
    add_cylinder(bm, (cx, cy, 9.0), (cx, cy, cab_base - 6.0), r_bot, r_top, segs=14, mat_idx=mat_fascia)
    # 4 vertical architectural fin ribs up the shaft
    for k in range(4):
        ang = k * math.pi * 0.5 + math.pi * 0.25
        px0 = cx + math.cos(ang) * (r_bot + 0.6)
        py0 = cy + math.sin(ang) * (r_bot + 0.6)
        px1 = cx + math.cos(ang) * (r_top + 0.6)
        py1 = cy + math.sin(ang) * (r_top + 0.6)
        add_cylinder(bm, (px0, py0, 9.0), (px1, py1, cab_base - 5.0), 1.1, 0.85, segs=6, mat_idx=mat_truss)

    # Flared technical equipment collar beneath cab
    add_cylinder(bm, (cx, cy, cab_base - 6.5), (cx, cy, cab_base), r_top, 11.8, segs=12, mat_idx=mat_fascia)
    add_cylinder(bm, (cx, cy, cab_base), (cx, cy, cab_base + 2.2), 12.6, 12.8, segs=12, mat_idx=mat_dark)

    # Cantilevered outward-angled panoramic ATC control cab glass
    add_cylinder(bm, (cx, cy, cab_base + 2.2), (cx, cy, cab_base + 8.6), 11.2, 13.8, segs=12, mat_idx=mat_glass, smooth=False)
    # Warm interior cab ceiling light ring
    add_cylinder(bm, (cx, cy, cab_base + 7.4), (cx, cy, cab_base + 8.4), 9.6, 9.6, segs=12, mat_idx=mat_warm)
    # Overhanging sculpted white aerodynamic cab roof + walkway
    add_cylinder(bm, (cx, cy, cab_base + 8.6), (cx, cy, cab_base + 11.4), 15.2, 12.0, segs=12, mat_idx=mat_fascia)

    # Top radar radome & communication mast + glowing red aviation warning beacon
    add_cylinder(bm, (cx, cy, cab_base + 11.4), (cx, cy, cab_base + 15.2), 3.6, 3.2, segs=12, mat_idx=mat_fascia)
    add_cylinder(bm, (cx, cy, cab_base + 15.0), (cx, cy, height + 7.0), 0.45, 0.18, segs=6, mat_idx=mat_truss)
    add_cylinder(bm, (cx, cy, height + 6.8), (cx, cy, height + 8.4), 0.85, 0.85, segs=8, mat_idx=mat_red)


def _add_midfield_concourse(bm, m_idx):
    """Build the 750m North-South Midfield Concourse (MFC) with its iconic winged diamond central atrium."""
    mat_wave = m_idx["HKG_WaveRoof"]
    mat_sky = m_idx["HKG_SkylightGlass"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_fascia = m_idx["HKG_WhiteFascia"]
    mat_conc = m_idx["HKG_Concrete"]

    # Main 750m North-South undulating metallic wing concourse
    add_oriented_vault_concourse(
        bm,
        cal(-510.0, -552.0),
        cal(-510.0, 194.0),
        width=56.0,
        eave_h=19.5,
        crown_h=27.6,
        mat_roof=mat_wave,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=True,
        taper_end=True,
        rib_step=34.0,
        n_vaults=1,
        eave_overhang=6.5,
    )

    # Iconic Central Diamond-Winged Atrium Hub at Y=-205 (signature sweeping east-west winged canopy!)
    add_oriented_vault_concourse(
        bm,
        cal(-582.0, -205.0),
        cal(-438.0, -205.0),
        width=98.0,
        eave_h=22.5,
        crown_h=33.0,
        mat_roof=mat_wave,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=True,
        taper_end=True,
        rib_step=24.0,
        n_vaults=1,
        eave_overhang=7.5,
        skylight_frac=0.22,
    )


def _add_t2_gtc_viaducts(bm, m_idx):
    """Build Terminal 2 (8 undulating wave-wing vaults), GTC / Airport Express transit corridor,
    curved landside departure viaduct loops, Regal Airport Hotel & palm landscaping."""
    mat_wave = m_idx["HKG_WaveRoof"]
    mat_sky = m_idx["HKG_SkylightGlass"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_fascia = m_idx["HKG_WhiteFascia"]
    mat_conc = m_idx["HKG_Concrete"]
    mat_road = m_idx["HKG_RoadAsphalt"]
    mat_dark = m_idx["HKG_DarkTrim"]
    mat_hotel = m_idx["HKG_HotelWarm"]
    mat_foliage = m_idx["HKG_Foliage"]

    # 1. Terminal 2 Main Hall (X=1620..1860, Y=-330..-30) — 8 iconic undulating wave-wing roof bays!
    add_oriented_vault_concourse(
        bm,
        cal(1622.0, -180.0),
        cal(1858.0, -180.0),
        width=298.0,
        eave_h=23.0,
        crown_h=33.8,
        mat_roof=mat_wave,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=False,
        taper_end=False,
        rib_step=0.0,
        n_vaults=8,
        eave_overhang=8.0,
    )

    # 2. GTC (Ground Transportation Centre / Airport Express Station) between T1 (X=1492) & T2 (X=1622)
    gx, gy = cal(1556.0, -178.0)
    # Sunken Airport Express rail station floor & canopy roof
    add_box(bm, (gx, gy, 1.5), (96.0, 340.0, 4.5), mat_idx=mat_conc)
    add_box(bm, (gx, gy, 4.2), (18.0, 360.0, 0.8), mat_idx=mat_dark)  # Airport Express rail bed
    # Three soaring glazed pedestrian sky-bridges linking T1 East Hall directly into T2
    for ly in (-285.0, -178.0, -72.0):
        bx, by = cal(1556.0, ly)
        add_box(bm, (bx, by, 14.8), (132.0, 26.0, 9.2), mat_idx=mat_glass, uv_scale=0.04)
        add_box(bm, (bx, by, 19.8), (134.0, 28.5, 1.5), mat_idx=mat_fascia)
        add_box(bm, (bx, by, 9.8), (132.0, 27.0, 1.4), mat_idx=mat_conc)

    # 3. Elevated Sweeping Airport Departure Viaducts (curving around T1 East curbside & T2 loop!)
    # Main North-South Departure Viaduct along T1 East Hall Curbside
    t1_viaduct = []
    for i in range(17):
        t = i / 16.0
        y_i = -490.0 + 700.0 * t
        z_i = 9.5 if -355.0 <= y_i <= 15.0 else max(1.5, 9.5 - (abs(y_i + 170.0) - 185.0) * 0.055)
        cx, cy = cal(1522.0, y_i)
        t1_viaduct.append((cx, cy, z_i))
    add_curved_road_ribbon(bm, t1_viaduct, width=19.0, mat_road=mat_road, mat_concrete=mat_conc, pier_step=2)

    # Scenic T2 East/North Oval SkyPlaza Loop Road — smoothly merged into T1 Departure Viaduct at both ends!
    t2_loop = [(*cal(1522.0, -370.0), 8.8)]
    for i in range(25):
        ang = -math.pi * 0.62 + (math.pi * 1.24) * (i / 24.0)
        x_i = 1715.0 + math.cos(ang) * 208.0
        y_i = -180.0 + math.sin(ang) * 245.0
        cx, cy = cal(x_i, y_i)
        t2_loop.append((cx, cy, 8.8))
    t2_loop.append((*cal(1522.0, 10.0), 8.8))
    add_curved_road_ribbon(bm, t2_loop, width=16.0, mat_road=mat_road, mat_concrete=mat_conc, pier_step=3)

    # 4. Regal Airport Hotel (architectural glazed landmark immediately SE of T1 East Hall)
    hx, hy = cal(1425.0, -445.0)
    add_box(bm, (hx, hy, 4.0), (132.0, 66.0, 9.5), mat_idx=mat_conc)
    add_box(bm, (hx, hy, 22.0), (124.0, 56.0, 29.0), mat_idx=mat_glass, uv_scale=0.05)
    # Crisp horizontal architectural spandrel bands + rooftop atrium penthouse
    for z_band in (10.0, 16.0, 22.0, 28.0, 34.0):
        add_box(bm, (hx, hy, z_band), (126.5, 58.5, 1.5), mat_idx=mat_hotel)
    add_box(bm, (hx, hy, 37.6), (128.0, 60.0, 2.2), mat_idx=mat_fascia)
    add_box(bm, (hx, hy, 40.5), (78.0, 28.0, 4.2), mat_idx=mat_sky)
    # Enclosed air-conditioned skybridge linking Hotel to T1 South Hall
    sx, sy = cal(1425.0, -390.0)
    add_box(bm, (sx, sy, 12.0), (14.0, 56.0, 6.5), mat_idx=mat_glass)

    # 5. Subtropical Hong Kong Palm Landscaping around GTC & SkyPlaza
    for ky in range(-310, 10, 44):
        px, py = cal(1596.0, float(ky))
        add_palm_tree(bm, px, py, 0.5, 11.5, mat_conc, mat_foliage)


def _add_3rs_north_t2_concourse(bm, m_idx):
    """Build the brand-new 3RS T2 Concourse (Y-boomerang / crescent satellite concourse)
    on the North Reclaimed Island (exact Esri Z=15 footprint: X=-290..+360, Y=+1080..+1730)."""
    mat_wave = m_idx["HKG_WaveRoof"]
    mat_sky = m_idx["HKG_SkylightGlass"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_fascia = m_idx["HKG_WhiteFascia"]
    mat_conc = m_idx["HKG_Concrete"]

    # West linear spine of 3RS T2 Concourse
    add_oriented_vault_concourse(
        bm,
        cal(-285.0, 1395.0),
        cal(105.0, 1395.0),
        width=52.0,
        eave_h=19.0,
        crown_h=26.5,
        mat_roof=mat_wave,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_concrete=mat_conc,
        taper_start=True,
        taper_end=False,
        rib_step=30.0,
        n_vaults=1,
    )

    # Central crescent hub
    hx, hy = cal(110.0, 1395.0)
    add_cylinder(bm, (hx, hy, -1.5), (hx, hy, 22.0), 42.0, 40.0, segs=12, mat_idx=mat_glass)
    add_cylinder(bm, (hx, hy, 22.0), (hx, hy, 29.0), 46.0, 26.0, segs=12, mat_idx=mat_wave)
    add_cylinder(bm, (hx, hy, 28.6), (hx, hy, 30.2), 24.0, 18.0, segs=12, mat_idx=mat_sky)

    # Curved North-East & South-East Boomerang Crescent Arms (2 segments each for smooth sweep)
    add_oriented_vault_concourse(
        bm, cal(105.0, 1412.0), cal(228.0, 1552.0),
        width=44.0, eave_h=18.5, crown_h=25.2,
        mat_roof=mat_wave, mat_skylight=mat_sky, mat_glass=mat_glass, mat_fascia=mat_fascia, mat_concrete=mat_conc,
        taper_start=False, taper_end=False, rib_step=28.0, n_vaults=1,
    )
    add_oriented_vault_concourse(
        bm, cal(222.0, 1545.0), cal(356.0, 1720.0),
        width=42.0, eave_h=18.0, crown_h=24.6,
        mat_roof=mat_wave, mat_skylight=mat_sky, mat_glass=mat_glass, mat_fascia=mat_fascia, mat_concrete=mat_conc,
        taper_start=False, taper_end=True, rib_step=28.0, n_vaults=1,
    )

    add_oriented_vault_concourse(
        bm, cal(105.0, 1378.0), cal(224.0, 1235.0),
        width=44.0, eave_h=18.5, crown_h=25.2,
        mat_roof=mat_wave, mat_skylight=mat_sky, mat_glass=mat_glass, mat_fascia=mat_fascia, mat_concrete=mat_conc,
        taper_start=False, taper_end=False, rib_step=28.0, n_vaults=1,
    )
    add_oriented_vault_concourse(
        bm, cal(218.0, 1242.0), cal(338.0, 1090.0),
        width=42.0, eave_h=18.0, crown_h=24.6,
        mat_roof=mat_wave, mat_skylight=mat_sky, mat_glass=mat_glass, mat_fascia=mat_fascia, mat_concrete=mat_conc,
        taper_start=False, taper_end=True, rib_step=28.0, n_vaults=1,
    )


def _add_haeco_and_hactl(bm, m_idx):
    """Build West Apron HAECO widebody maintenance hangars & South Cargo HACTL SuperTerminal 1."""
    mat_nsc = m_idx["HKG_NSCRoof"]
    mat_fascia = m_idx["HKG_WhiteFascia"]
    mat_dark = m_idx["HKG_DarkTrim"]
    mat_conc = m_idx["HKG_Concrete"]
    mat_glass = m_idx["HKG_CurtainGlass"]
    mat_sky = m_idx["HKG_SkylightGlass"]

    # 1. HAECO 3 Mega Widebody Maintenance Hangars (West Apron, X=-2620..-2110, Y=-300)
    for hx_img in (-2540.0, -2365.0, -2195.0):
        add_oriented_vault_concourse(
            bm,
            cal(hx_img - 68.0, -295.0),
            cal(hx_img + 68.0, -295.0),
            width=96.0,
            eave_h=25.0,
            crown_h=35.0,
            mat_roof=mat_nsc,
            mat_skylight=mat_sky,
            mat_glass=mat_dark,
            mat_fascia=mat_fascia,
            mat_concrete=mat_conc,
            taper_start=False,
            taper_end=False,
            rib_step=34.0,
            n_vaults=1,
            eave_overhang=2.5,
            skylight_frac=0.06,
        )

    # 2. HACTL SuperTerminal 1 & Cathay Cargo Mega Complex (South of Runway 07R/25L!)
    for cx_img, sx, sy, sh in (
        (-50.0, 290.0, 125.0, 28.0),
        (310.0, 260.0, 118.0, 26.0),
        (650.0, 210.0, 110.0, 24.0),
    ):
        px, py = cal(cx_img, -1485.0)
        add_box(bm, (px, py, sh * 0.5), (sx, sy, sh), mat_idx=mat_conc, uv_scale=0.025)
        add_box(bm, (px, py, sh + 1.2), (sx + 4.0, sy + 4.0, 2.4), mat_idx=mat_nsc)
        # Upper clerestory glass band
        add_box(bm, (px, py + sy * 0.5 + 0.4, sh * 0.72), (sx - 18.0, 1.5, 6.5), mat_idx=mat_glass)

    # 3. Central Airfield Spine Technical / Fire Station buildings between Midfield & T1
    for ty_img, sy_l in (55.0, 82.0), (-150.0, 68.0):
        px, py = cal(-162.0, ty_img)
        add_box(bm, (px, py, 7.5), (42.0, sy_l, 15.0), mat_idx=mat_conc)
        add_box(bm, (px, py, 15.5), (44.0, sy_l + 2.0, 1.4), mat_idx=mat_fascia)


def build_hkg_t2_midfield_3rs(mats, m_idx, collection):
    """Build T2, GTC/Viaducts, Midfield Concourse, New & Old ATC Towers, 3RS T2 Concourse, HAECO & HACTL."""
    bm = bmesh.new()

    _add_t2_gtc_viaducts(bm, m_idx)
    _add_midfield_concourse(bm, m_idx)
    # New HKIA 80m Sculpted ATC Tower (exact satellite shadow position!)
    _add_atc_tower(bm, -152.0, -255.0, 82.0, m_idx, is_new_tower=True)
    # Original 70m ATC Tower
    _add_atc_tower(bm, -138.0, -48.0, 70.0, m_idx, is_new_tower=False)
    _add_3rs_north_t2_concourse(bm, m_idx)
    _add_haeco_and_hactl(bm, m_idx)

    return make_mesh_object("HKG_T2_Midfield_3RS_ATC", bm, mats, collection)
