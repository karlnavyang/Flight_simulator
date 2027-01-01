"""Build ZUTF Circular Sunbird Courtyard & Airport Hotels, GTC Capsule Skylight Atrium & Parking Decks,
North Approach Sweeping Departure Viaducts, 99.9m No.1 Lotus/Sunbird ATC Tower, 72m No.2 ATC Tower,
and North-East Maintenance Hangars.
"""

import math
import bmesh
from mathutils import Vector

from geometry_utils import (
    eval_catmull_rom,
    add_box,
    add_cylinder,
    add_curved_road_ribbon,
    add_swept_sunbird_wing,
    make_mesh_object,
)
from tfu_sunbird_terminals import X_SYM


def _add_circular_sunbird_courtyard(bm, m_idx):
    """Build the iconic Circular Sunbird Garden Courtyard & Ring Hotel Colonnade at (-336, +400)."""
    cx, cy = X_SYM, 400.0
    mat_gold = m_idx["TFU_WarmGold"]
    mat_fascia = m_idx["TFU_WhiteFascia"]
    mat_glass = m_idx["TFU_CurtainGlass"]
    mat_conc = m_idx["TFU_Concrete"]
    mat_grass = m_idx["TFU_ParkGrass"]
    mat_pool = m_idx["TFU_WaterPool"]
    mat_warm = m_idx["TFU_WarmLight"]

    # Sunken landscaped park plinth & turquoise reflecting pool
    add_cylinder(bm, (cx, cy, -0.5), (cx, cy, 0.8), 96.0, 96.0, segs=32, mat_idx=mat_grass)
    add_cylinder(bm, (cx, cy, 0.8), (cx, cy, 1.3), 56.0, 56.0, segs=28, mat_idx=mat_pool)
    # Central Sunbird Golden Lotus Sculpture & glowing ring
    add_cylinder(bm, (cx, cy, 1.2), (cx, cy, 4.5), 16.0, 11.0, segs=16, mat_idx=mat_gold)
    add_cylinder(bm, (cx, cy, 4.5), (cx, cy, 6.2), 9.0, 14.0, segs=16, mat_idx=mat_warm)

    # Iconic C/O-shaped Airport Hotel & Ring Canopy encircling the courtyard (r = 68..92m!)
    n_seg = 28
    r_in, r_out = 68.0, 91.0
    for i in range(n_seg):
        # Leave small north vista opening toward GTC (angle around +90 deg)
        a0 = -math.pi * 1.30 + (math.pi * 1.60) * (i / n_seg)
        a1 = -math.pi * 1.30 + (math.pi * 1.60) * ((i + 1) / n_seg)
        am = 0.5 * (a0 + a1)
        chord = (r_out + r_in) * 0.5 * (a1 - a0) + 1.8
        rm = 0.5 * (r_in + r_out)
        px = cx + math.cos(am) * rm
        py = cy + math.sin(am) * rm
        ang = am + math.pi * 0.5
        # 5-story glazed hotel ring + glowing golden Sunbird rooftop halo
        add_box(bm, (px, py, 9.5), (chord, r_out - r_in, 19.0), mat_idx=mat_glass, rot_z=ang, uv_scale=0.04)
        add_box(bm, (px, py, 19.8), (chord + 0.6, r_out - r_in + 3.2, 2.2), mat_idx=mat_fascia, rot_z=ang)
        add_box(bm, (px, py, 21.3), (chord + 0.6, 3.2, 1.0), mat_idx=mat_gold, rot_z=ang)


