"""Paris Charles de Gaulle (LFPG / CDG) — Complete 2.6 km Terminal 2 Mega-Complex:
  - T2A & T2C (South Crescent Halls) + T2A-2C Junction
  - T2B & T2D (North Crescent Halls) + T2B-2D Junction
  - Aéroport CDG 2 TGV/RER Wave-Arch Station + Ship-Hull Sheraton Hotel + 78m Central Tower
  - T2F (Paul Andreu's Twin Curved Glass Peninsula Piers F1 & F2)
  - T2E Hall K (South-East Curved Vault Check-in + 640m Widebody Pier)
  - T2E Hall L (Satellite S3 — 730m Curved Widebody Concourse + LISA People-Mover Bridge)
  - T2E Hall M (Satellite S4 — 740m Air France Flagship A380/A350 Hub)
  - T2G (East Regional Hop! Terminal)
  - Central T2 Elevated Expressway Spine + 100+ Widebody Contact Jet Bridges!
"""

import math
import bmesh
from geometry_utils import (
    make_mesh_object,
    add_box,
    add_cylinder,
    add_curved_hall_loft,
    add_jetbridge,
    add_curved_road_ribbon,
)


def _add_crescent_hall(bm, x0, x1, y_base, bow_y, hw, ez, cz, m_roof, m_glass, m_white, m_dark, gate_side=+1, n_gates=7):
    """Builds one of Paul Andreu's signature T2A/2B/2C/2D crescent-curved terminal halls + outer contact gates."""
    pts = []
    n_s = 12
    for i in range(n_s + 1):
        t = i / n_s
        x = x0 + (x1 - x0) * t
        y = y_base + bow_y * math.sin(t * math.pi)
        pts.append((x, y))
    add_curved_hall_loft(
        bm, pts,
        half_widths=[hw] * len(pts),
        eave_zs=[ez] * len(pts),
        crest_zs=[cz] * len(pts),
        wall_inset=4.0, mat_roof=m_roof, mat_glass=m_glass, mat_fascia=m_white,
    )
    # Contact boarding bridges along the outer convex apron edge
    for k in range(n_gates):
        t = (k + 0.8) / (n_gates + 0.6)
        x = x0 + (x1 - x0) * t
        y = y_base + bow_y * math.sin(t * math.pi) + gate_side * (hw - 2.0)
        rot = (math.pi * 0.5) if gate_side > 0 else (-math.pi * 0.5)
        add_jetbridge(bm, x, y, rot, length=28.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)


