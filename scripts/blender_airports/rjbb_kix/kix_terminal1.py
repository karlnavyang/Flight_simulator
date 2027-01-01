"""Renzo Piano's 1.7 km Silver Aerofoil Wing Terminal 1, Kansai Airport Station,
Aeroplaza / Hotel Nikko, Multi-Story Parking Decks P1-P4, and 41 Boarding Jet Bridges.

Coordinate Frame (Blender, Anchor 34.4347°N, 135.2442°E, heading 51.094°):
  +Y = NE along 06R->24L (T1 runs Y = -850 .. +850 m, total 1,700 m!)
  +X = SE airside facing Runway 06R/24L (at X = +637.6 m)
  -X = NW landside facing Aeroplaza, Station, Osaka Bay Channel & Island 2
"""

import math
import bmesh
from geometry_utils import (
    make_mesh_object,
    add_box,
    add_cylinder,
    add_aerofoil_loft,
    add_curved_road_ribbon,
)


def _wing_z_profile(u, max_h, land_h, air_h):
    """Authentic Renzo Piano asymmetric aerofoil wave curve (u in 0..1 from landside -X to airside +X).
    Rises dramatically on the landside canyon, crests around u=0.36, and sweeps cleanly toward the airside apron."""
    # Asymmetric NACA-like gentle wave curve
    arch = math.sin(math.pi * (u ** 0.78))
    base = land_h * (1.0 - u) + air_h * u
    return base + (max_h - base) * arch


