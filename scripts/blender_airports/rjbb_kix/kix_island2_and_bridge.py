"""86 m Kansai ATC Control Tower, South Cargo & JAL/ANA Hangars, Island 2 Terminal 2 (LCC)
& Solar Farm, and the iconic Sky Gate Bridge R double-deck steel truss bridge across Osaka Bay."""

import math
import bmesh
from geometry_utils import (
    make_mesh_object,
    add_box,
    add_cylinder,
    add_curved_road_ribbon,
)


def build_kix_tower_and_island2(mat_list, idx, col):
    bm = bmesh.new()

    m_roof = idx["KIX_AerofoilRoof"]
    m_glass = idx["KIX_CurtainGlass"]
    m_sky = idx["KIX_SkylightGlass"]
    m_white = idx["KIX_WhiteCladding"]
    m_steel = idx["KIX_SteelTruss"]
    m_conc = idx["KIX_Concrete"]
    m_road = idx["KIX_RoadAsphalt"]
    m_dark = idx["KIX_DarkMetal"]
    m_hangar = idx["KIX_HangarRoof"]
    m_solar = idx["KIX_SolarPanel"]
    m_warm = idx["KIX_WarmLight"]
    m_red = idx["KIX_RedBeacon"]
    m_bblue = idx["KIX_BridgeBlue"]

    # =========================================================================
    # 1. ICONIC 86m KANSAI ATC CONTROL TOWER (X = -255, Y = -490)
    # =========================================================================
    tx, ty = -255.0, -490.0
    # Technical administration base building
    add_box(bm, (tx, ty, 6.0), (54.0, 44.0, 12.0), mat_idx=m_white)
    add_box(bm, (tx, ty, 6.5), (56.0, 38.0, 6.0), mat_idx=m_glass)
    # Sculpted twin-flange aerodynamic silver-white shaft rising to Z = 72 m
    add_cylinder(bm, (tx, ty, 10.0), (tx, ty, 70.0), 8.2, 5.4, segs=16, mat_idx=m_white)
    add_box(bm, (tx, ty, 40.0), (14.5, 4.4, 58.0), mat_idx=m_roof)
    # Cantilevered equipment gallery collar
    add_cylinder(bm, (tx, ty, 69.0), (tx, ty, 73.0), 6.2, 11.4, segs=16, mat_idx=m_steel)
    # Panoramic 360-degree outward-slanted blue ATC cab (Z = 73 .. 81 m)
    add_cylinder(bm, (tx, ty, 73.0), (tx, ty, 80.5), 11.2, 13.8, segs=16, mat_idx=m_glass)
    add_cylinder(bm, (tx, ty, 74.0), (tx, ty, 76.2), 10.2, 11.2, segs=12, mat_idx=m_warm)
    # Overhanging metallic disc roof + ASR radar radome + red obstruction beacon (Z = 86 m)
    add_cylinder(bm, (tx, ty, 80.5), (tx, ty, 82.8), 15.2, 12.0, segs=16, mat_idx=m_roof)
    add_cylinder(bm, (tx, ty, 82.8), (tx, ty, 86.2), 3.6, 2.2, segs=12, mat_idx=m_white)
    add_cylinder(bm, (tx, ty, 86.2), (tx, ty, 89.0), 0.35, 0.2, segs=8, mat_idx=m_steel)
    add_cylinder(bm, (tx, ty, 89.0), (tx, ty, 90.4), 0.9, 0.9, segs=8, mat_idx=m_red)

    # =========================================================================
    # 2. ISLAND 1 SOUTH INTERNATIONAL CARGO COMPLEX & MAINTENANCE HANGARS
    # =========================================================================
    # 4 Massive International Cargo Warehouses (Y = -1480 .. -1080)
    for cy in (-1120.0, -1260.0, -1400.0):
        add_box(bm, (-85.0, cy, 8.5), (150.0, 96.0, 17.0), mat_idx=m_white)
        add_box(bm, (-85.0, cy, 17.8), (154.0, 100.0, 1.8), mat_idx=m_hangar)
        add_box(bm, (-10.0, cy, 4.5), (4.0, 88.0, 7.0), mat_idx=m_dark)

    # Twin Widebody Aircraft Maintenance Hangars (JAL / ANA, SW Island 1)
    for hy in (-1640.0, -1820.0):
        add_box(bm, (-120.0, hy, 14.0), (112.0, 132.0, 28.0), mat_idx=m_white)
        add_box(bm, (-120.0, hy, 29.5), (118.0, 138.0, 3.6), mat_idx=m_hangar)
        add_box(bm, (-64.0, hy, 11.5), (4.0, 114.0, 21.0), mat_idx=m_dark)

    # Aviation Fuel Farm (SW tip of Island 1)
    for fx in (-260.0, -210.0, -160.0):
        for fy in (-1980.0, -2035.0):
            add_cylinder(bm, (fx, fy, 0.0), (fx, fy, 15.0), 17.0, 17.0, segs=18, mat_idx=m_white)

    # =========================================================================
    # 3. ISLAND 2 — TERMINAL 2 (PEACH / LCC COMPLEX) & MEGA SOLAR FARM
    # =========================================================================
    # Terminal 2 Domestic & International Concourses (calibrated to Esri Z=14 on Island 2!)
    add_box(bm, (-710.0, -490.0, 7.5), (118.0, 240.0, 15.0), mat_idx=m_white)
    add_box(bm, (-710.0, -490.0, 16.0), (124.0, 248.0, 2.2), mat_idx=m_roof)
    add_box(bm, (-770.0, -490.0, 6.5), (4.0, 220.0, 9.0), mat_idx=m_glass)

    add_box(bm, (-700.0, -230.0, 8.0), (110.0, 210.0, 16.0), mat_idx=m_white)
    add_box(bm, (-700.0, -230.0, 16.8), (116.0, 218.0, 2.4), mat_idx=m_roof)
    add_box(bm, (-756.0, -230.0, 7.0), (4.0, 196.0, 10.0), mat_idx=m_glass)
    # T2 Covered Boarding Walkways
    for wy in (-560.0, -490.0, -420.0, -280.0, -210.0):
        add_box(bm, (-805.0, wy, 3.2), (72.0, 8.5, 4.4), mat_idx=m_white)

    # KIX Island 2 Megawatt Solar Power Farm (low-profile dark-blue PV rows visible in rjbb_t1_z16!)
    add_box(bm, (-640.0, 320.0, 0.45), (222.0, 362.0, 0.5), mat_idx=m_conc)
    add_box(bm, (-640.0, 320.0, 0.95), (216.0, 354.0, 0.7), mat_idx=m_solar, uv_scale=0.025)

    # =========================================================================
    # 4. ICONIC SKY GATE BRIDGE R (関西国際空港連絡橋 — Double-Deck Steel Truss Bridge!)
    #    Sweeps from Island 1 NE curve (X=+45, Y=+1270) SE across Osaka Bay (+X) toward Rinku Town!
    # =========================================================================
    # Road & Rail bridge spans 1,850 m out across Osaka Bay with iconic double-deck Warren steel trusses
    n_spans = 18
    bx0, by0 = 45.0, 1270.0
    span_len = 105.0
    b_angle = -0.14  # gentle SE alignment toward Rinku Town matching rjbb_z14!
    ca, sa = math.cos(b_angle), math.sin(b_angle)

    bridge_pts = []
    for i in range(n_spans + 1):
        s = i * span_len
        # Smooth maritime navigation clearance arch peaking at Z = 34 m over main ship channel
        t = i / n_spans
        deck_z = 15.0 + 19.0 * math.sin(t * math.pi)
        px = bx0 + ca * s
        py = by0 + sa * s
        bridge_pts.append((px, py, deck_z))

        # Massive twin marine concrete piers descending into Osaka Bay
        if i > 0:
            add_box(bm, (px, py, deck_z * 0.5 - 6.0), (8.5, 24.0, deck_z + 10.0), mat_idx=m_conc, rot_z=b_angle)
            # Pier waterline caisson base
            add_box(bm, (px, py, -1.5), (14.0, 30.0, 5.0), mat_idx=m_dark, rot_z=b_angle)

    # Upper 6-lane Expressway Deck (Z = deck_z)
    add_curved_road_ribbon(bm, bridge_pts, width=29.0, deck_thick=2.0, parapet_h=1.2, mat_road=m_road, mat_concrete=m_bblue, add_piers=False)

    # Lower Double-Track JR/Nankai Railway Truss Box Deck (7.5 m below upper highway deck!)
    for i in range(n_spans):
        p0 = bridge_pts[i]
        p1 = bridge_pts[i + 1]
        mx = (p0[0] + p1[0]) * 0.5
        my = (p0[1] + p1[1]) * 0.5
        mz = (p0[2] + p1[2]) * 0.5 - 5.2
        # Lower railway truss chord box + crisp side steel truss flanges
        add_box(bm, (mx, my, mz - 3.6), (span_len + 1.0, 17.5, 2.0), mat_idx=m_bblue, rot_z=b_angle)
        for side_y in (-8.5, 8.5):
            # Vertical truss struts along each span
            for frac in (0.18, 0.50, 0.82):
                sx = p0[0] + (p1[0] - p0[0]) * frac - sa * side_y
                sy = p0[1] + (p1[1] - p0[1]) * frac + ca * side_y
                sz = p0[2] + (p1[2] - p0[2]) * frac - 4.6
                add_box(bm, (sx, sy, sz), (2.0, 1.4, 8.0), mat_idx=m_bblue, rot_z=b_angle)

    return make_mesh_object("KIX_Tower_Island2_SkyGateBridge", bm, mat_list, col)
