"""Airside Concourses A, B, C, D and the iconic 87m DXB ATC Control Tower for OMDB."""

import math
import bmesh
from geometry_utils import (
    add_box,
    add_cylinder,
    add_dxb_wing_concourse,
    make_mesh_object,
)


def build_dxb_concourses(mats, collection):
    """Build Concourses A, B, C, D + B/C Junction Pavilion + 87m DXB ATC Tower.

    Returns (concourse_obj, gate_specs) where gate_specs drives dxb_jetbridges.py.
    """
    mat_names = [
        "TitaniumRoof",    # 0
        "ConcourseCRoof",  # 1
        "WhiteFascia",     # 2
        "GoldTrim",        # 3
        "EmiratesRed",     # 4
        "SkylightGlass",   # 5
        "CurtainGlass",    # 6
        "SteelWhite",      # 7
        "DarkAluminum",    # 8
        "Concrete",        # 9
        "WarmLight",       # 10
    ]
    mat_list = [mats[k] for k in mat_names]
    M = {k: i for i, k in enumerate(mat_names)}

    bm = bmesh.new()

    # =========================================================================
    # 1. CONCOURSE B (Terminal 3 Emirates Main 960m Wing-Profile Spine)
    #    X = -670..+290, Blender Y = -320 (Three.js Z = +320), W = 92m, H = 44m
    # =========================================================================
    add_dxb_wing_concourse(
        bm,
        x_start=-670.0,
        x_end=290.0,
        y_center=-320.0,
        width=92.0,
        eave_h=26.5,
        crown_h=44.5,
        mat_roof=M["TitaniumRoof"],
        mat_skylight=M["SkylightGlass"],
        mat_glass=M["CurtainGlass"],
        mat_fascia=M["WhiteFascia"],
        mat_concrete=M["Concrete"],
        mat_gold=M["GoldTrim"],
        taper_west=False,
        taper_east=True,
        rib_step=32.0,
        skylight_half_frac=0.15,
    )

    # Central Emirates Hotel & First-Class Atrium Curved Barrel Skylight crowning Concourse B center (X=-250..-90)
    add_cylinder(bm, (-255.0, -320.0, 41.2), (-85.0, -320.0, 41.2), 11.2, 11.2, segs=12, mat_idx=M["SkylightGlass"])
    for rx in range(-250, -80, 28):
        add_cylinder(bm, (rx - 0.6, -320.0, 41.2), (rx + 0.6, -320.0, 41.2), 11.7, 11.7, segs=12, mat_idx=M["WhiteFascia"])
    # Subtle warm architectural light strip along Concourse B eaves
    for sy in (-320.0 - 49.0, -320.0 + 49.0):
        add_box(bm, (-205.0, sy, 25.0), (830.0, 0.9, 0.8), mat_idx=M["WarmLight"])

    # =========================================================================
    # 2. CONCOURSE C (845m Streamlined Silver Barrel-Vault Concourse West of B)
    #    X = -1515..-670, Blender Y = -320, W = 76m, H = 34m
    # =========================================================================
    add_dxb_wing_concourse(
        bm,
        x_start=-1515.0,
        x_end=-670.0,
        y_center=-320.0,
        width=76.0,
        eave_h=20.5,
        crown_h=34.0,
        mat_roof=M["ConcourseCRoof"],
        mat_skylight=M["SkylightGlass"],
        mat_glass=M["CurtainGlass"],
        mat_fascia=M["WhiteFascia"],
        mat_concrete=M["Concrete"],
        mat_gold=M["GoldTrim"],
        taper_west=True,
        taper_east=False,
        rib_step=34.0,
        skylight_half_frac=0.18,
    )

    # =========================================================================
    # 3. CONCOURSE B / C JUNCTION PAVILION & ICONIC 87m DXB ATC CONTROL TOWER
    #    Situated right on the North shoulder of the B/C junction (X=-648, Y=-244)
    # =========================================================================
    # White sculpted junction hall linking Concourse B, Concourse C & Tower podium
    add_box(bm, (-662.0, -280.0, 14.0), (86.0, 72.0, 31.0), mat_idx=M["CurtainGlass"], uv_scale=0.04)
    add_box(bm, (-662.0, -280.0, 30.2), (94.0, 80.0, 2.6), mat_idx=M["WhiteFascia"])
    add_box(bm, (-662.0, -280.0, 31.8), (64.0, 44.0, 2.2), mat_idx=M["SkylightGlass"])

    # 87m DXB Air Traffic Control Tower (X=-645, Y=-236)
    tx, ty = -645.0, -236.0
    # Stepped circular podium & technical operations base
    add_cylinder(bm, (tx, ty, -1.5), (tx, ty, 12.0), 19.5, 16.5, segs=18, mat_idx=M["Concrete"])
    add_cylinder(bm, (tx, ty, 12.0), (tx, ty, 16.5), 16.5, 15.2, segs=18, mat_idx=M["CurtainGlass"])
    add_cylinder(bm, (tx, ty, 16.5), (tx, ty, 18.2), 16.2, 16.2, segs=18, mat_idx=M["WhiteFascia"])
    # Sculpted tapered bright-white concrete tower shaft up to 69m
    add_cylinder(bm, (tx, ty, 18.0), (tx, ty, 69.0), 9.4, 7.6, segs=20, mat_idx=M["WhiteFascia"])
    # Iconic vertical glass elevator & staircase fin on South face of shaft
    add_box(bm, (tx, ty - 8.2, 43.5), (3.8, 3.2, 51.0), mat_idx=M["CurtainGlass"])
    # Flared multi-tier technical & radar collar (69m -> 75.5m)
    add_cylinder(bm, (tx, ty, 68.5), (tx, ty, 73.5), 7.8, 13.8, segs=20, mat_idx=M["WhiteFascia"])
    add_cylinder(bm, (tx, ty, 73.5), (tx, ty, 75.6), 14.5, 14.5, segs=20, mat_idx=M["DarkAluminum"])
    # Panoramic outward-slanted dark-sapphire 360-degree ATC control cab (75.6m -> 82.8m)
    add_cylinder(bm, (tx, ty, 75.5), (tx, ty, 82.8), 11.4, 14.2, segs=20, mat_idx=M["CurtainGlass"])
    # Glowing interior ring inside cab top rim
    add_cylinder(bm, (tx, ty, 82.2), (tx, ty, 83.1), 13.8, 14.2, segs=20, mat_idx=M["WarmLight"])
    # Iconic overhanging sculpted white saucer roof (82.8m -> 86.2m)
    add_cylinder(bm, (tx, ty, 82.8), (tx, ty, 85.2), 16.4, 15.0, segs=20, mat_idx=M["WhiteFascia"])
    add_cylinder(bm, (tx, ty, 85.2), (tx, ty, 87.2), 10.5, 6.2, segs=16, mat_idx=M["TitaniumRoof"])
    # Twin rooftop SMR radome dome + comms mast
    add_cylinder(bm, (tx + 3.2, ty, 86.5), (tx + 3.2, ty, 91.5), 2.4, 1.4, segs=10, mat_idx=M["WhiteFascia"])
    add_cylinder(bm, (tx - 3.5, ty, 86.5), (tx - 3.5, ty, 96.0), 0.35, 0.12, segs=6, mat_idx=M["DarkAluminum"])
    add_box(bm, (tx - 3.5, ty, 96.3), (1.1, 1.1, 1.1), mat_idx=M["EmiratesRed"])

    # =========================================================================
    # 4. CONCOURSE A (Dedicated 660m Airbus A380 Satellite Concourse — East)
    #    X = +680..+1340, Blender Y = -270 (Three.js Z = +270), W = 98m, H = 43m
    # =========================================================================
    add_dxb_wing_concourse(
        bm,
        x_start=680.0,
        x_end=1340.0,
        y_center=-270.0,
        width=98.0,
        eave_h=27.0,
        crown_h=43.5,
        mat_roof=M["TitaniumRoof"],
        mat_skylight=M["SkylightGlass"],
        mat_glass=M["CurtainGlass"],
        mat_fascia=M["WhiteFascia"],
        mat_concrete=M["Concrete"],
        mat_gold=M["GoldTrim"],
        taper_west=True,
        taper_east=True,
        rib_step=30.0,
        skylight_half_frac=0.16,
    )
    # Warm eave light ribbons on Concourse A
    for sy in (-270.0 - 52.0, -270.0 + 52.0):
        add_box(bm, (1010.0, sy, 25.5), (540.0, 0.9, 0.8), mat_idx=M["WarmLight"])

    # =========================================================================
    # 5. CONCOURSE D (Terminal 1 Modern International Satellite Concourse — West)
    #    X = -2625..-1905 (720m), Blender Y = -340, W = 106m, H = 29m
    #    Features twin broad white-silver boarding wings around central atrium lightwell!
    # =========================================================================
    # West wing (-2625..-2350) & East wing (-2180..-1905)
    for wx0, wx1 in ((-2625.0, -2345.0), (-2185.0, -1905.0)):
        cx = 0.5 * (wx0 + wx1)
        wlen = wx1 - wx0
        add_box(bm, (cx, -340.0, 10.5), (wlen - 6.0, 96.0, 24.0), mat_idx=M["CurtainGlass"], uv_scale=0.04)
        add_box(bm, (cx, -340.0, -0.2), (wlen - 4.0, 98.0, 2.6), mat_idx=M["Concrete"])
        # Sculpted double-tier overhanging white-silver roof canopy
        add_box(bm, (cx, -340.0, 23.8), (wlen + 10.0, 108.0, 2.8), mat_idx=M["WhiteFascia"])
        add_box(bm, (cx, -340.0, 26.4), (wlen - 14.0, 82.0, 2.6), mat_idx=M["ConcourseCRoof"], uv_scale=0.03)
        add_box(bm, (cx, -340.0, 28.1), (wlen - 36.0, 22.0, 1.4), mat_idx=M["SkylightGlass"], uv_scale=0.05)

    # Central Open-Plan Atrium & North/South Connecting Bars around Central Courtyard (-2350..-2180)
    for sy in (-340.0 - 38.0, -340.0 + 38.0):
        add_box(bm, (-2265.0, sy, 10.5), (170.0, 26.0, 24.0), mat_idx=M["CurtainGlass"], uv_scale=0.04)
        add_box(bm, (-2265.0, sy, 23.8), (176.0, 32.0, 2.8), mat_idx=M["WhiteFascia"])
    # Central glazed skylight hub bridging courtyard
    add_box(bm, (-2265.0, -340.0, 13.5), (110.0, 48.0, 26.0), mat_idx=M["CurtainGlass"], uv_scale=0.04)
    add_box(bm, (-2265.0, -340.0, 27.6), (122.0, 56.0, 2.6), mat_idx=M["SkylightGlass"], uv_scale=0.05)
    add_box(bm, (-2265.0, -340.0, 29.2), (126.0, 58.0, 1.0), mat_idx=M["GoldTrim"])

    # Elevated Automated People Mover (APM) Dual-Track Concrete & Glass Guideway linking Concourse D to Terminal 1!
    # Runs south-southeast from Concourse D (-2140, -390) across apron to Terminal 1 (-1560, -685)
    apm_pts = [
        (-2140.0, -390.0),
        (-2020.0, -510.0),
        (-1820.0, -620.0),
        (-1560.0, -695.0),
    ]
    for i in range(len(apm_pts) - 1):
        x0, y0 = apm_pts[i]
        x1, y1 = apm_pts[i + 1]
        dx, dy = x1 - x0, y1 - y0
        seg_len = math.hypot(dx, dy)
        ang = math.atan2(dy, dx)
        mx, my = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
        # Concrete guideway beam + glass transit tube at Z=13.5m (high enough for service roads below)
        add_box(bm, (mx, my, 12.2), (seg_len + 4.0, 11.5, 2.2), mat_idx=M["Concrete"], rot_z=ang)
        add_box(bm, (mx, my, 15.8), (seg_len + 2.0, 9.6, 5.2), mat_idx=M["CurtainGlass"], rot_z=ang)
        add_box(bm, (mx, my, 18.8), (seg_len + 4.0, 11.2, 1.1), mat_idx=M["WhiteFascia"], rot_z=ang)
        # Support piers every ~55m
        n_p = max(2, int(seg_len / 55.0))
        for k in range(1, n_p):
            t = k / n_p
            px, py = x0 + dx * t, y0 + dy * t
            add_cylinder(bm, (px, py, -1.5), (px, py, 11.5), 1.6, 1.35, segs=8, mat_idx=M["Concrete"])

    obj = make_mesh_object("DXB_Concourses_And_Tower", bm, mat_list, collection)

    # Gate descriptors for dxb_jetbridges.py: (x, y_wall, dir_x, dir_y, is_a380_double_deck)
    gate_specs = []
    # Concourse A: 9 North + 9 South + 2 Nose = 20 dedicated A380 double-deck contact gates!
    for i in range(9):
        gx = 760.0 + i * 62.5
        gate_specs.append((gx, -270.0 + 44.0, 0.0, 1.0, True))
        gate_specs.append((gx, -270.0 - 44.0, 0.0, -1.0, True))
    gate_specs.append((692.0, -270.0 + 26.0, -0.78, 0.62, True))
    gate_specs.append((1328.0, -270.0 + 26.0, 0.78, 0.62, True))

    # Concourse B: 13 North + 12 South + 2 East Nose = 27 widebody / A380 gates!
    for i in range(13):
        gx = -585.0 + i * 66.0
        gate_specs.append((gx, -320.0 + 42.0, 0.0, 1.0, i % 2 == 0))
    for i in range(12):
        gx = -575.0 + i * 71.0
        gate_specs.append((gx, -320.0 - 42.0, 0.0, -1.0, i % 2 == 0))
    gate_specs.append((276.0, -320.0 + 22.0, 0.80, 0.60, False))
    gate_specs.append((276.0, -320.0 - 22.0, 0.80, -0.60, False))

    # Concourse C: 10 North + 9 South + 1 West Nose = 20 widebody gates!
    for i in range(10):
        gx = -1425.0 + i * 74.0
        gate_specs.append((gx, -320.0 + 35.0, 0.0, 1.0, False))
    for i in range(9):
        gx = -1410.0 + i * 79.0
        gate_specs.append((gx, -320.0 - 35.0, 0.0, -1.0, False))
    gate_specs.append((-1504.0, -320.0 + 18.0, -0.82, 0.57, False))

    # Concourse D: 9 North + 8 South = 17 international contact gates!
    for i in range(9):
        gx = -2580.0 + i * 79.0
        gate_specs.append((gx, -340.0 + 47.0, 0.0, 1.0, i in (2, 6)))
    for i in range(8):
        gx = -2555.0 + i * 86.0
        gate_specs.append((gx, -340.0 - 47.0, 0.0, -1.0, False))

    return obj, gate_specs
