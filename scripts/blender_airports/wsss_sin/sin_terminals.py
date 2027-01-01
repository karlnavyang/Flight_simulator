"""Build Singapore Changi Terminals 1, 2, 3 (SOM butterfly-louver roof), Terminal 4,
Crowne Plaza Changi Hotel, and North SIA Engineering Widebody Hangars.
Calibrated 1:1 to Z=16 Esri satellite imagery (Anchor Jewel (0,0); +Y = 23.0 deg true).
"""

import bmesh
from geometry_utils import add_box, add_modern_pier, make_mesh_object


def build_sin_terminals(mats, m_idx, collection):
    bm = bmesh.new()
    mat_roof = m_idx["SIN_TerminalRoof"]
    mat_t3 = m_idx["SIN_T3LouverRoof"]
    mat_sky = m_idx["SIN_SkylightGlass"]
    mat_glass = m_idx["SIN_CurtainGlass"]
    mat_fascia = m_idx["SIN_WhiteFascia"]
    mat_conc = m_idx["SIN_Concrete"]
    mat_dark = m_idx["SIN_DarkTrim"]
    mat_warm = m_idx["SIN_WarmLight"]
    mat_hangar = m_idx["SIN_HangarRoof"]

    # =========================================================================
    # 1. TERMINAL 1 (North of Jewel — Main Hall + Mirror-Symmetric C & D Piers!)
    # =========================================================================
    # T1 Main Check-in Hall (X=-215..+215, Y=+118..+246)
    add_box(bm, (0.0, 182.0, 0.0), (432.0, 128.0, 3.0), mat_idx=mat_conc)
    add_box(bm, (0.0, 182.0, 13.5), (426.0, 122.0, 24.0), mat_idx=mat_glass, uv_scale=0.04)
    add_box(bm, (0.0, 182.0, 26.8), (442.0, 136.0, 2.8), mat_idx=mat_roof)
    add_box(bm, (0.0, 182.0, 28.5), (380.0, 26.0, 1.4), mat_idx=mat_sky)

    # T1 West C-Pier & Angled NW Finger + East D-Pier & Angled NE Finger
    for side in (-1.0, 1.0):
        # Straight North-South spine from Y=+115 up to Y=+500
        add_modern_pier(bm, (side * 190.0, 115.0), (side * 190.0, 505.0), 46.0, 18.5, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)
        # Iconic 32-deg angled outer finger to (+-325, +735)
        add_modern_pier(bm, (side * 190.0, 495.0), (side * 326.0, 738.0), 44.0, 18.0, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)

    # =========================================================================
    # 2. TERMINAL 3 (West of Airport Blvd — Iconic SOM Butterfly-Louver Roof!)
    # =========================================================================
    # Iconic SOM T3 Main Departure Hall (X=-276..-46, Y=-720..-384, flat cantilevered sun-louver roof!)
    add_box(bm, (-161.0, -552.0, 0.0), (232.0, 338.0, 3.0), mat_idx=mat_conc)
    add_box(bm, (-161.0, -552.0, 15.5), (222.0, 326.0, 28.0), mat_idx=mat_glass, uv_scale=0.04)
    # Iconic cantilevered overhanging SOM butterfly-louver ceiling plane + crisp 3D architectural skylight grid!
    add_box(bm, (-161.0, -552.0, 30.8), (254.0, 362.0, 2.6), mat_idx=mat_fascia)
    add_box(bm, (-161.0, -552.0, 32.4), (246.0, 354.0, 1.2), mat_idx=mat_t3, uv_scale=0.045)
    # Physical raised white structural roof beams & skylight bays so SOM T3's famous waffle grid pops from the air!
    for lx in range(-270, -45, 36):
        add_box(bm, (float(lx), -552.0, 33.4), (2.4, 352.0, 1.2), mat_idx=mat_fascia)
    for ly in range(-715, -380, 46):
        add_box(bm, (-161.0, float(ly), 33.4), (244.0, 2.4, 1.2), mat_idx=mat_fascia)
    for ly in range(-692, -395, 46):
        add_box(bm, (-161.0, float(ly), 33.1), (222.0, 14.0, 0.7), mat_idx=mat_sky)

    # T3 North Concourse Spine (B-Gates) & South Concourse Spine (A-Gates)
    add_modern_pier(bm, (-188.0, -390.0), (-188.0, 118.0), 46.0, 19.0, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)
    add_modern_pier(bm, (-188.0, -715.0), (-188.0, -1332.0), 46.0, 19.0, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)

    # T3 Iconic Angled West Fingers (NW finger near B-gates, SW finger near A-gates, South Hook Finger!)
    add_modern_pier(bm, (-192.0, -268.0), (-366.0, -384.0), 42.0, 18.0, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)
    add_modern_pier(bm, (-192.0, -792.0), (-366.0, -712.0), 42.0, 18.0, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)
    add_modern_pier(bm, (-188.0, -1322.0), (-318.0, -1448.0), 42.0, 18.0, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)

    # Crowne Plaza Changi Airport Hotel (sculpted tropical lattice hotel right between T3 & Jewel!)
    add_box(bm, (-104.0, -222.0, 16.5), (76.0, 132.0, 34.0), mat_idx=mat_glass, uv_scale=0.05)
    for zb in (8.0, 15.0, 22.0, 29.0):
        add_box(bm, (-104.0, -222.0, zb), (79.0, 135.0, 1.5), mat_idx=mat_fascia)
    add_box(bm, (-104.0, -222.0, 34.4), (80.0, 136.0, 2.0), mat_idx=mat_roof)
    add_box(bm, (-104.0, -222.0, 36.0), (42.0, 74.0, 1.6), mat_idx=mat_warm)

    # =========================================================================
    # 3. TERMINAL 2 (East of Airport Blvd — Full Spine + Iconic E & F Fingers!)
    # =========================================================================
    # T2 Main Departure Hall (X=+52..+228, Y=-940..-245)
    add_box(bm, (140.0, -592.0, 0.0), (178.0, 695.0, 3.0), mat_idx=mat_conc)
    add_box(bm, (140.0, -592.0, 14.0), (170.0, 686.0, 25.0), mat_idx=mat_glass, uv_scale=0.04)
    add_box(bm, (140.0, -592.0, 27.8), (186.0, 704.0, 2.8), mat_idx=mat_roof)
    add_box(bm, (140.0, -592.0, 29.6), (34.0, 640.0, 1.4), mat_idx=mat_sky)

    # T2 Full Airside Boarding Spine (Y=-1440..+118, X=+192)
    add_modern_pier(bm, (192.0, -1445.0), (192.0, 118.0), 46.0, 19.0, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)

    # T2 Iconic North-East E-Pier Finger & South-East F-Pier Finger!
    add_modern_pier(bm, (205.0, -395.0), (402.0, -395.0), 42.0, 18.2, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)
    add_modern_pier(bm, (395.0, -395.0), (594.0, -76.0), 42.0, 18.2, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)

    add_modern_pier(bm, (205.0, -695.0), (406.0, -695.0), 42.0, 18.2, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)
    add_modern_pier(bm, (398.0, -695.0), (598.0, -1012.0), 42.0, 18.2, mat_roof, mat_sky, mat_glass, mat_fascia, mat_conc)

    # =========================================================================
    # 4. TERMINAL 4 (South-Central Modern Petal-Skylight Terminal, Y=-2140..-2650)
    # =========================================================================
    add_box(bm, (325.0, -2395.0, 0.0), (166.0, 512.0, 3.0), mat_idx=mat_conc)
    add_box(bm, (325.0, -2395.0, 13.5), (158.0, 502.0, 24.0), mat_idx=mat_glass, uv_scale=0.04)
    add_box(bm, (325.0, -2395.0, 26.8), (176.0, 520.0, 2.6), mat_idx=mat_roof)
    # Signature T4 petal skylight skylights array down the roof
    for ky in range(-2600, -2170, 52):
        add_box(bm, (325.0, float(ky), 28.6), (112.0, 16.0, 1.4), mat_idx=mat_sky)

    # =========================================================================
    # 5. SIA ENGINEERING WIDEBODY HANGARS & CHANGI AIRFREIGHT CENTRE (North Zone)
    # =========================================================================
    for hy in (1480.0, 1690.0, 1900.0, 2110.0):
        add_box(bm, (150.0, hy, 14.5), (155.0, 132.0, 29.0), mat_idx=mat_conc, uv_scale=0.025)
        add_box(bm, (150.0, hy, 30.2), (162.0, 138.0, 3.2), mat_idx=mat_hangar)
        add_box(bm, (72.0, hy, 12.0), (2.5, 112.0, 24.0), mat_idx=mat_dark)

    return make_mesh_object("WSSS_Terminals_T1_T2_T3_T4", bm, mats, collection)
