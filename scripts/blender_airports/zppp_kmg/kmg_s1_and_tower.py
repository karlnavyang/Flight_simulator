"""Kunming Changshui International Airport (ZPPP / KMG) — S1 Golden Ribbon Satellite Hall (1,030 m),
99.5 m Sculpted Lotus-Chalice Main ATC Tower, North Ramp Control Tower, and Airside Operations Buildings.

Coordinate System (Esri z=16 calibrated, 1:1 meters):
  Anchor: lat=25.099155 N, lon=102.927045 E (T1 Main Hall center)
  +Y = 38.232 deg True (NE, along Runways 03/21 & 04/22)
"""

import math
import bmesh
from geometry_utils import (
    make_mesh_object,
    add_box,
    add_cylinder,
    add_sweeping_arch_ribbon,
    add_sculpted_wing_shell,
    add_jetbridge,
)


def _build_s1_satellite(bm, m):
    """1,030 m Golden Undulating Ribbon S1 Satellite Hall (opened 2021),
    centered at (X=0, Y=+1682), spanning X in [-515, +515], with 34 jet bridges."""
    # Spine runs along X from -515 to +515 with a subtle graceful central wave bulge
    xs = [
        -515.0, -440.0, -350.0, -255.0, -175.0, -110.0, -55.0,
        0.0,
        55.0, 110.0, 175.0, 255.0, 350.0, 440.0, 515.0,
    ]
    sections = []
    for x in xs:
        # Smooth Gaussian central atrium bulge matching Esri z=16 exactly
        bulge = math.exp(-((x / 128.0) ** 2))
        # Subtle organic S-wave offset in Y visible on satellite imagery
        cy = 1682.0 - 14.0 * bulge + 5.0 * math.sin(x / 190.0)
        hw = 21.5 + 15.5 * bulge
        ez = 16.5 + 3.5 * bulge
        cz = 25.0 + 9.5 * bulge
        # Spine direction is +X, so transverse normal is (0, +1) = +Y!
        sections.append(dict(cx=x, cy=cy, nx=0.0, ny=1.0, hw=hw, eave_z=ez, crest_z=cz, arch_pow=0.86))

    add_sculpted_wing_shell(
        bm,
        sections,
        wall_inset=4.5,
        base_z=-1.0,
        mat_roof=m["ZPPP_GoldenRoof"],
        mat_glass=m["ZPPP_CurtainGlass"],
        mat_fascia=m["ZPPP_DarkBronze"],
        mat_conc=m["ZPPP_Concrete"],
        uv_scale=0.013,
        cap_start=True,
        cap_end=True,
        n_u=13,
    )

    # Three sweeping bronze-gold architectural ribbon bands over S1 roof echoing T1's "七彩云南" motif
    for fr in (-0.42, 0.0, 0.42):
        pts = []
        dome = math.sqrt(max(0.0, 1.0 - (fr * fr) * 0.92))
        for sec in sections:
            z = sec["eave_z"] + (sec["crest_z"] - sec["eave_z"]) * (dome ** 0.86) + 1.0
            pts.append((sec["cx"], sec["cy"] + fr * sec["hw"], z))
        add_sweeping_arch_ribbon(bm, pts, width=3.8 if fr == 0.0 else 2.5, depth=1.7, mat_idx=m["ZPPP_RibbonGold"])

    # Central S1 Atrium skylight strip along roof ridge
    for sx in range(-96, 97, 24):
        bulge = math.exp(-((sx / 128.0) ** 2))
        cy = 1682.0 - 14.0 * bulge + 5.0 * math.sin(sx / 190.0)
        cz = 25.0 + 9.5 * bulge + 0.2
        add_box(bm, (sx, cy, cz), (14.0, 12.0, 1.2), mat_idx=m["ZPPP_DarkBronze"])
        add_box(bm, (sx, cy, cz + 0.65), (11.6, 9.6, 0.3), mat_idx=m["ZPPP_SkylightGlass"])

    # 34 Jet Bridges along North (+Y) and South (-Y) faces of S1
    def _s1_face(x, side):
        bulge = math.exp(-((x / 128.0) ** 2))
        cy = 1682.0 - 14.0 * bulge + 5.0 * math.sin(x / 190.0)
        hw = 21.5 + 15.5 * bulge
        return x, cy + side * (hw - 3.0)

    # 18 North-facing gates across X in [-475, +475]
    for k in range(18):
        gx = -475.0 + 950.0 * (k / 17.0)
        rx, ry = _s1_face(gx, +1.0)
        add_jetbridge(
            bm, (rx, ry), (0.0, 1.0), length=34.0,
            mat_body=m["ZPPP_WhiteCladding"], mat_glass=m["ZPPP_CurtainGlass"],
            mat_dark=m["ZPPP_DarkBronze"], mat_conc=m["ZPPP_Concrete"],
        )

    # 16 South-facing gates across X in [-465, +465] (skipping central APM core bulge slightly)
    south_xs = [-465.0 + 365.0 * (k / 7.0) for k in range(8)] + [100.0 + 365.0 * (k / 7.0) for k in range(8)]
    for gx in south_xs:
        rx, ry = _s1_face(gx, -1.0)
        add_jetbridge(
            bm, (rx, ry), (0.0, -1.0), length=34.0,
            mat_body=m["ZPPP_WhiteCladding"], mat_glass=m["ZPPP_CurtainGlass"],
            mat_dark=m["ZPPP_DarkBronze"], mat_conc=m["ZPPP_Concrete"],
        )


