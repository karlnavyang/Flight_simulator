"""Paris Charles de Gaulle (LFPG / CDG):
  - Paul Andreu's iconic 1974 Terminal 1 "Octopus / Camembert" circular Brutalist cylinder
    with open central sky-courtyard, crisscrossing acrylic escalator tubes ("Les Tubes"),
    7 radial triangular satellites, 2023 Junction Building (Sats 1-3), and 34 jet bridges
  - Terminal 3 (Roissypôle Charter Terminal) & Roissypôle hub buildings
  - All 3 iconic CDG ATC Control Towers (T1 Tower, 92m North Tower, 85m South Tower + 78m Central T2 Tower)
  - Air France Industries South-West Widebody Maintenance Hangars
"""

import math
import bmesh
from geometry_utils import (
    make_mesh_object,
    add_box,
    add_cylinder,
    add_hollow_ring_cylinder,
    add_curved_hall_loft,
    add_jetbridge,
    add_curved_road_ribbon,
)


def _add_atc_tower(bm, x, y, h, m_white, m_conc, m_glass, m_steel, m_warm, m_red):
    """Builds a sculpted French ADP / Paris CDG flared ATC Control Tower."""
    # Technical base podium
    add_box(bm, (x, y, 5.5), (42.0, 38.0, 11.0), mat_idx=m_conc)
    add_box(bm, (x, y, 6.0), (44.0, 32.0, 5.0), mat_idx=m_glass)
    # Tapered sculptural architectural concrete shaft
    shaft_top = h - 16.0
    add_cylinder(bm, (x, y, 9.0), (x, y, shaft_top), 7.8, 5.2, segs=16, mat_idx=m_white)
    # Flared mushroom sub-cab collar (signature ADP Paris silhouette!)
    add_cylinder(bm, (x, y, shaft_top - 1.0), (x, y, shaft_top + 4.5), 5.6, 12.2, segs=16, mat_idx=m_conc)
    # Panoramic outward-slanted blue glass cab
    add_cylinder(bm, (x, y, shaft_top + 4.5), (x, y, shaft_top + 11.8), 11.8, 14.4, segs=16, mat_idx=m_glass)
    add_cylinder(bm, (x, y, shaft_top + 5.5), (x, y, shaft_top + 7.6), 10.6, 11.6, segs=12, mat_idx=m_warm)
    # Overhanging metallic saucer roof + ASR radome + aviation red beacon
    add_cylinder(bm, (x, y, shaft_top + 11.8), (x, y, shaft_top + 14.4), 16.0, 12.4, segs=16, mat_idx=m_white)
    add_cylinder(bm, (x, y, shaft_top + 14.4), (x, y, shaft_top + 18.0), 3.6, 2.2, segs=12, mat_idx=m_white)
    add_cylinder(bm, (x, y, shaft_top + 18.0), (x, y, shaft_top + 20.8), 0.35, 0.2, segs=8, mat_idx=m_steel)
    add_cylinder(bm, (x, y, shaft_top + 20.8), (x, y, shaft_top + 22.2), 0.9, 0.9, segs=8, mat_idx=m_red)