def build_kix_terminal1(mat_list, idx, col):
    bm = bmesh.new()

    m_roof = idx["KIX_AerofoilRoof"]
    m_red = idx["KIX_CoralRedTrim"]
    m_glass = idx["KIX_CurtainGlass"]
    m_sky = idx["KIX_SkylightGlass"]
    m_white = idx["KIX_WhiteCladding"]
    m_steel = idx["KIX_SteelTruss"]
    m_conc = idx["KIX_Concrete"]
    m_road = idx["KIX_RoadAsphalt"]
    m_dark = idx["KIX_DarkMetal"]
    m_warm = idx["KIX_WarmLight"]

    # =========================================================================
    # 1. RENZO PIANO'S 1,700m CONTINUOUS AEROFOIL WING TERMINAL 1
    # =========================================================================
    # A. Main Terminal Building (Y = -155..+155 m, X = -68..+92 m, sweeping crest at Z = 38.5 m!)
    main_ys = [-155.0 + 310.0 * i / 12.0 for i in range(13)]
    main_sections = []
    for y in main_ys:
        # Subtle longitudinal dome swell at center (Y=0)
        swell = 1.0 + 0.06 * math.cos(math.pi * y / 310.0)
        sec = []
        for j in range(11):
            u = j / 10.0
            x = -72.0 + 170.0 * u
            z = _wing_z_profile(u, 38.5 * swell, 22.5, 19.5)
            sec.append((x, y, z))
        main_sections.append(sec)
    add_aerofoil_loft(bm, main_sections, thickness=2.8, mat_top=m_roof, mat_soffit=m_white, mat_fascia=m_steel)

    # Main Hall 4-story glass curtain wall core + concrete podium + iconic glowing departure canyon
    add_box(bm, (8.0, 0.0, 1.0), (146.0, 304.0, 4.0), mat_idx=m_conc)
    add_box(bm, (10.0, 0.0, 13.5), (138.0, 298.0, 22.0), mat_idx=m_glass, uv_scale=0.03)
    # Iconic bright coral-red/vermilion airside apron podium & boarding fascia visible in Esri satellite!
    add_box(bm, (84.0, 0.0, 6.2), (18.0, 302.0, 9.6), mat_idx=m_red)
    add_box(bm, (93.5, 0.0, 11.4), (4.0, 306.0, 1.8), mat_idx=m_white)
    # Glowing interior canyon skylight strip nestled smoothly along the crest
    add_box(bm, (-10.0, 0.0, 36.8), (12.0, 276.0, 1.4), mat_idx=m_sky)
    # Sculpted curved steel rib arches hugging the exact aerofoil profile (zero poking straight bars!)
    for y_rib in range(-140, 145, 28):
        swell = 1.0 + 0.06 * math.cos(math.pi * y_rib / 310.0)
        for j in range(10):
            u0, u1 = j / 10.0, (j + 1) / 10.0
            x0, x1 = -72.0 + 170.0 * u0, -72.0 + 170.0 * u1
            z0 = _wing_z_profile(u0, 38.5 * swell, 22.5, 19.5) + 0.35
            z1 = _wing_z_profile(u1, 38.5 * swell, 22.5, 19.5) + 0.35
            add_cylinder(bm, (x0, float(y_rib), z0), (x1, float(y_rib), z1), 0.55, 0.55, segs=6, mat_idx=m_steel, cap_ends=False)

    # B. North Wing (Y = +155 .. +855 m) & South Wing (Y = -855 .. -155 m) — 700 m each, 1.7 km total!
    for sign in (+1.0, -1.0):
        wing_sections = []
        n_seg = 16
        for i in range(n_seg + 1):
            t = i / n_seg  # 0 at Main Hall junction -> 1 at wingtip
            y = sign * (152.0 + 703.0 * t)
            # Wing tapers gracefully in chord & height like an airplane wing!
            x_land = 24.0 + 18.0 * (t ** 0.7)
            x_air = 92.0 - 12.0 * (t ** 0.85)
            h_crest = 24.5 - 7.5 * (t ** 0.8)
            h_land = 17.5 - 4.5 * t
            h_air = 15.5 - 4.0 * t
            sec = []
            for j in range(9):
                u = j / 8.0
                x = x_land + (x_air - x_land) * u
                z = _wing_z_profile(u, h_crest, h_land, h_air)
                sec.append((x, y, z))
            wing_sections.append(sec)
        add_aerofoil_loft(bm, wing_sections, thickness=1.9, mat_top=m_roof, mat_soffit=m_white, mat_fascia=m_steel)

        # Wing glass body + plinth + iconic coral-red airside apron trim ribbon along entire 700 m wing!
        y_mid = sign * (152.0 + 351.5)
        add_box(bm, (58.0, y_mid, 0.5), (46.0, 700.0, 3.0), mat_idx=m_conc)
        add_box(bm, (58.0, y_mid, 9.0), (42.0, 696.0, 14.5), mat_idx=m_glass, uv_scale=0.035)
        add_box(bm, (82.0, y_mid, 5.2), (10.0, 698.0, 7.6), mat_idx=m_red)
        # Automated Wing Shuttle people-mover glazed tube along landside spine
        add_box(bm, (32.0, y_mid, 10.5), (9.0, 690.0, 5.5), mat_idx=m_sky)
        # Sculpted rounded wingtip end station (North Gate 1 / South Gate 41)
        y_tip = sign * 858.0
        add_cylinder(bm, (60.0, y_tip, -1.0), (60.0, y_tip, 15.0), 21.0, 19.0, segs=14, mat_idx=m_glass)
        add_cylinder(bm, (60.0, y_tip, 15.0), (60.0, y_tip, 17.2), 23.0, 17.0, segs=14, mat_idx=m_roof)

        # 19 Boarding Jet Bridges along each 700 m wing (facing +X airside apron & 3 on tip/inner curve!)
        for k in range(19):
            gy = sign * (190.0 + k * 34.5)
            # Boarding rotunda + telescoping steel bridge + aircraft cab
            add_cylinder(bm, (88.0, gy, 0.0), (88.0, gy, 8.8), 3.2, 3.2, segs=8, mat_idx=m_white)
            add_box(bm, (105.0, gy, 7.2), (32.0, 3.6, 3.4), mat_idx=m_white)
            add_box(bm, (105.0, gy, 7.2), (24.0, 3.8, 1.6), mat_idx=m_glass)
            add_box(bm, (122.0, gy, 6.4), (5.4, 4.6, 4.0), mat_idx=m_dark)
            # Support bogie column
            add_cylinder(bm, (116.0, gy, 0.0), (116.0, gy, 5.4), 0.7, 0.6, segs=6, mat_idx=m_dark)

    # 3 Widebody International Gates right along Main Hall center apron
    for gy in (-70.0, 0.0, 70.0):
        add_cylinder(bm, (94.0, gy, 0.0), (94.0, gy, 9.2), 3.6, 3.6, segs=8, mat_idx=m_white)
        add_box(bm, (112.0, gy, 7.4), (34.0, 3.8, 3.6), mat_idx=m_white)
        add_box(bm, (130.0, gy, 6.6), (5.6, 4.8, 4.2), mat_idx=m_dark)

    # =========================================================================
    # 2. KANSAI AIRPORT RAILWAY STATION, AEROPLAZA, HOTEL NIKKO & PARKING P1-P4
    # =========================================================================
    # Kansai Airport JR/Nankai Railway Station (directly landside of Main Hall at X = -124)
    add_box(bm, (-124.0, 0.0, 6.5), (48.0, 290.0, 13.0), mat_idx=m_white)
    add_box(bm, (-124.0, 0.0, 13.8), (54.0, 298.0, 3.2), mat_idx=m_roof)
    add_box(bm, (-124.0, 0.0, 15.6), (18.0, 260.0, 1.4), mat_idx=m_sky)
    # 3 Elevated Glass Skybridges connecting Main Hall <-> Railway Station <-> Aeroplaza
    for sy in (-78.0, 0.0, 78.0):
        add_box(bm, (-86.0, sy, 12.5), (36.0, 18.0, 5.8), mat_idx=m_glass)
        add_box(bm, (-86.0, sy, 15.8), (38.0, 20.0, 1.2), mat_idx=m_white)
        add_box(bm, (-166.0, sy, 12.5), (38.0, 16.0, 5.4), mat_idx=m_glass)

    # Aeroplaza & Hotel Nikko Kansai Airport (X = -214, Y = -220..+190)
    add_box(bm, (-214.0, -15.0, 11.0), (66.0, 360.0, 22.0), mat_idx=m_white)
    add_box(bm, (-214.0, -15.0, 11.5), (68.0, 340.0, 14.0), mat_idx=m_glass, uv_scale=0.04)
    # Stepped Hotel Nikko 11-story iconic white slab tower rising to 46 m!
    add_box(bm, (-216.0, 45.0, 33.0), (42.0, 145.0, 24.0), mat_idx=m_white)
    add_box(bm, (-216.0, 45.0, 33.0), (44.0, 138.0, 18.0), mat_idx=m_glass, uv_scale=0.045)
    add_box(bm, (-216.0, 45.0, 46.2), (46.0, 150.0, 2.2), mat_idx=m_roof)
    # Warm glowing crown strip on Hotel Nikko
    add_box(bm, (-216.0, 45.0, 44.5), (44.5, 142.0, 1.0), mat_idx=m_warm)

    # Multi-Story Parking Garages P1/P2 (South) & P3/P4 (North) flanking Aeroplaza
    for py in (-285.0, 265.0):
        add_box(bm, (-148.0, py, 9.5), (96.0, 148.0, 19.0), mat_idx=m_conc)
        for fl in (4.0, 8.5, 13.0, 17.5):
            add_box(bm, (-148.0, py, fl), (98.0, 150.0, 1.1), mat_idx=m_white)

    # =========================================================================
    # 3. SMOOTH ELEVATED DEPARTURE VIADUCT & RAILWAY CORRIDOR MERGING SEAMLESSLY INTO SKY GATE BRIDGE R
    # =========================================================================
    dep_pts = [
        (-138.0, -470.0, 1.8),
        (-112.0, -370.0, 5.5),
        (-92.0, -270.0, 9.2),
        (-80.0, -170.0, 11.4),
        (-76.0, 0.0, 11.5),
        (-80.0, 170.0, 11.4),
        (-96.0, 350.0, 9.8),
        (-118.0, 550.0, 8.8),
        (-132.0, 770.0, 8.8),
        (-152.0, 960.0, 9.4),
        (-162.4, 1089.8, 10.0),
    ]
    # Smooth tangent-continuous arc transitioning from NNE (+Y) into Sky Gate Bridge R (angle -0.14 rad)
    arc_r = 182.0
    arc_cx = 45.0 - arc_r * math.sin(0.14)
    arc_cy = 1270.0 - arc_r * math.cos(0.14)
    for k in range(1, 13):
        t = k / 12.0
        ang = math.pi - t * (math.pi * 0.5 + 0.14)
        ax = arc_cx + arc_r * math.cos(ang)
        ay = arc_cy + arc_r * math.sin(ang)
        az = 10.0 + 5.0 * t
        dep_pts.append((ax, ay, az))
    add_curved_road_ribbon(bm, dep_pts, width=22.0, mat_road=m_road, mat_concrete=m_conc, add_piers=True, pier_step=2)

    return make_mesh_object("KIX_Terminal1_Complex", bm, mat_list, col)