def build_cdg_t2_megacomplex(mat_list, idx, col):
    bm = bmesh.new()

    m_roof = idx["CDG_T2CurvedRoof"]
    m_glass = idx["CDG_CurtainGlass"]
    m_tube = idx["CDG_AcrylicTube"]
    m_white = idx["CDG_WhiteCladding"]
    m_conc = idx["CDG_WarmConcrete"]
    m_steel = idx["CDG_SteelFrame"]
    m_road = idx["CDG_RoadAsphalt"]
    m_dark = idx["CDG_DarkMetal"]
    m_warm = idx["CDG_WarmLight"]
    m_red = idx["CDG_RedBeacon"]

    # =========================================================================
    # 1. T2A, T2B, T2C & T2D — FOUR SWEEPING CRESCENT HALLS + JUNCTIONS (X = -860 .. -100)
    # =========================================================================
    # T2A (SW) & T2C (S-Mid) curving southward
    _add_crescent_hall(bm, -850.0, -490.0, -115.0, -68.0, 42.0, 14.5, 22.0, m_roof, m_glass, m_white, m_dark, gate_side=-1, n_gates=7)
    _add_crescent_hall(bm, -460.0, -105.0, -115.0, -68.0, 42.0, 14.5, 22.0, m_roof, m_glass, m_white, m_dark, gate_side=-1, n_gates=7)
    # T2A-2C Junction Building
    add_box(bm, (-475.0, -165.0, 8.5), (68.0, 92.0, 17.0), mat_idx=m_glass)
    add_box(bm, (-475.0, -165.0, 17.8), (74.0, 98.0, 2.2), mat_idx=m_roof)

    # T2B (NW) & T2D (N-Mid) curving northward
    _add_crescent_hall(bm, -850.0, -490.0, 75.0, +68.0, 42.0, 14.5, 22.0, m_roof, m_glass, m_white, m_dark, gate_side=+1, n_gates=7)
    _add_crescent_hall(bm, -460.0, -105.0, 75.0, +68.0, 42.0, 14.5, 22.0, m_roof, m_glass, m_white, m_dark, gate_side=+1, n_gates=7)
    # T2B-2D New Junction Building
    add_box(bm, (-475.0, 125.0, 9.0), (76.0, 96.0, 18.0), mat_idx=m_glass)
    add_box(bm, (-475.0, 125.0, 18.8), (82.0, 102.0, 2.4), mat_idx=m_roof)

    # =========================================================================
    # 2. AÉROPORT CDG 2 TGV / RER STATION + SHIP-HULL SHERATON HOTEL (X = -65 .. +65)
    # =========================================================================
    # Sweeping North-South Glass & Steel Wave-Arch TGV Station Hall (Y = -230 .. +210)
    tgv_pts = [(0.0, -230.0 + 440.0 * i / 10.0) for i in range(11)]
    add_curved_hall_loft(
        bm, tgv_pts,
        half_widths=[56.0] * 11,
        eave_zs=[17.0] * 11,
        crest_zs=[27.5] * 11,
        wall_inset=3.0, mat_roof=m_glass, mat_glass=m_glass, mat_fascia=m_steel,
    )
    # Iconic Curved Steel Wave-Arch Ribs hugging the TGV Station glass roof (zero overhang!)
    for ty in range(-210, 215, 35):
        for j in range(8):
            s0 = -1.0 + 2.0 * j / 8.0
            s1 = -1.0 + 2.0 * (j + 1) / 8.0
            z0 = 17.0 + 10.5 * (math.sqrt(max(0.0, 1.0 - s0 * s0 * 0.92)) ** 0.85) + 0.45
            z1 = 17.0 + 10.5 * (math.sqrt(max(0.0, 1.0 - s1 * s1 * 0.92)) ** 0.85) + 0.45
            add_cylinder(bm, (s0 * 56.0, float(ty), z0), (s1 * 56.0, float(ty), z1), 0.65, 0.65, segs=6, mat_idx=m_steel, cap_ends=False)

    # Iconic Ship-Hull Shaped Sheraton Paris Airport Hotel hovering directly over TGV tracks!
    sher_pts = [(0.0, -145.0 + 270.0 * i / 10.0) for i in range(11)]
    sher_hw = [16.0 + 14.0 * math.sin((i / 10.0) * math.pi) for i in range(11)]
    add_curved_hall_loft(
        bm, sher_pts,
        half_widths=sher_hw,
        eave_zs=[37.0] * 11,
        crest_zs=[41.5] * 11,
        wall_inset=2.0, mat_roof=m_white, mat_glass=m_glass, mat_fascia=m_white,
    )
    add_box(bm, (0.0, -10.0, 31.5), (36.0, 220.0, 12.0), mat_idx=m_glass)
    add_box(bm, (0.0, -10.0, 38.8), (38.0, 195.0, 1.2), mat_idx=m_warm)

    # Sculpted 78m Central T2 Control Tower (Tour Centrale, right beside TGV/T2E/2F spine!)
    tx, ty = 78.0, -15.0
    add_cylinder(bm, (tx, ty, 0.0), (tx, ty, 62.0), 6.2, 4.4, segs=16, mat_idx=m_white)
    add_cylinder(bm, (tx, ty, 61.0), (tx, ty, 65.5), 4.8, 10.8, segs=16, mat_idx=m_conc)
    add_cylinder(bm, (tx, ty, 65.5), (tx, ty, 72.5), 10.6, 13.0, segs=16, mat_idx=m_glass)
    add_cylinder(bm, (tx, ty, 66.5), (tx, ty, 68.5), 9.4, 10.4, segs=12, mat_idx=m_warm)
    add_cylinder(bm, (tx, ty, 72.5), (tx, ty, 75.0), 14.5, 11.2, segs=16, mat_idx=m_white)
    add_cylinder(bm, (tx, ty, 75.0), (tx, ty, 78.2), 3.0, 1.8, segs=12, mat_idx=m_white)
    add_cylinder(bm, (tx, ty, 78.2), (tx, ty, 80.5), 0.85, 0.85, segs=8, mat_idx=m_red)

    # =========================================================================
    # 3. T2F — PAUL ANDREU'S TWIN CURVED GLASS PENINSULA PIERS (F1 & F2, X = +160 .. +780, Y > 0)
    # =========================================================================
    # T2F Main Curved Departure Hall
    t2f_pts = [(160.0 + 620.0 * i / 12.0, 82.0 + 36.0 * math.sin(i / 12.0 * math.pi)) for i in range(13)]
    add_curved_hall_loft(
        bm, t2f_pts,
        half_widths=[46.0] * 13,
        eave_zs=[17.0] * 13,
        crest_zs=[28.5] * 13,
        wall_inset=4.0, mat_roof=m_roof, mat_glass=m_glass, mat_fascia=m_white,
    )
    # Twin Iconic Sculpted Peninsula Piers F1 (X=+320) & F2 (X=+620) projecting north into the apron!
    for px in (320.0, 620.0):
        pier_pts = [(px, 125.0 + 230.0 * i / 10.0) for i in range(11)]
        pier_hw = [32.0 - 12.0 * (i / 10.0) ** 1.3 for i in range(11)]
        add_curved_hall_loft(
            bm, pier_pts,
            half_widths=pier_hw,
            eave_zs=[14.5] * 11,
            crest_zs=[23.0 - 4.0 * (i / 10.0) for i in range(11)],
            wall_inset=3.0, mat_roof=m_glass, mat_glass=m_glass, mat_fascia=m_white,
        )
        # 8 Widebody Jet Bridges fanning around each F1/F2 glass peninsula (16 T2F gates!)
        for k in range(4):
            gy = 185.0 + k * 42.0
            add_jetbridge(bm, px - 24.0, gy, math.pi, length=28.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)
            add_jetbridge(bm, px + 24.0, gy, 0.0, length=28.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    # =========================================================================
    # 4. T2E HALL K — SOUTH-EAST ARCHED VAULT CHECK-IN + 640m WIDEBODY PIER
    # =========================================================================
    # Sweeping white curved check-in hall (clearly gleaming in cdg_t2_z15!)
    t2e_pts = [(160.0 + 620.0 * i / 12.0, -112.0 - 38.0 * math.sin(i / 12.0 * math.pi)) for i in range(13)]
    add_curved_hall_loft(
        bm, t2e_pts,
        half_widths=[48.0] * 13,
        eave_zs=[17.5] * 13,
        crest_zs=[29.5] * 13,
        wall_inset=4.0, mat_roof=m_white, mat_glass=m_glass, mat_fascia=m_steel,
    )
    # Hall K 640m Linear Widebody Boarding Concourse (Y = -275) + 2 Glass Skybridges
    k_pts = [(165.0 + 650.0 * i / 12.0, -275.0) for i in range(13)]
    add_curved_hall_loft(
        bm, k_pts,
        half_widths=[28.0] * 13,
        eave_zs=[15.0] * 13,
        crest_zs=[22.5] * 13,
        wall_inset=3.5, mat_roof=m_roof, mat_glass=m_glass, mat_fascia=m_white,
    )
    for bx in (350.0, 590.0):
        add_box(bm, (bx, -210.0, 12.0), (24.0, 96.0, 6.5), mat_idx=m_glass)
        add_box(bm, (bx, -210.0, 15.8), (26.0, 98.0, 1.4), mat_idx=m_white)
    # 14 Widebody Jet Bridges along Hall K south face
    for k in range(14):
        gx = 200.0 + k * 44.5
        add_jetbridge(bm, gx, -301.0, -math.pi * 0.5, length=32.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    # =========================================================================
    # 5. T2E HALL L (SATELLITE S3 — 730 m NORTH-SOUTH CURVED CONCOURSE AT X = +1045)
    # =========================================================================
    l_pts = [(1045.0, -355.0 + 720.0 * i / 14.0) for i in range(15)]
    l_hw = [34.0 + 22.0 * math.exp(-((i - 7.0) / 2.2) ** 2) for i in range(15)]
    l_cz = [24.0 + 6.5 * math.exp(-((i - 7.0) / 2.2) ** 2) for i in range(15)]
    add_curved_hall_loft(
        bm, l_pts,
        half_widths=l_hw,
        eave_zs=[16.0] * 15,
        crest_zs=l_cz,
        wall_inset=4.0, mat_roof=m_dark, mat_glass=m_glass, mat_fascia=m_white,
    )
    # Glowing skylight spine along Hall L roof
    add_box(bm, (1045.0, 5.0, 25.0), (10.0, 640.0, 1.4), mat_idx=m_tube)
    # 22 Widebody Gates on West & East faces of Hall L (11 per side)
    for k in range(11):
        gy = -310.0 + k * 62.0
        if abs(gy - 5.0) < 42.0:
            continue  # leave central LISA hub clear
        add_jetbridge(bm, 1012.0, gy, math.pi, length=32.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)
        add_jetbridge(bm, 1078.0, gy, 0.0, length=32.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    # =========================================================================
    # 6. T2E HALL M (SATELLITE S4 — 740 m AIR FRANCE A380 FLAGSHIP HUB AT X = +1520)
    # =========================================================================
    # Colossal Central Glass-and-White Square Hub Plaza ("Place de Paris" at X=+1520, Y=0)
    add_box(bm, (1520.0, 0.0, 13.5), (156.0, 150.0, 27.0), mat_idx=m_glass)
    add_box(bm, (1520.0, 0.0, 28.4), (168.0, 162.0, 3.2), mat_idx=m_white)
    add_box(bm, (1520.0, 0.0, 30.8), (82.0, 78.0, 2.2), mat_idx=m_tube)
    # North & South Widebody Concourse Wings extending to Y = ±370 m
    for sign in (+1.0, -1.0):
        m_pts = [(1520.0, sign * (70.0 + 300.0 * i / 8.0)) for i in range(9)]
        add_curved_hall_loft(
            bm, m_pts,
            half_widths=[34.0] * 9,
            eave_zs=[16.5] * 9,
            crest_zs=[24.5] * 9,
            wall_inset=4.0, mat_roof=m_white, mat_glass=m_glass, mat_fascia=m_steel,
        )
        # 16 Heavy Widebody / A380 Gates (4 per side per wing)
        for k in range(4):
            gy = sign * (125.0 + k * 66.0)
            add_jetbridge(bm, 1488.0, gy, math.pi, length=34.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)
            add_jetbridge(bm, 1552.0, gy, 0.0, length=34.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    # Elevated LISA Automated People-Mover Glazed Viaduct linking T2E/2F -> Hall L (S3) -> Hall M (S4)!
    add_box(bm, (1280.0, 0.0, 12.5), (480.0, 14.0, 5.2), mat_idx=m_glass)
    add_box(bm, (1280.0, 0.0, 15.6), (484.0, 16.0, 1.2), mat_idx=m_white)
    for px in range(1140, 1440, 60):
        add_cylinder(bm, (float(px), 0.0, -1.0), (float(px), 0.0, 10.2), 1.4, 1.2, segs=8, mat_idx=m_conc)

    # =========================================================================
    # 7. T2G (REGIONAL HOP! TERMINAL FURTHER EAST AT X = +2240, Y = -40)
    # =========================================================================
    add_box(bm, (2240.0, -40.0, 6.5), (220.0, 68.0, 13.0), mat_idx=m_glass)
    add_box(bm, (2240.0, -40.0, 14.0), (232.0, 76.0, 2.4), mat_idx=m_white)
    add_box(bm, (2240.0, -40.0, 15.8), (190.0, 18.0, 1.2), mat_idx=m_tube)

    # =========================================================================
    # 8. CENTRAL T2 DUAL ELEVATED EXPRESSWAY SPINE (X = -1020 .. +880)
    # =========================================================================
    for ry in (-32.0, 12.0):
        road_pts = [(-1020.0 + 1900.0 * i / 12.0, ry, 7.5 if (-860.0 <= -1020.0 + 1900.0 * i / 12.0 <= 780.0) else 2.0) for i in range(13)]
        add_curved_road_ribbon(bm, road_pts, width=18.0, mat_road=m_road, mat_concrete=m_conc, add_piers=True, pier_step=2)

    return make_mesh_object("CDG_T2_MegaComplex", bm, mat_list, col)
