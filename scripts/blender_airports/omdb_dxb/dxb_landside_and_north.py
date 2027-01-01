"""Landside Terminal 3 (with sweeping oval viaduct & shaded car park), Terminal 1,
North Terminal 2 (flydubai), and Emirates Engineering 8-Bay Mega Hangars for OMDB/DXB."""

import math
import bmesh
from geometry_utils import (
    add_box,
    add_cylinder,
    add_curved_road_ribbon,
    make_mesh_object,
)


def _add_date_palm(bm, x, y, z_base, height, mat_trunk, mat_fronds):
    """Add a stylized low-poly Dubai desert date palm for landside oasis accents."""
    add_cylinder(bm, (x, y, z_base - 0.5), (x, y, z_base + height), 0.42, 0.28, segs=6, mat_idx=mat_trunk)
    # 6 radiating palm crown fronds
    for k in range(6):
        ang = k * math.pi / 3.0
        fx = x + math.cos(ang) * 2.4
        fy = y + math.sin(ang) * 2.4
        add_box(bm, (fx, fy, z_base + height + 0.5), (4.8, 1.3, 0.65), mat_idx=mat_fronds, rot_z=ang)


def build_dxb_landside_and_north(mats, collection):
    """Build Terminal 3 landside departure complex, Terminal 1, Terminal 2 & Emirates Hangars."""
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
        "ViaductRoad",     # 10
        "ParkingDeck",     # 11
        "HangarWall",      # 12
        "PalmFoliage",     # 13
        "WarmLight",       # 14
    ]
    mat_list = [mats[k] for k in mat_names]
    M = {k: i for i, k in enumerate(mat_names)}

    bm = bmesh.new()

    # =========================================================================
    # 1. TERMINAL 3 MAIN LANDSIDE DEPARTURE / ARRIVALS FORECOURT (South of Concourse B)
    #    X = -460..+180 (640m), Blender Y = -650..-900 (Three.js Z = +650..+900)
    # =========================================================================
    # Iconic sweeping curved glass-and-silver Terminal 3 entrance hall
    add_box(bm, (-140.0, -672.0, 12.0), (590.0, 62.0, 27.0), mat_idx=M["CurtainGlass"], uv_scale=0.04)
    add_box(bm, (-140.0, -672.0, -0.2), (594.0, 66.0, 2.6), mat_idx=M["Concrete"])

    # Sweeping scalloped wing-like overhanging silver roof & Emirates red/gold fascia band!
    add_box(bm, (-140.0, -682.0, 27.2), (628.0, 96.0, 3.4), mat_idx=M["TitaniumRoof"], uv_scale=0.03)
    add_box(bm, (-140.0, -730.0, 26.2), (630.0, 2.8, 2.2), mat_idx=M["WhiteFascia"])
    add_box(bm, (-140.0, -730.8, 27.9), (420.0, 1.4, 1.3), mat_idx=M["EmiratesRed"])
    add_box(bm, (-140.0, -730.8, 24.8), (626.0, 1.4, 1.1), mat_idx=M["GoldTrim"])
    add_box(bm, (-140.0, -728.0, 24.0), (580.0, 1.2, 0.8), mat_idx=M["WarmLight"])

    # 7 sculptural curved skylight canopies & V-columns along Terminal 3 departure curbside
    for i in range(7):
        cx = -410.0 + i * 90.0
        add_box(bm, (cx, -714.0, 29.8), (68.0, 36.0, 2.2), mat_idx=M["SkylightGlass"], uv_scale=0.05)
        add_box(bm, (cx, -714.0, 31.2), (72.0, 38.0, 0.9), mat_idx=M["WhiteFascia"])
        # Twin angled white steel V-columns supporting forecourt canopy
        add_cylinder(bm, (cx - 14.0, -724.0, -1.0), (cx - 8.0, -722.0, 25.5), 1.0, 0.85, segs=8, mat_idx=M["SteelWhite"])
        add_cylinder(bm, (cx + 14.0, -724.0, -1.0), (cx + 8.0, -722.0, 25.5), 1.0, 0.85, segs=8, mat_idx=M["SteelWhite"])

    # Terminal 3 Elevated Departure Viaduct & Sweeping Oval Airport Road Loop!
    # Upper departure ramp sweeping from West (-760) past T3 Curbside (-742) to East (+460)
    upper_pts = []
    for k in range(29):
        t = k / 28.0
        x = -760.0 + 1220.0 * t
        # Gentle inward sweep towards T3 curbside at Y=-742
        edge_bend = max(0.0, (abs(x + 140.0) - 300.0) / 320.0)
        y = -742.0 - 75.0 * (edge_bend ** 1.7)
        z = 9.5 * max(0.0, 1.0 - (edge_bend ** 1.5)) + 0.6
        upper_pts.append((x, y, z))
    add_curved_road_ribbon(
        bm,
        upper_pts,
        width=24.0,
        deck_thick=1.6,
        parapet_h=1.1,
        mat_road=M["ViaductRoad"],
        mat_concrete=M["Concrete"],
        add_piers=True,
        pier_step=3,
    )

    # Sweeping South Oval Return Loop seamlessly merging into the main T3 Elevated Viaduct at both ends!
    south_loop = []
    for k in range(29):
        ang = math.pi * (k / 28.0)  # 0 -> pi (East merge -> South arc -> West merge)
        x = -140.0 + 440.0 * math.cos(ang)
        # Merge right onto upper_pts at East (x=+300, y=-754, z=7.8) and West (x=-580, y=-754, z=7.8)
        y = -754.0 - 148.0 * math.sin(ang)
        z = 7.6 - 5.2 * (math.sin(ang) ** 0.75)
        south_loop.append((x, y, z))
    add_curved_road_ribbon(
        bm,
        south_loop,
        width=20.0,
        deck_thick=1.4,
        parapet_h=1.0,
        mat_road=M["ViaductRoad"],
        mat_concrete=M["Concrete"],
        add_piers=True,
        pier_step=3,
    )

    # Terminal 3 Shaded Multi-Storey Car Park nested inside the Oval Loop (X=-410..+130, Y=-825)
    add_box(bm, (-140.0, -826.0, 6.2), (490.0, 96.0, 15.4), mat_idx=M["Concrete"], uv_scale=0.04)
    add_box(bm, (-140.0, -826.0, 14.2), (484.0, 90.0, 0.8), mat_idx=M["ParkingDeck"], uv_scale=0.025)
    # Iconic Dubai solar shade sails spanning over the rooftop parking bays
    for i in range(6):
        px = -345.0 + i * 82.0
        add_box(bm, (px, -826.0, 17.5), (68.0, 78.0, 0.7), mat_idx=M["WhiteFascia"])
        for sy in (-860.0, -792.0):
            add_cylinder(bm, (px, sy, 14.0), (px, sy, 17.6), 0.55, 0.45, segs=6, mat_idx=M["SteelWhite"])

    # Dubai Metro Red Line Elevated Airport Station (silver aerodynamic shell cleanly south of the oval loop!)
    add_box(bm, (-140.0, -942.0, 11.5), (165.0, 26.0, 11.0), mat_idx=M["CurtainGlass"], uv_scale=0.05)
    add_box(bm, (-140.0, -942.0, 18.2), (178.0, 32.0, 3.2), mat_idx=M["TitaniumRoof"], uv_scale=0.04)
    add_box(bm, (-140.0, -942.0, 19.9), (146.0, 12.0, 1.0), mat_idx=M["GoldTrim"])
    for mx in (-205.0, -140.0, -75.0):
        add_cylinder(bm, (mx, -942.0, -1.5), (mx, -942.0, 6.2), 2.2, 1.8, segs=8, mat_idx=M["Concrete"])
    # Glazed elevated pedestrian skybridge linking Dubai Metro Station over the South road loop to T3 Car Park!
    add_box(bm, (-140.0, -900.0, 12.2), (14.0, 58.0, 4.6), mat_idx=M["CurtainGlass"])
    add_box(bm, (-140.0, -900.0, 14.8), (16.0, 60.0, 0.9), mat_idx=M["WhiteFascia"])

    # Date Palm Oasis Grooves flanking the Terminal 3 Forecourt Oval
    for px in range(-450, 180, 46):
        _add_date_palm(bm, px, -764.0, 0.0, 8.5, M["Concrete"], M["PalmFoliage"])
        _add_date_palm(bm, px + 22.0, -888.0, 0.0, 9.2, M["Concrete"], M["PalmFoliage"])

    # =========================================================================
    # 2. TERMINAL 1 MAIN LANDSIDE HALL (South of Concourse C)
    #    X = -1560..-830 (730m), Blender Y = -720 (Three.js Z = +720)
    # =========================================================================
    add_box(bm, (-1195.0, -725.0, 10.0), (710.0, 84.0, 23.0), mat_idx=M["CurtainGlass"], uv_scale=0.04)
    add_box(bm, (-1195.0, -725.0, -0.2), (714.0, 88.0, 2.6), mat_idx=M["Concrete"])
    # Stepped bright-white & silver arched roof bays of Terminal 1
    add_box(bm, (-1195.0, -725.0, 22.8), (728.0, 96.0, 3.0), mat_idx=M["WhiteFascia"])
    for i in range(9):
        bx = -1515.0 + i * 80.0
        add_box(bm, (bx, -725.0, 25.5), (66.0, 74.0, 2.8), mat_idx=M["ConcourseCRoof"], uv_scale=0.03)
        add_box(bm, (bx, -725.0, 27.3), (48.0, 18.0, 1.4), mat_idx=M["SkylightGlass"])
    # Terminal 1 curbside canopy
    add_box(bm, (-1195.0, -782.0, 14.5), (680.0, 28.0, 1.6), mat_idx=M["WhiteFascia"])
    for cx in range(-1500, -870, 52):
        add_cylinder(bm, (cx, -792.0, -1.0), (cx, -792.0, 14.2), 0.75, 0.65, segs=6, mat_idx=M["SteelWhite"])

    # =========================================================================
    # 3. TERMINAL 2 (flydubai Hub — North Side of Runway 12L/30R)
    #    X = -1120..-420 (700m), Blender Y = +1125 (Three.js Z = -1125)
    # =========================================================================
    add_box(bm, (-770.0, 1130.0, 9.0), (640.0, 76.0, 21.0), mat_idx=M["CurtainGlass"], uv_scale=0.04)
    add_box(bm, (-770.0, 1130.0, -0.2), (644.0, 80.0, 2.6), mat_idx=M["Concrete"])
    # Sweeping modern silver-and-blue roof wave over Terminal 2
    add_box(bm, (-770.0, 1130.0, 20.8), (664.0, 92.0, 2.8), mat_idx=M["TitaniumRoof"], uv_scale=0.03)
    add_box(bm, (-770.0, 1130.0, 23.0), (540.0, 32.0, 2.0), mat_idx=M["SkylightGlass"], uv_scale=0.05)
    add_box(bm, (-770.0, 1084.0, 20.2), (664.0, 1.8, 1.6), mat_idx=M["GoldTrim"])

    # =========================================================================
    # 4. EMIRATES ENGINEERING 8-BAY WIDEBODY MEGA-HANGARS (North-East Side)
    #    X = +720..+1450 (730m), Blender Y = +1145 (Three.js Z = -1145)
    #    Iconic arched white aerospace hangar bays clearly visible from 12L/30R!
    # =========================================================================
    for i in range(8):
        hx = 768.0 + i * 90.0
        # Massive A380-capable hangar box (82m wide x 106m deep x 32m tall)
        add_box(bm, (hx, 1152.0, 15.0), (82.0, 106.0, 33.0), mat_idx=M["HangarWall"], uv_scale=0.025)
        add_box(bm, (hx, 1152.0, -0.2), (84.0, 108.0, 2.6), mat_idx=M["Concrete"])
        # Iconic arched hangar roof vault + Emirates red/gold front pediment stripe
        add_box(bm, (hx, 1152.0, 33.2), (85.0, 112.0, 3.6), mat_idx=M["WhiteFascia"])
        add_box(bm, (hx, 1152.0, 36.2), (72.0, 106.0, 2.6), mat_idx=M["ConcourseCRoof"], uv_scale=0.03)
        add_box(bm, (hx, 1096.2, 32.2), (82.0, 1.2, 2.4), mat_idx=M["EmiratesRed"])
        add_box(bm, (hx, 1096.2, 30.2), (82.0, 1.2, 1.0), mat_idx=M["GoldTrim"])

    # Dubai Cargo Mega Terminal & Emirates Flight Catering (West-North apron edge X=-2300..-1750, Y=+1120)
    add_box(bm, (-2025.0, 1125.0, 11.0), (490.0, 96.0, 25.0), mat_idx=M["HangarWall"], uv_scale=0.03)
    add_box(bm, (-2025.0, 1125.0, 24.8), (502.0, 104.0, 2.8), mat_idx=M["WhiteFascia"])

    obj = make_mesh_object("DXB_Landside_And_North", bm, mat_list, collection)
    return obj