def _add_gtc_and_viaducts(bm, m_idx):
    """Build ZUTF Ground Transportation Centre (GTC) with elongated glowing capsule skylight atrium,
    twin multi-story parking decks (P1/P2), pedestrian links into T1/T2, and sweeping North viaducts."""
    cx, cy = X_SYM, 710.0
    mat_roof = m_idx["TFU_SunbirdRoof"]
    mat_sky = m_idx["TFU_SkylightGlass"]
    mat_glass = m_idx["TFU_CurtainGlass"]
    mat_fascia = m_idx["TFU_WhiteFascia"]
    mat_conc = m_idx["TFU_Concrete"]
    mat_road = m_idx["TFU_RoadAsphalt"]
    mat_grass = m_idx["TFU_ParkGrass"]
    mat_gold = m_idx["TFU_WarmGold"]

    # 1. GTC Central Landscaped Podium (X_SYM +- 135, Y = 540..880)
    add_box(bm, (cx, cy, 2.0), (265.0, 335.0, 5.5), mat_idx=mat_conc)
    add_box(bm, (cx, cy, 4.9), (240.0, 310.0, 0.5), mat_idx=mat_grass)

    # 2. Iconic Elongated Capsule-Shaped Central Skylight Atrium (visible right in satellite photo!)
    cap_pts = [
        (cx, 618.0, 26.0, 15.0, 20.0),
        (cx, 645.0, 46.0, 16.5, 26.0),
        (cx, 715.0, 48.0, 16.5, 27.5),
        (cx, 785.0, 46.0, 16.5, 26.0),
        (cx, 812.0, 26.0, 15.0, 20.0),
    ]
    add_swept_sunbird_wing(
        bm,
        cap_pts,
        mat_roof=mat_sky,
        mat_skylight=mat_sky,
        mat_glass=mat_glass,
        mat_fascia=mat_fascia,
        mat_soffit=mat_fascia,
        mat_concrete=mat_conc,
        eave_overhang=3.5,
        skylight_frac=0.95,
        cap_start=True,
        cap_end=True,
        rib_every=1,
    )

    # 3. Twin Multi-Story Parking Structures (P1 West & P2 East) flanking the GTC Capsule
    for side in (-1.0, 1.0):
        px = cx + side * 86.0
        add_box(bm, (px, 712.0, 11.5), (72.0, 235.0, 16.0), mat_idx=mat_conc, uv_scale=0.03)
        add_box(bm, (px, 712.0, 19.8), (74.0, 238.0, 1.4), mat_idx=mat_fascia)
        # Glazed horizontal louvered garage bands
        for zb in (8.0, 13.5):
            add_box(bm, (px, 712.0, zb), (73.0, 224.0, 2.2), mat_idx=mat_glass)
        # Elevated enclosed pedestrian skywalks connecting GTC directly into T1 & T2 check-in halls
        for ly in (565.0, 715.0):
            bx = cx + side * 145.0
            add_box(bm, (bx, ly, 14.5), (72.0, 22.0, 7.2), mat_idx=mat_glass)
            add_box(bm, (bx, ly, 18.6), (74.0, 24.0, 1.4), mat_idx=mat_roof)

    # 4. Twin Sweeping North Approach Departure Viaducts — silky Catmull-Rom spline curves!
    for side in (-1.0, 1.0):
        raw_v = [
            (cx + side * 26.0, 1480.0, 2.0),
            (cx + side * 34.0, 1260.0, 6.2),
            (cx + side * 66.0, 1050.0, 9.2),
            (cx + side * 134.0, 880.0, 9.8),
            (cx + side * 138.0, 700.0, 9.8),
            (cx + side * 132.0, 515.0, 9.8),
            (cx + side * 114.0, 355.0, 8.8),
            (cx + side * 64.0, 272.0, 7.8),
            (cx, 258.0, 7.4),
        ]
        pts = eval_catmull_rom(raw_v, 36)
        add_curved_road_ribbon(bm, pts, width=16.0, mat_road=mat_road, mat_concrete=mat_conc, pier_step=4)