def _build_main_atc_tower(bm, m):
    """Iconic 99.5 m Kunming Changshui Main ATC Control Tower & Operations Base Complex,
    calibrated on the exact T1/ATC/S1 symmetry spine at (X = +12, Y = +1125)."""
    tx, ty = 12.0, 1125.0

    # 1. ATC Operations Base Complex (centered cleanly on X = 0, Y in [+995, +1155])
    add_box(bm, (0.0, 1075.0, 6.5), (108.0, 148.0, 14.0), mat_idx=m["ZPPP_WhiteCladding"])
    add_box(bm, (0.0, 1075.0, 7.0), (110.0, 134.0, 7.5), mat_idx=m["ZPPP_CurtainGlass"])
    add_box(bm, (0.0, 1075.0, 13.8), (112.0, 152.0, 1.0), mat_idx=m["ZPPP_Concrete"])
    # Secondary radar/ops wing
    add_box(bm, (6.0, 1025.0, 14.5), (72.0, 56.0, 16.0), mat_idx=m["ZPPP_WhiteCladding"])
    add_box(bm, (6.0, 1025.0, 15.0), (73.5, 48.0, 9.5), mat_idx=m["ZPPP_CurtainGlass"])

    # 2. Sculpted Fluted Lotus-Chalice Shaft (99.5 m tall!)
    # Multi-tier tapered architectural profile with vertical bronze-gold accent fins
    tiers = [
        (-1.0, 18.0, 13.5, 9.2, m["ZPPP_WhiteCladding"]),
        (18.0, 56.0, 9.2, 6.4, m["ZPPP_WhiteCladding"]),
        (56.0, 74.0, 6.4, 8.6, m["ZPPP_WhiteCladding"]),
        (74.0, 81.5, 8.6, 12.6, m["ZPPP_GoldenRoof"]),  # Dramatic flaring golden-champagne calyx collar
    ]
    for z0, z1, r0, r1, mat_i in tiers:
        add_cylinder(bm, (tx, ty, z0), (tx, ty, z1), r0, r1, segs=16, mat_idx=mat_i)

    # 8 Vertical bronze-gold sculptural ribs running up the tapered shaft
    for k in range(8):
        ang = 2.0 * math.pi * k / 8.0
        ca, sa = math.cos(ang), math.sin(ang)
        add_cylinder(
            bm,
            (tx + ca * 11.2, ty + sa * 11.2, 12.0),
            (tx + ca * 7.2, ty + sa * 7.2, 74.0),
            0.75, 0.55, segs=6, mat_idx=m["ZPPP_RibbonGold"],
        )

    # 3. Sub-cab Equipment & Warm Observation Ring (Z = 81.5 .. 85.0 m)
    add_cylinder(bm, (tx, ty, 81.5), (tx, ty, 84.8), 12.8, 12.2, segs=16, mat_idx=m["ZPPP_DarkBronze"])
    add_cylinder(bm, (tx, ty, 84.6), (tx, ty, 85.4), 12.5, 12.5, segs=16, mat_idx=m["ZPPP_WarmLight"])

    # 4. 360-deg Outward-Sloped Panoramic Glass Control Cab (Z = 85.4 .. 92.5 m)
    add_cylinder(bm, (tx, ty, 85.4), (tx, ty, 92.4), 11.6, 13.8, segs=16, mat_idx=m["ZPPP_CurtainGlass"])
    # Exterior catwalk balcony ring
    add_cylinder(bm, (tx, ty, 85.0), (tx, ty, 85.6), 14.4, 14.4, segs=16, mat_idx=m["ZPPP_WhiteCladding"])

    # 5. Sweeping Cantilevered Golden Disc Roof + Radome + Aviation Beacon (Z = 92.4 .. 101 m)
    add_cylinder(bm, (tx, ty, 92.4), (tx, ty, 94.8), 15.8, 13.5, segs=16, mat_idx=m["ZPPP_GoldenRoof"])
    add_cylinder(bm, (tx, ty, 94.8), (tx, ty, 96.4), 13.5, 5.5, segs=16, mat_idx=m["ZPPP_WhiteCladding"])
    # SMR Surface Movement Radar dome & mast
    add_cylinder(bm, (tx, ty, 96.2), (tx, ty, 98.8), 2.8, 1.8, segs=12, mat_idx=m["ZPPP_WhiteCladding"])
    add_cylinder(bm, (tx, ty, 98.5), (tx, ty, 102.5), 0.35, 0.12, segs=6, mat_idx=m["ZPPP_DarkBronze"])
    add_cylinder(bm, (tx, ty, 102.2), (tx, ty, 103.5), 0.55, 0.55, segs=8, mat_idx=m["ZPPP_RedBeacon"])