def build_cdg_t1_and_t3(mat_list, idx, col):
    bm = bmesh.new()

    m_brut = idx["CDG_T1Brutalist"]
    m_roof = idx["CDG_T2CurvedRoof"]
    m_glass = idx["CDG_CurtainGlass"]
    m_tube = idx["CDG_AcrylicTube"]
    m_white = idx["CDG_WhiteCladding"]
    m_conc = idx["CDG_WarmConcrete"]
    m_steel = idx["CDG_SteelFrame"]
    m_road = idx["CDG_RoadAsphalt"]
    m_dark = idx["CDG_DarkMetal"]
    m_hangar = idx["CDG_HangarRoof"]
    m_warm = idx["CDG_WarmLight"]
    m_red = idx["CDG_RedBeacon"]

    # =========================================================================
    # 1. PAUL ANDREU'S ICONIC 1974 TERMINAL 1 "OCTOPUS / CAMEMBERT" (-2046, +1228)
    # =========================================================================
    cx, cy = -2046.0, 1228.0

    # 10-Story Circular Ribbed Concrete Cylinder ("Le Camembert", R_out=96m, R_in=34m, H=37m)
    add_hollow_ring_cylinder(
        bm, cx, cy, -1.0, 37.0, r_in=34.0, r_out=96.0, segs=36,
        mat_outer=m_brut, mat_inner=m_glass, mat_top=m_conc,
    )
    # Iconic upper overhanging concrete crown parapet & rooftop circular parking rings
    add_hollow_ring_cylinder(
        bm, cx, cy, 37.0, 39.4, r_in=92.5, r_out=98.5, segs=36,
        mat_outer=m_conc, mat_inner=m_conc, mat_top=m_white,
    )
    add_hollow_ring_cylinder(
        bm, cx, cy, 37.0, 38.6, r_in=33.0, r_out=36.5, segs=36,
        mat_outer=m_white, mat_inner=m_glass, mat_top=m_white,
    )
    # Central Sky-Courtyard Glass & Steel Crisscrossing Escalator Tubes ("Les Tubes"!)
    tube_pairs = [
        ((-26.0, -14.0, 10.0), (26.0, 16.0, 26.0)),
        ((26.0, -14.0, 14.0), (-26.0, 16.0, 30.0)),
        ((-22.0, 20.0, 12.0), (22.0, -20.0, 28.0)),
        ((22.0, 20.0, 18.0), (-22.0, -20.0, 33.0)),
    ]
    for p0, p1 in tube_pairs:
        add_cylinder(bm, (cx + p0[0], cy + p0[1], p0[2]), (cx + p1[0], cy + p1[1], p1[2]), 2.8, 2.8, segs=10, mat_idx=m_tube)
    # Glowing courtyard floor pool/skylight deck
    add_cylinder(bm, (cx, cy, 4.0), (cx, cy, 5.2), 34.5, 34.5, segs=24, mat_idx=m_warm)

    # T1 Southern Approach Viaduct Stem entering straight through the south opening!
    stem_pts = [
        (cx - 12.0, cy - 420.0, 2.0),
        (cx - 12.0, cy - 260.0, 9.5),
        (cx - 12.0, cy - 90.0, 14.0),
    ]
    add_curved_road_ribbon(bm, stem_pts, width=16.0, mat_road=m_road, mat_concrete=m_conc, add_piers=True, pier_step=1)
    stem_pts_r = [
        (cx + 12.0, cy - 90.0, 14.0),
        (cx + 12.0, cy - 260.0, 9.5),
        (cx + 12.0, cy - 420.0, 2.0),
    ]
    add_curved_road_ribbon(bm, stem_pts_r, width=16.0, mat_road=m_road, mat_concrete=m_conc, add_piers=True, pier_step=1)

    # 7 Radial Triangular Satellite Islands encircling T1 (R = 248 m, calibrated to cdg_t1_z16!)
    sat_angles_deg = [208.0, 168.0, 130.0, 92.0, 48.0, 10.0, -28.0]
    sat_r = 248.0
    for s_idx, a_deg in enumerate(sat_angles_deg):
        a = math.radians(a_deg)
        ca, sa = math.cos(a), math.sin(a)
        sx = cx + sat_r * ca
        sy = cy + sat_r * sa
        # Sculpted trapezoidal/triangular concrete-and-glass satellite island
        add_box(bm, (sx, sy, 6.5), (72.0, 98.0, 13.0), mat_idx=m_glass, rot_z=a)
        add_box(bm, (sx, sy, 13.8), (78.0, 106.0, 2.4), mat_idx=m_conc, rot_z=a)
        add_box(bm, (sx - ca * 14.0, sy - sa * 14.0, 15.6), (34.0, 52.0, 1.8), mat_idx=m_white, rot_z=a)
        # Subtle surface tunnel ridge cue connecting T1 cylinder radially toward each satellite
        add_box(bm, (cx + 158.0 * ca, cy + 158.0 * sa, 0.8), (112.0, 16.0, 1.6), mat_idx=m_conc, rot_z=a)
        # 5 Radial Boarding Jet Bridges fanning outward around each satellite (35 T1 gates!)
        for off_deg in (-28.0, -14.0, 0.0, 14.0, 28.0):
            ja = a + math.radians(off_deg)
            jx = sx + math.cos(ja) * 40.0
            jy = sy + math.sin(ja) * 40.0
            add_jetbridge(bm, jx, jy, ja, length=26.0, mat_white=m_white, mat_glass=m_glass, mat_dark=m_dark)

    # New 2023 Curved Glass Junction Building ("Jonction Satellites 1-3") uniting East Satellites (48° -> 10° -> -28°)!
    junc_pts = []
    for k in range(13):
        a = math.radians(52.0 - 82.0 * k / 12.0)
        junc_pts.append((cx + 242.0 * math.cos(a), cy + 242.0 * math.sin(a)))
    add_curved_hall_loft(
        bm, junc_pts,
        half_widths=[26.0] * len(junc_pts),
        eave_zs=[14.0] * len(junc_pts),
        crest_zs=[19.5] * len(junc_pts),
        wall_inset=3.0, mat_roof=m_roof, mat_glass=m_glass, mat_fascia=m_white,
    )

    # =========================================================================
    # 2. TERMINAL 3 (ROISSYPÔLE CHARTER TERMINAL) & ROISSYPÔLE BUSINESS HUB
    # =========================================================================
    # Terminal 3 at Blender (-780, +775)
    add_box(bm, (-780.0, 775.0, 6.5), (250.0, 64.0, 13.0), mat_idx=m_glass)
    add_box(bm, (-780.0, 775.0, 14.0), (262.0, 72.0, 2.4), mat_idx=m_roof)
    add_box(bm, (-780.0, 775.0, 15.8), (210.0, 18.0, 1.4), mat_idx=m_tube)
    # Roissypôle Hilton / Air France HQ / RER Station complex (-980..-460, +480..+610)
    for rx, ry, sx, sy, sz in [
        (-960.0, 520.0, 150.0, 75.0, 24.0),
        (-740.0, 540.0, 170.0, 82.0, 28.0),
        (-520.0, 520.0, 140.0, 72.0, 22.0),
    ]:
        add_box(bm, (rx, ry, sz * 0.5), (sx, sy, sz), mat_idx=m_white)
        add_box(bm, (rx, ry, sz * 0.5), (sx + 2.0, sy - 8.0, sz * 0.65), mat_idx=m_glass)

    # =========================================================================
    # 3. ALL 3 ICONIC CDG ATC CONTROL TOWERS (T1 Tower, 92m North Tower, 85m South Tower)
    # =========================================================================
    # T1 Classic Tower (SE of T1 Octopus)
    _add_atc_tower(bm, -1620.0, 790.0, 68.0, m_white, m_conc, m_glass, m_steel, m_warm, m_red)
    # CDG Main 92 m North Control Tower (overlooking North Runways 09L/09R + T1 + T3 + T2!)
    _add_atc_tower(bm, -120.0, 1290.0, 92.0, m_white, m_conc, m_glass, m_steel, m_warm, m_red)
    # CDG 85 m South Control Tower (overlooking South Runways 08L/08R + T2A-2G!)
    _add_atc_tower(bm, 95.0, -440.0, 85.0, m_white, m_conc, m_glass, m_steel, m_warm, m_red)

    # =========================================================================
    # 4. AIR FRANCE INDUSTRIES MASSIVE WIDEBODY MAINTENANCE HANGARS (SW Cargo/Maint)
    # =========================================================================
    for hx, hy, sx, sy, sz in [
        (-1520.0, -210.0, 230.0, 155.0, 32.0),  # Giant white A380/777 Maintenance Hangar H6!
        (-1520.0, -405.0, 190.0, 120.0, 26.0),
        (-1820.0, -240.0, 175.0, 130.0, 25.0),
        (-1820.0, -420.0, 175.0, 120.0, 24.0),
    ]:
        add_box(bm, (hx, hy, sz * 0.5), (sx, sy, sz), mat_idx=m_white)
        add_box(bm, (hx, hy, sz + 1.5), (sx + 6.0, sy + 6.0, 3.0), mat_idx=m_hangar)
        add_box(bm, (hx, hy - sy * 0.5, sz * 0.42), (sx * 0.82, 4.0, sz * 0.78), mat_idx=m_dark)

    return make_mesh_object("CDG_T1_Octopus_T3_Towers", bm, mat_list, col)