def _add_tianfu_atc_tower(bm, x, y, height, m_idx, is_main=True):
    """Build Chengdu Tianfu's iconic 99.9m Lotus/Sunbird Torch ATC Tower (No.1) & 72m No.2 Tower."""
    mat_fascia = m_idx["TFU_WhiteFascia"]
    mat_gold = m_idx["TFU_WarmGold"]
    mat_glass = m_idx["TFU_CurtainGlass"]
    mat_dark = m_idx["TFU_DarkTrim"]
    mat_conc = m_idx["TFU_Concrete"]
    mat_warm = m_idx["TFU_WarmLight"]
    mat_red = m_idx["TFU_RedBeacon"]

    # Sculpted circular operations podium
    add_cylinder(bm, (x, y, -1.5), (x, y, 10.5), 24.0 if is_main else 19.0, 21.0 if is_main else 17.0, segs=16, mat_idx=mat_conc)
    add_cylinder(bm, (x, y, 10.5), (x, y, 12.2), 22.5 if is_main else 18.0, 22.5 if is_main else 18.0, segs=16, mat_idx=mat_fascia)

    # Graceful hyperbolic/waisted Sunbird Torch shaft (narrower waist -> flared lotus petals at cab!)
    cab_base = height - 16.0
    z_waist = 12.0 + (cab_base - 12.0) * 0.52
    r_bot = 9.2 if is_main else 7.2
    r_waist = 6.4 if is_main else 5.2
    r_neck = 11.4 if is_main else 9.0
    add_cylinder(bm, (x, y, 11.5), (x, y, z_waist), r_bot, r_waist, segs=16, mat_idx=mat_fascia)
    add_cylinder(bm, (x, y, z_waist), (x, y, cab_base - 4.0), r_waist, r_neck, segs=16, mat_idx=mat_fascia)

    # 8 sweeping golden-champagne vertical Sunbird Torch ribs hugging the flared shaft!
    n_ribs = 8 if is_main else 6
    for k in range(n_ribs):
        ang = 2.0 * math.pi * k / n_ribs
        ca, sa = math.cos(ang), math.sin(ang)
        p0 = (x + ca * (r_bot + 0.5), y + sa * (r_bot + 0.5), 12.0)
        p1 = (x + ca * (r_waist + 0.5), y + sa * (r_waist + 0.5), z_waist)
        p2 = (x + ca * (r_neck + 0.7), y + sa * (r_neck + 0.7), cab_base - 3.0)
        add_cylinder(bm, p0, p1, 0.75, 0.65, segs=6, mat_idx=mat_gold)
        add_cylinder(bm, p1, p2, 0.65, 0.85, segs=6, mat_idx=mat_gold)

    # Flared technical gallery + panoramic 360-deg outward-sloping ATC control cab
    add_cylinder(bm, (x, y, cab_base - 4.2), (x, y, cab_base + 1.2), r_neck, 13.8 if is_main else 11.2, segs=16, mat_idx=mat_dark)
    add_cylinder(bm, (x, y, cab_base + 1.2), (x, y, cab_base + 8.6), 12.2 if is_main else 9.8, 15.2 if is_main else 12.4, segs=16, mat_idx=mat_glass, smooth=False)
    add_cylinder(bm, (x, y, cab_base + 7.2), (x, y, cab_base + 8.4), 10.6 if is_main else 8.4, 10.6 if is_main else 8.4, segs=16, mat_idx=mat_warm)

    # Sculpted overhanging golden-trimmed Sunbird crown roof
    add_cylinder(bm, (x, y, cab_base + 8.6), (x, y, cab_base + 11.8), 16.8 if is_main else 13.6, 12.4 if is_main else 10.0, segs=16, mat_idx=mat_fascia)
    add_cylinder(bm, (x, y, cab_base + 8.5), (x, y, cab_base + 9.4), 17.0 if is_main else 13.8, 16.8 if is_main else 13.6, segs=16, mat_idx=mat_gold)

    # Surface movement radar radome + spire + glowing red aviation warning beacon
    add_cylinder(bm, (x, y, cab_base + 11.8), (x, y, cab_base + 15.6), 3.8, 3.3, segs=12, mat_idx=mat_fascia)
    add_cylinder(bm, (x, y, cab_base + 15.4), (x, y, height + 6.5), 0.45, 0.16, segs=6, mat_idx=mat_gold)
    add_cylinder(bm, (x, y, height + 6.2), (x, y, height + 7.8), 0.9, 0.9, segs=8, mat_idx=mat_red)


def _add_north_hangars(bm, m_idx):
    """Build Air China & Sichuan Airlines widebody maintenance hangars on the North-East maintenance apron."""
    mat_h = m_idx["TFU_HangarRoof"]
    mat_dark = m_idx["TFU_DarkTrim"]
    mat_conc = m_idx["TFU_Concrete"]
    mat_fascia = m_idx["TFU_WhiteFascia"]
    for hy in (1760.0, 1940.0, 2110.0):
        add_box(bm, (940.0, hy, 14.0), (148.0, 118.0, 28.0), mat_idx=mat_conc, uv_scale=0.025)
        add_box(bm, (940.0, hy, 29.5), (154.0, 124.0, 3.5), mat_idx=mat_h)
        add_box(bm, (940.0, hy, 31.6), (156.0, 126.0, 1.2), mat_idx=mat_fascia)
        # Wide hangar sliding doors facing west apron
        add_box(bm, (865.5, hy, 11.5), (2.2, 98.0, 23.0), mat_idx=mat_dark)


def build_tfu_gtc_hotels_towers(mats, m_idx, collection):
    bm = bmesh.new()
    _add_circular_sunbird_courtyard(bm, m_idx)
    _add_gtc_and_viaducts(bm, m_idx)
    # 99.9m Iconic No.1 Main Lotus/Sunbird ATC Tower (overlooking T1, T2 & all 3 runways!)
    _add_tianfu_atc_tower(bm, X_SYM, 1155.0, 99.9, m_idx, is_main=True)
    # 72m No.2 East ATC Tower (overlooking Runways 11/29 & 02/20!)
    _add_tianfu_atc_tower(bm, 765.0, 885.0, 72.0, m_idx, is_main=False)
    _add_north_hangars(bm, m_idx)
    return make_mesh_object("ZUTF_GTC_Hotels_ATC", bm, mats, collection)