def _build_ramp_tower_and_support(bm, m):
    """North Ramp Control Tower (between Main ATC & S1 at X=+25, Y=+1415),
    East Apron Operations Building, and West Airside Technical Block."""
    # 1. North Ramp Control Tower & Operations Hub (X=+22, Y=+1415)
    add_box(bm, (22.0, 1415.0, 5.5), (76.0, 86.0, 12.0), mat_idx=m["ZPPP_WhiteCladding"])
    add_box(bm, (22.0, 1415.0, 11.8), (78.0, 88.0, 0.8), mat_idx=m["ZPPP_Concrete"])
    rx, ry = 18.0, 1430.0
    add_cylinder(bm, (rx, ry, 10.0), (rx, ry, 31.0), 4.6, 3.8, segs=12, mat_idx=m["ZPPP_WhiteCladding"])
    add_cylinder(bm, (rx, ry, 31.0), (rx, ry, 36.5), 5.6, 6.8, segs=12, mat_idx=m["ZPPP_CurtainGlass"])
    add_cylinder(bm, (rx, ry, 36.5), (rx, ry, 38.2), 7.8, 5.2, segs=12, mat_idx=m["ZPPP_GoldenRoof"])
    add_cylinder(bm, (rx, ry, 38.2), (rx, ry, 40.5), 0.3, 0.3, segs=6, mat_idx=m["ZPPP_RedBeacon"])

    # 2. East Airside Fire / Apron Operations Building (clearly visible at X=+285, Y=+1340)
    add_box(bm, (285.0, 1340.0, 6.5), (68.0, 52.0, 14.0), mat_idx=m["ZPPP_WhiteCladding"])
    add_box(bm, (285.0, 1340.0, 13.8), (70.0, 54.0, 0.9), mat_idx=m["ZPPP_GoldenRoof"])

    # 3. West Airside Fire / Technical Station (clearly visible at X=-555, Y=+595)
    add_box(bm, (-555.0, 595.0, 6.0), (72.0, 62.0, 13.0), mat_idx=m["ZPPP_WhiteCladding"])
    add_box(bm, (-555.0, 595.0, 12.8), (74.0, 64.0, 0.9), mat_idx=m["ZPPP_DarkBronze"])

    # 4. North Cargo / Maintenance Hangars near north midfield edge (Y = +2260, flanking spine)
    for hx in (-340.0, 310.0):
        add_box(bm, (hx, 2260.0, 12.5), (128.0, 92.0, 26.0), mat_idx=m["ZPPP_WhiteCladding"])
        add_box(bm, (hx, 2260.0, 26.2), (132.0, 96.0, 1.8), mat_idx=m["ZPPP_GoldenRoof"])
        # Large sliding hangar doors facing apron (-Y)
        add_box(bm, (hx, 2213.6, 10.5), (104.0, 1.2, 20.0), mat_idx=m["ZPPP_DarkBronze"])


def build_kmg_s1_and_tower(mat_list, mat_idx, collection):
    bm = bmesh.new()
    _build_s1_satellite(bm, mat_idx)
    _build_main_atc_tower(bm, mat_idx)
    _build_ramp_tower_and_support(bm, mat_idx)
    return make_mesh_object("ZPPP_KMG_S1_Tower", bm, mat_list, collection)
